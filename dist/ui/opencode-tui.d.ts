import { PermissionMode } from "../types.js";
export type MessageRole = "user" | "assistant" | "tool_call" | "tool_result" | "system" | "todo" | "shell";
export interface UiMessage {
    id: string;
    role: MessageRole;
    content?: string;
    title?: string;
    details?: string;
    diff?: string;
    status?: "pending" | "running" | "success" | "error";
    durationMs?: number;
    timestamp: number;
}
export interface TuiCommandItem {
    cmd: string;
    desc: string;
    category: string;
}
export interface OpenCodeTuiOptions {
    workspaceRoot: string;
    getMode: () => PermissionMode;
    setMode: (mode: PermissionMode) => void;
    getModel: () => string;
    setModel: (model: string) => void;
    getChatId: () => string | null;
    getTokens: () => {
        used: number;
        total: number;
    };
    isLoggedIn: () => boolean;
    commands: TuiCommandItem[];
    availableModels: string[];
    onSubmitPrompt: (text: string) => Promise<void>;
    onCommand: (cmd: string, args: string[]) => Promise<void>;
}
export declare class OpenCodeTUI {
    private screen;
    private workspaceRoot;
    private getMode;
    private setMode;
    private getModel;
    private setModel;
    private getChatId;
    private getTokens;
    private isLoggedIn;
    private commands;
    private availableModels;
    private onSubmitPrompt;
    private onCommand;
    private messages;
    private inputBuffer;
    private inputCursor;
    private inputHistory;
    private inputHistoryIndex;
    private isRunningTurn;
    private spinnerFrame;
    private spinnerTimer?;
    private currentStatusText;
    private scrollOffset;
    private autoScroll;
    private activeModal;
    private modalQuery;
    private modalSelectedIndex;
    private cachedFiles;
    private lastFileScanTime;
    private isStarted;
    private readonly keyDataHandler;
    private readonly resizeHandler;
    constructor(opts: OpenCodeTuiOptions);
    start(): void;
    stop(): void;
    addMessage(msg: Omit<UiMessage, "id" | "timestamp">): UiMessage;
    updateMessage(id: string, update: Partial<UiMessage>): void;
    appendToLastAssistantMessage(delta: string): void;
    setTurnStatus(running: boolean, text?: string): void;
    private scrollToBottom;
    getWorkspaceFiles(force?: boolean): string[];
    expandFileMentions(text: string): {
        expanded: string;
        attached: Array<{
            file: string;
            lines: number;
        }>;
    };
    private runShellCommand;
    private onKeyData;
    private openModal;
    private getModalItemCount;
    private commitModalSelection;
    render(): void;
    private renderHeader;
    private renderMessageBlock;
    private renderComposer;
    private drawModalOverlay;
}
