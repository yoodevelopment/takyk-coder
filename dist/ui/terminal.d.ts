import { PermissionMode, TodoItem, ToolCall, ToolExecutionResult } from "../types.js";
import { highlightCode, renderMarkdownBlock } from "./markdown.js";
import { Spinner } from "./spinner.js";
import { ansi, glyphs, theme } from "./theme.js";
export { ansi, glyphs, highlightCode, renderMarkdownBlock, Spinner, theme };
export declare function printBanner(opts?: {
    model?: string;
    workspace?: string;
    mode?: PermissionMode;
    contextPct?: number;
}): void;
export declare function formatModeBadge(mode: PermissionMode): string;
export declare function printStatusBar(opts: {
    model: string;
    mode: PermissionMode;
    phone: string;
    loggedIn: boolean;
    chatId: string | null;
    workspace: string;
    usedTokens?: number;
    totalTokens?: number;
}): void;
export declare function printTodos(todos: TodoItem[]): void;
export declare function printToolCall(call: ToolCall): void;
export declare function printToolResult(call: ToolCall, result: ToolExecutionResult): void;
export declare class StreamDisplayFilter {
    private buffer;
    private insideToolCall;
    private insideThought;
    private printedAny;
    write(chunk: string): void;
    private writeSafeText;
    flush(): void;
}
