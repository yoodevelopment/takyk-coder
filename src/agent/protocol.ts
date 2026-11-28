import os from "node:os";
import { PermissionMode, TodoItem, ToolCall, ToolDefinition, ToolExecutionResult } from "../types.js";

/**
 * Generates the server-side Project `instructions` stored in TakykAI's `/api/v1/projects`
 * (typically capped by backend to a concise instruction block) as well as the full session system prompt.
 */
export function buildProjectInstructions(): string {
  return [
    "You are Takyk Coder, an autonomous senior software engineering & general-purpose AI agent.",
    "You have access to local workspace tools (files, search, shell commands, web fetch/search, planning todos, memory, MCP tools, and subagents) executed by the Takyk Coder CLI harness.",
    "Whenever you need to inspect files, edit code, run commands, search, or manage tasks, emit one or more tool calls using strict <tool_call> tags containing a JSON object:",
    '<tool_call>{"name": "tool_name", "arguments": {"param": "value"}}</tool_call>',
    "Wait for the harness to return <tool_result> before continuing. Never fabricate file contents or command outputs.",
  ].join("\n");
}

export function buildFullSystemPrompt(opts: {
  workspaceRoot: string;
  permissionMode: PermissionMode;
  tools: ToolDefinition[];
  todos: TodoItem[];
  workspaceInstructions?: string;
  activeSkillsPrompt?: string;
  memories?: string[];
}): string {
  const toolCatalog = opts.tools
    .map((t) => {
      const params = Object.entries(t.parameters)
        .map(([k, v]) => {
          const req = v.required ? " (required)" : " (optional)";
          const enumStr = v.enum ? ` [enum: ${v.enum.join(" | ")}]` : "";
          return `    - ${k}: ${v.type}${req}${enumStr} — ${v.description}`;
        })
        .join("\n");
      return `- **${t.name}**: ${t.description}\n${params || "    (no parameters)"}`;
    })
    .join("\n\n");

  const modeDescription =
    opts.permissionMode === "plan"
      ? "PLAN MODE (Read-Only + Planning): Only use read/search tools and `todo_write` to design a detailed step-by-step plan. Do NOT modify files or run mutating shell commands until the user switches mode or approves."
      : opts.permissionMode === "auto"
      ? "AUTO/YOLO MODE: Full autonomy enabled. Execute all necessary read, write, edit, and shell tools to solve the task end-to-end and verify your work."
      : "DEFAULT MODE: Read/edit workspace files and ask confirmation via the harness for shell commands or writes outside the workspace.";

  const todoSection =
    opts.todos.length > 0
      ? `\n## Active Plan / Todo Checklist\n${opts.todos
          .map((t) => `- [${t.status.toUpperCase()}] (${t.id}) ${t.title}`)
          .join("\n")}\n`
      : "";

  const memorySection =
    opts.memories && opts.memories.length > 0
      ? `\n## Persistent Memories\n${opts.memories.map((m) => `- ${m}`).join("\n")}\n`
      : "";

  const wsSection = opts.workspaceInstructions
    ? `\n## Project Instructions (AGENTS.md)\n${opts.workspaceInstructions}\n`
    : "";

  const skillsSection = opts.activeSkillsPrompt
    ? `\n## Active Skills\n${opts.activeSkillsPrompt}\n`
    : "";

  return `# Takyk Coder Agent Harness — System Specification

## Environment
- Workspace Root: \`${opts.workspaceRoot}\`
- Operating System: \`${os.platform()} (${os.release()})\`
- Default Shell: \`${os.platform() === "win32" ? "powershell.exe" : "bash"}\`
- Permission Mode: **${modeDescription}**

## Tool Calling Protocol (CRITICAL)
To invoke a tool, output a \`<tool_call>\` XML block containing valid JSON with \`"name"\` and \`"arguments"\`:

<tool_call>
{"name": "read_file", "arguments": {"path": "package.json"}}
</tool_call>

Rules for tool calls:
1. You may emit brief reasoning before a \`<tool_call>\`, and you may emit multiple \`<tool_call>\` blocks in a single response if they can run sequentially in one batch.
2. Once you emit \`<tool_call>\` block(s), STOP and wait for the harness to reply with \`<tool_result>\` blocks. Never invent or guess the \`<tool_result>\` yourself.
3. For multi-step tasks (3+ actions), call \`todo_write\` first to create and update your live step checklist.
4. When editing existing files, prefer \`edit_file\` (search & replace) over overwriting the whole file, and always \`read_file\` first if you haven't seen the exact file contents.
5. After completing all tool calls and verifying your solution, respond to the user in clear Markdown without any \`<tool_call>\` tags.

## Available Tools
${toolCatalog}
${todoSection}${memorySection}${wsSection}${skillsSection}`;
}

