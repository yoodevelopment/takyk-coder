import { FileBackupEntry, McpServerConfig, PermissionMode, TakykAuthTokens, TakykConfig, TakykUser } from "../types.js";
export declare const DEFAULT_BASE_URL: string;
export declare const DEFAULT_PHONE: string;
export declare class ConfigStore {
    readonly globalDir: string;
    readonly globalConfigPath: string;
    readonly workspaceRoot: string;
    readonly workspaceConfigDir: string;
    readonly localMemoryPath: string;
    private config;
    private undoStack;
    constructor(workspaceRoot?: string);
    private getDefaultConfig;
    load(): TakykConfig;
    save(): void;
    get(): TakykConfig;
    update(patch: Partial<TakykConfig>): TakykConfig;
    setTokens(tokens: TakykAuthTokens | null): void;
    setUser(user: TakykUser | null): void;
    setPermissionMode(mode: PermissionMode): void;
    setSelectedModel(model: string): void;
    addMcpServer(name: string, cfg: McpServerConfig): void;
    removeMcpServer(name: string): void;
    isLoggedIn(): boolean;
    isTokenExpired(): boolean;
    recordBackup(entry: FileBackupEntry): void;
    popUndo(): FileBackupEntry | undefined;
    getUndoStack(): FileBackupEntry[];
    getLocalMemories(): Array<{
        id: string;
        content: string;
        created_at: string;
    }>;
    addLocalMemory(content: string): {
        id: string;
        content: string;
        created_at: string;
    };
    deleteLocalMemory(id: string): boolean;
    clearLocalMemories(): void;
}
