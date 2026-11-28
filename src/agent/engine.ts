import fs from "node:fs";
import { TakykClient } from "../api/takyk-client.js";
import { ConfigStore } from "../config/store.js";
import { McpManager } from "../mcp/manager.js";
import { SkillsLoader } from "../skills/loader.js";
import { createBuiltinTools } from "../tools/index.js";
import {
  FileBackupEntry,
  TodoItem,
  ToolCall,
  ToolDefinition,
  ToolExecutionContext,
  ToolExecutionResult,
} from "../types.js";
import {
  buildFullSystemPrompt,
  buildProjectInstructions,
  formatToolResultsMessage,
  parseToolCalls,
} from "./protocol.js";

export interface AgentTurnCallbacks {
  signal?: AbortSignal;
  onStepStart?: (step: number, maxSteps: number) => void;
  onTextDelta?: (delta: string) => void;
  onNativeEvent?: (kind: string, detail?: unknown) => void;
  onToolCall?: (call: ToolCall) => void;
  onToolResult?: (call: ToolCall, result: ToolExecutionResult) => void;
  onTodosUpdated?: (todos: TodoItem[]) => void;
  confirmExecution?: (toolName: string, summary: string, details?: string) => Promise<boolean>;
}

export class AgentEngine {
  public readonly store: ConfigStore;
  public readonly client: TakykClient;
  public readonly skills: SkillsLoader;
  public readonly mcp: McpManager;

  private builtinTools: ToolDefinition[];
  private activeChatId: string | null = null;
  private chatInitializedWithSystemPrompt = new Set<string>();
  private todos: TodoItem[] = [];
  private turnCountInChat = 0;

  constructor(store: ConfigStore, client: TakykClient) {
    this.store = store;
    this.client = client;
    this.skills = new SkillsLoader(store.workspaceRoot, store.globalDir);
    this.mcp = new McpManager();
    this.builtinTools = createBuiltinTools(store, client);
    this.activeChatId = store.get().lastChatId || null;
  }

  public async initialize(): Promise<void> {
    const mcpServers = this.store.get().mcpServers;
    if (Object.keys(mcpServers).length > 0) {
      await this.mcp.connectAll(mcpServers);
    }
  }

  public getAllTools(readOnlyOnly = false): ToolDefinition[] {
    const all = [...this.builtinTools, ...this.mcp.getTools()];
    return readOnlyOnly ? all.filter((t) => t.readOnly) : all;
  }

  public getTodos(): TodoItem[] {
    return [...this.todos];
  }

  public setTodos(todos: TodoItem[]): void {
    this.todos = todos;
  }

  public getActiveChatId(): string | null {
    return this.activeChatId;
  }

  public setActiveChatId(chatId: string | null, alreadySeeded = true): void {
    this.activeChatId = chatId;
    if (chatId && alreadySeeded) {
      this.chatInitializedWithSystemPrompt.add(chatId);
    }
    this.store.update({ lastChatId: chatId });
  }

  /**
   * Ensures a dedicated "Takyk Coder" project exists on TakykAI with our core system instructions.
   */
  public async ensureHarnessProject(): Promise<string | null> {
    const cfg = this.store.get();
    if (!cfg.autoSyncProject || !this.store.isLoggedIn()) return null;

    const instructions = buildProjectInstructions();
    if (cfg.harnessProjectId) {
      try {
        const proj = await this.client.getProject(cfg.harnessProjectId);
        if (proj && proj.id) return proj.id;
      } catch {
        // Project might have been deleted; recreate or find below
      }
    }

    try {
      const existing = await this.client.fetchProjects();
      const match = existing.find((p) => p.title === "Takyk Coder Harness");
      if (match) {
        this.store.update({ harnessProjectId: match.id });
        return match.id;
      }
      const created = await this.client.createProject("Takyk Coder Harness", instructions);
      if (created?.id) {
        this.store.update({ harnessProjectId: created.id });
        return created.id;
      }
    } catch {
      // Projects endpoint may be restricted on some plans; safe to proceed without project_id
    }
    return null;
  }

  /**
   * Creates a new chat session on TakykAI (optionally inside the Takyk Coder project).
   */
  public async startNewChat(title = "Takyk Coder Session"): Promise<string> {
    const projectId = await this.ensureHarnessProject();
    let chat;
    try {
      chat = await this.client.createChat(title, projectId);
    } catch {
      chat = await this.client.createChat(title, null);
    }
    this.activeChatId = chat.id;
    this.turnCountInChat = 0;
    this.store.update({ lastChatId: chat.id });
    return chat.id;
  }