/**
 * Multi-format parser that extracts tool calls from model responses.
 * Supports:
 * 1. <tool_call>{"name": "...", "arguments": {...}}</tool_call>
 * 2. <tool_call name="...">{"param": "..."}</tool_call>
 * 3. ```tool_call\n{"name": "...", "arguments": {...}}\n```
 */
export function parseToolCalls(text: string): {
  cleanText: string;
  toolCalls: ToolCall[];
  parseErrors: string[];
} {
  const toolCalls: ToolCall[] = [];
  const parseErrors: string[] = [];
  let cleanText = text;

  const tryParseJsonObject = (rawJson: string, fallbackName?: string): ToolCall | null => {
    const trimmed = rawJson
      .trim()
      .replace(/^```(?:json|tool_call)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    let parsed: any;
    try {
      parsed = JSON.parse(trimmed);
    } catch (e: any) {
      // Attempt minor repair for trailing commas or unescaped newlines inside JSON strings
      try {
        const repaired = trimmed.replace(/,\s*([}\]])/g, "$1");
        parsed = JSON.parse(repaired);
      } catch {
        parseErrors.push(`Failed to parse tool_call JSON: ${e?.message || "Invalid JSON"} in: ${trimmed.slice(0, 200)}`);
        return null;
      }
    }

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item === "object" && typeof item.name === "string") {
          toolCalls.push({
            name: item.name,
            arguments: item.arguments || item.args || item.parameters || {},
            raw: trimmed,
          });
        }
      }
      return null;
    }

    if (parsed && typeof parsed === "object") {
      const name = fallbackName || parsed.name || parsed.tool || parsed.function;
      if (typeof name === "string" && name.trim()) {
        const args =
          parsed.arguments !== undefined
            ? parsed.arguments
            : parsed.args !== undefined
            ? parsed.args
            : parsed.parameters !== undefined
            ? parsed.parameters
            : fallbackName
            ? parsed
            : {};
        return {
          name: name.trim(),
          arguments: typeof args === "object" && args !== null ? args : {},
          raw: trimmed,
        };
      }
    }

    parseErrors.push(`Tool call JSON missing "name" field: ${trimmed.slice(0, 200)}`);
    return null;
  };

  // 1. Match <tool_call>...</tool_call> or <tool_call name="...">...</tool_call>
  const xmlRegex = /<tool_call(?:\s+name=["']([^"']+)["'])?\s*>([\s\S]*?)<\/tool_call>/gi;
  cleanText = cleanText.replace(xmlRegex, (fullMatch, attrName: string | undefined, inner: string) => {
    const tc = tryParseJsonObject(inner, attrName);
    if (tc) toolCalls.push(tc);
    return "";
  });

  // 2. Match fenced ```tool_call ... ``` blocks
  const fenceRegex = /```tool_call\s*\r?\n([\s\S]*?)```/gi;
  cleanText = cleanText.replace(fenceRegex, (fullMatch, inner: string) => {
    const tc = tryParseJsonObject(inner);
    if (tc) toolCalls.push(tc);
    return "";
  });

  return {
    cleanText: cleanText.trim(),
    toolCalls,
    parseErrors,
  };
}

export function formatToolResultsMessage(
  results: Array<{ call: ToolCall; result: ToolExecutionResult }>,
  parseErrors: string[] = []
): string {
  const parts: string[] = [];

  for (const { call, result } of results) {
    parts.push(
      `<tool_result name="${call.name}" status="${result.success ? "success" : "error"}">\n${result.output}\n</tool_result>`
    );
  }

  for (const err of parseErrors) {
    parts.push(
      `<tool_result name="parser" status="error">\n${err}\nPlease re-emit the tool call using valid JSON inside <tool_call>{"name": "...", "arguments": {...}}</tool_call>.\n</tool_result>`
    );
  }

  return parts.join("\n\n");
}
