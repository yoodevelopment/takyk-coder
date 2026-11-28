import { PermissionMode, TodoItem, ToolCall, ToolDefinition, ToolExecutionResult } from "../types.js";
/**
 * Generates the server-side Project `instructions` stored in TakykAI's `/api/v1/projects`
 * (typically capped by backend to a concise instruction block) as well as the full session system prompt.
 */
export declare function buildProjectInstructions(): string;
export declare function buildFullSystemPrompt(opts: {
    workspaceRoot: string;
    permissionMode: PermissionMode;
    tools: ToolDefinition[];
    todos: TodoItem[];
    workspaceInstructions?: string;
    activeSkillsPrompt?: string;
    memories?: string[];
}): string;
/**
 * Multi-format parser that extracts tool calls from model responses.
 * Supports:
 * 1. <tool_call>{"name": "...", "arguments": {...}}</tool_call>
 * 2. <tool_call name="...">{"param": "..."}</tool_call>
 * 3. ```tool_call\n{"name": "...", "arguments": {...}}\n```
 */
export declare function parseToolCalls(text: string): {
    cleanText: string;
    toolCalls: ToolCall[];
    parseErrors: string[];
};
export declare function formatToolResultsMessage(results: Array<{
    call: ToolCall;
    result: ToolExecutionResult;
}>, parseErrors?: string[]): string;