  public async ensureChat(initialTitle?: string): Promise<string> {
    if (this.activeChatId) {
      return this.activeChatId;
    }
    const cleanTitle = (initialTitle || "Takyk Coder Session")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    return this.startNewChat(cleanTitle || "Takyk Coder Session");
  }

  public undoLastFileChange(): { restored: boolean; message: string } {
    const entry = this.store.popUndo();
    if (!entry) {
      return { restored: false, message: "Undo stack is empty — no file modifications recorded in this session." };
    }
    try {
      if (!entry.existed || entry.previousContent === null) {
        if (fs.existsSync(entry.path)) {
          fs.unlinkSync(entry.path);
        }
        return {
          restored: true,
          message: `Reverted (${entry.description}): deleted newly created file ${entry.path}`,
        };
      } else {
        fs.writeFileSync(entry.path, entry.previousContent, "utf8");
        return {
          restored: true,
          message: `Reverted (${entry.description}): restored previous content of ${entry.path}`,
        };
      }
    } catch (err: any) {
      return {
        restored: false,
        message: `Failed to undo ${entry.path}: ${err?.message || String(err)}`,
      };
    }
  }

  private buildSystemBootstrap(readOnly = false): string {
    const cfg = this.store.get();
    const wsInstructions = this.skills.loadWorkspaceInstructions();
    const activeSkillsPrompt = this.skills.buildActiveSkillsPrompt(cfg.activeSkills);
    const localMemories = this.store.getLocalMemories().map((m) => m.content);

    return buildFullSystemPrompt({
      workspaceRoot: this.store.workspaceRoot,
      permissionMode: readOnly ? "plan" : cfg.permissionMode,
      tools: this.getAllTools(readOnly),
      todos: this.todos,
      workspaceInstructions: wsInstructions,
      activeSkillsPrompt,
      memories: localMemories,
    });
  }

  /**
   * Executes a complete ReAct agent turn (with multi-step tool loop) for a user prompt.
   */
  public async runTurn(
    userPrompt: string,
    callbacks: AgentTurnCallbacks = {},
    options: {
      chatId?: string;
      readOnly?: boolean;
      maxSteps?: number;
      fileIds?: string[];
    } = {}
  ): Promise<{ finalResponse: string; stepsExecuted: number; chatId: string }> {
    const chatId = options.chatId || (await this.ensureChat(userPrompt.slice(0, 50)));
    const maxSteps = options.maxSteps ?? this.store.get().maxSteps ?? 25;
    const readOnly = Boolean(options.readOnly);
    const availableTools = this.getAllTools(readOnly);
    const toolMap = new Map<string, ToolDefinition>(availableTools.map((t) => [t.name, t]));

    let outgoingContent = userPrompt;
    if (!this.chatInitializedWithSystemPrompt.has(chatId)) {
      const sysPrompt = this.buildSystemBootstrap(readOnly);
      outgoingContent = `${sysPrompt}\n\n---\n\n## User Request\n${userPrompt}`;
      this.chatInitializedWithSystemPrompt.add(chatId);
    } else if (this.turnCountInChat > 0 && this.turnCountInChat % 8 === 0) {
      // Periodically remind model of current mode & active todos
      const modeReminder = `[Harness Status: mode=${this.store.get().permissionMode.toUpperCase()}, workspace=${this.store.workspaceRoot}]`;
      outgoingContent = `${modeReminder}\n\n${userPrompt}`;
    }

    this.turnCountInChat++;
    let stepsExecuted = 0;
    let finalResponse = "";

    for (let step = 1; step <= maxSteps; step++) {
      if (callbacks.signal?.aborted) {
        throw new Error("Aborted by user");
      }

      stepsExecuted = step;
      callbacks.onStepStart?.(step, maxSteps);

      const { fullText } = await this.client.streamChatMessage({
        chatId,
        content: outgoingContent,
        model: this.store.get().selectedModel,
        fileIds: step === 1 ? options.fileIds : undefined,
        signal: callbacks.signal,
        onTextChunk: (delta) => callbacks.onTextDelta?.(delta),
        onSearchStart: () => callbacks.onNativeEvent?.("searching"),
        onSearchDone: (s) => callbacks.onNativeEvent?.("search_done", s),
        onImageStart: () => callbacks.onNativeEvent?.("generating_image"),
        onImageDone: (img) => callbacks.onNativeEvent?.("image_done", img),
        onDocumentStart: () => callbacks.onNativeEvent?.("generating_document"),
        onDocumentDone: (doc) => callbacks.onNativeEvent?.("document_done", doc),
        onMemory: (mem) => callbacks.onNativeEvent?.("memory_updated", mem),
        onError: (err) => callbacks.onNativeEvent?.("error", err),
      });

      const { cleanText, toolCalls, parseErrors } = parseToolCalls(fullText);

      // If no tool calls and no parse errors, the agent has completed its turn!
      if (toolCalls.length === 0 && parseErrors.length === 0) {
        finalResponse = cleanText || fullText;
        break;
      }

      // Execute all requested tool calls sequentially
      const executedResults: Array<{ call: ToolCall; result: ToolExecutionResult }> = [];
      const ctx: ToolExecutionContext = {
        workspaceRoot: this.store.workspaceRoot,
        permissionMode: readOnly ? "plan" : this.store.get().permissionMode,
        confirmExecution:
          callbacks.confirmExecution ||
          (async () => this.store.get().permissionMode === "auto"),
        recordBackup: (entry: FileBackupEntry) => this.store.recordBackup(entry),
        todos: this.todos,
        setTodos: (nextTodos: TodoItem[]) => {
          this.todos = nextTodos;
          callbacks.onTodosUpdated?.(nextTodos);
        },
        runSubagent: async (subOpts) => {
          return this.runSubagent(subOpts, callbacks);
        },
        takykProjectId: this.store.get().harnessProjectId,
      };

      for (const call of toolCalls) {
        callbacks.onToolCall?.(call);
        const toolDef = toolMap.get(call.name);
        let result: ToolExecutionResult;

        if (!toolDef) {
          result = {
            success: false,
            output: `Error: Unknown tool '${call.name}'. Available tools: ${[...toolMap.keys()].join(", ")}`,
          };
        } else {
          try {
            result = await toolDef.execute(call.arguments, ctx);
          } catch (err: any) {
            result = {
              success: false,
              output: `Tool execution exception in '${call.name}': ${err?.message || String(err)}`,
            };
          }
        }

        callbacks.onToolResult?.(call, result);
        executedResults.push({ call, result });
      }

      outgoingContent = formatToolResultsMessage(executedResults, parseErrors);
      finalResponse = cleanText;
    }

    return {
      finalResponse,
      stepsExecuted,
      chatId,
    };
  }

