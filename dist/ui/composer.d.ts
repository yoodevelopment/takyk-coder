import { PermissionMode } from "../types.js";
export interface CommandItem {
    cmd: string;
    desc: string;
    category: string;
}
export interface ComposerOptions {
    workspaceRoot: string;
    getMode: () => PermissionMode;
    setMode: (mode: PermissionMode) => void;
    getModel: () => string;
    setModel?: (model: string) => void;
    getChatId: () => string | null;
    getTokens: () => {
        used: number;
        total: number;
    };
    isLoggedIn: () => boolean;
    commands: CommandItem[];
    availableModels?: string[];
    onLeaderAction?: (action: string) => Promise<boolean | void> | boolean | void;
}
export declare class TuiComposer {
    private workspaceRoot;
    private getMode;
    private setMode;
    private getModel;
    private setModel?;
    private getChatId;
    private getTokens;
    private isLoggedIn;
    private commands;
    private availableModels;
    private onLeaderAction?;
    private history;
    private historyIndex;
    private cachedFiles;
    private lastFilesScan;
    private overlayMode;
    private overlaySelectedIndex;
    private fileFilter;
    private paletteFilter;
    private lastRenderedLines;
    constructor(opts: ComposerOptions);
    /**
     * Scans workspace files for @ mention completion, ignoring build & git artifacts.
     */
    getWorkspaceFiles(forceRefresh?: boolean): string[];
    /**
     * Reads and expands any @path/to/file references into user context.
     */
    expandFileMentions(rawText: string): {
        expandedText: string;
        attached: Array<{
            file: string;
            lines: number;
        }>;
    };
    /**
     * Direct shell command execution without AI agent (!<cmd>).
     */
    executeShellPassthrough(cmdLine: string): void;
    /**
     * Interactive prompt loop using terminal raw mode.
     */
    prompt(): Promise<string>;
    private checkOverlayTriggers;
    private getFilteredCommands;
    private getFilteredFiles;
    private clearPromptArea;
    private renderPrompt;
    private fallbackReadlinePrompt;
}
