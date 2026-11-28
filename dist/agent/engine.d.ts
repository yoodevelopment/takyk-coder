import { TakykClient } from "../api/takyk-client.js";
import { ConfigStore } from "../config/store.js";
import { McpManager } from "../mcp/manager.js";
import { SkillsLoader } from "../skills/loader.js";
import { TodoItem, ToolCall, ToolDefinition, ToolExecutionResult } from "../types.js";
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
export declare class AgentEngine {
    readonly store: ConfigStore;
    readonly client: TakykClient;
    readonly skills: SkillsLoader;
    readonly mcp: McpManager;
    private builtinTools;
    private activeChatId;
    private chatInitializedWithSystemPrompt;
    private todos;
    private turnCountInChat;
    constructor(store: ConfigStore, client: TakykClient);
    initialize(): Promise<void>;
    getAllTools(readOnlyOnly?: boolean): ToolDefinition[];
    getTodos(): TodoItem[];
    setTodos(todos: TodoItem[]): void;
    getActiveChatId(): string | null;
    setActiveChatId(chatId: string | null, alreadySeeded?: boolean): void;
    /**
     * Ensures a dedicated "Takyk Coder" project exists on TakykAI with our core system instructions.
     */
    ensureHarnessProject(): Promise<string | null>;
    /**
     * Creates a new chat session on TakykAI (optionally inside the Takyk Coder project).
     */
    startNewChat(title?: string): Promise<string>;
    ensureChat(initialTitle?: string): Promise<string>;
    undoLastFileChange(): {
        restored: boolean;
        message: string;
    };
    private buildSystemBootstrap;
    /**
     * Executes a complete ReAct agent turn (with multi-step tool loop) for a user prompt.
     */
    runTurn(userPrompt: string, callbacks?: AgentTurnCallbacks, options?: {
        chatId?: string;
        readOnly?: boolean;
        maxSteps?: number;
        fileIds?: string[];
    }): Promise<{
        finalResponse: string;
        stepsExecuted: number;
        chatId: string;
    }>;
    /**
     * Spawns an isolated subagent in its own TakykAI chat thread.
     */
    runSubagent(opts: {
        role: string;
        task: string;
        readOnly?: boolean;
    }, parentCallbacks?: AgentTurnCallbacks): Promise<string>;
    /**
     * Compacts current chat history by summarizing state and migrating to a fresh chat thread.
     */
    compactSession(callbacks?: AgentTurnCallbacks): Promise<{
        newChatId: string;
        summary: string;
    }>;
}