  /**
   * Spawns an isolated subagent in its own TakykAI chat thread.
   */
  public async runSubagent(
    opts: { role: string; task: string; readOnly?: boolean },
    parentCallbacks: AgentTurnCallbacks = {}
  ): Promise<string> {
    const projectId = await this.ensureHarnessProject();
    let subChat;
    try {
      subChat = await this.client.createChat(`[Subagent] ${opts.role}`, projectId);
    } catch {
      subChat = await this.client.createChat(`[Subagent] ${opts.role}`, null);
    }

    const subPrompt = `You are acting as a specialized subagent with role: **${opts.role}**.\nComplete the following delegated task thoroughly and return a concise, actionable report to the parent agent:\n\n${opts.task}`;

    const res = await this.runTurn(
      subPrompt,
      {
        signal: parentCallbacks.signal,
        confirmExecution: parentCallbacks.confirmExecution,
        onToolCall: (tc) =>
          parentCallbacks.onNativeEvent?.("subagent_tool", { role: opts.role, tool: tc.name }),
      },
      {
        chatId: subChat.id,
        readOnly: opts.readOnly ?? true,
        maxSteps: 8,
      }
    );

    return res.finalResponse || "(Subagent finished without summary text)";
  }

  /**
   * Compacts current chat history by summarizing state and migrating to a fresh chat thread.
   */
  public async compactSession(callbacks: AgentTurnCallbacks = {}): Promise<{ newChatId: string; summary: string }> {
    if (!this.activeChatId) {
      const id = await this.startNewChat("Takyk Coder (Compacted)");
      return { newChatId: id, summary: "Started fresh session." };
    }

    const oldChatId = this.activeChatId;
    const { fullText: summary } = await this.client.streamChatMessage({
      chatId: oldChatId,
      content:
        "Please summarize our entire session so far into a compact technical handoff: 1) User's primary goal, 2) Files created/modified, 3) Key architectural decisions, 4) Remaining open tasks. Do NOT call any tools.",
      model: this.store.get().selectedModel,
      onTextChunk: (d) => callbacks.onTextDelta?.(d),
    });

    const newChatId = await this.startNewChat("Takyk Coder (Compacted)");
    const bootstrap = this.buildSystemBootstrap(false);
    const seedPrompt = `${bootstrap}\n\n---\n\n## Compacted Session Handoff (from chat ${oldChatId})\n${summary}\n\nAcknowledge briefly that context is restored and you are ready.`;

    this.chatInitializedWithSystemPrompt.add(newChatId);
    await this.client.streamChatMessage({
      chatId: newChatId,
      content: seedPrompt,
      model: this.store.get().selectedModel,
      onTextChunk: () => {},
    });

    return { newChatId, summary };
  }
}
