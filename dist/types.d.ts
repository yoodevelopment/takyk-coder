export type PermissionMode = "default" | "plan" | "auto";
export interface TakykAuthTokens {
    access_token: string;
    refresh_token: string;
    expires_in?: number;
    refresh_expires_in?: number;
    expires_at?: number;
    refresh_expires_at?: number;
}
export interface TakykUser {
    id?: string | number;
    phone?: string;
    username?: string;
    avatar_gradient?: string;
    created_at?: string;
    [key: string]: unknown;
}
export interface TakykModel {
    id: string;
    name: string;
    description?: string;
    is_available: boolean;
}
export interface TakykUsage {
    has_active_subscription?: boolean;
    weekly_resets_at?: string;
    [key: string]: unknown;
}
export interface TakykProject {
    id: string;
    title: string;
    instructions?: string;
    role?: string;
    created_at?: string;
    updated_at?: string;
}
export interface TakykChat {
    id: string;
    title: string;
    project_id?: string | null;
    created_at?: string;
    updated_at?: string;
}
export interface TakykFileAttachment {
    id: string;
    filename?: string;
    url?: string;
    thumbnail_url?: string;
    mime_type?: string;
    size?: number;
    pages?: number;
    file_type?: "document" | "image" | string;
}
export interface TakykMessage {
    id: string;
    chat_id?: string;
    role: "user" | "assistant";
    is_ai?: boolean;
    content: string;
    created_at?: string;
    files?: TakykFileAttachment[];
    search?: unknown;
    imageResult?: unknown;
    memory?: unknown;
    reaction?: "like" | "dislike" | null;
}
export interface TakykMemoryItem {
    id: string;
    content: string;
    created_at?: string;
    updated_at?: string;
}
export interface TakykStreamCallbacks {
    signal?: AbortSignal;
    onUserSync?: (userMsg: TakykMessage) => void;
    onSearchStart?: () => void;
    onSearchDone?: (search: unknown) => void;
    onImageStart?: () => void;
    onImageDone?: (image: unknown) => void;
    onDocumentStart?: () => void;
    onDocumentDone?: (doc: unknown) => void;
    onMemory?: (memory: unknown) => void;
    onTextChunk: (delta: string) => void;
    onDone?: (aiResponse: TakykMessage, rawEvent: Record<string, unknown>) => void;
    onError?: (error: unknown) => void;
}
export interface McpServerConfig {
    command: string;
    args?: string[];
    env?: Record<string, string>;
    cwd?: string;
    enabled?: boolean;
}
export interface TakykConfig {
    baseUrl: string;
    defaultPhone: string;
    selectedModel: string;
    permissionMode: PermissionMode;
    maxSteps: number;
    autoSyncProject: boolean;
    harnessProjectId?: string | null;
    lastChatId?: string | null;
    tokens?: TakykAuthTokens | null;
    user?: TakykUser | null;
    anonToken?: string | null;
    mcpServers: Record<string, McpServerConfig>;
    activeSkills: string[];
}
export interface TodoItem {
    id: string;
    title: string;
    status: "pending" | "in_progress" | "done" | "failed";
}
export interface FileBackupEntry {
    path: string;
    existed: boolean;
    previousContent: string | null;
    timestamp: number;
    description: string;
}
export interface ToolParameterSchema {
    type: string;
    description: string;
    required?: boolean;
    enum?: string[];
}
export interface ToolDefinition {
    name: string;
    description: string;
    readOnly?: boolean;
    requiresConfirmation?: boolean;
    parameters: Record<string, ToolParameterSchema>;
    execute: (args: Record<string, unknown>, ctx: ToolExecutionContext) => Promise<ToolExecutionResult>;
}
export interface ToolCall {
    name: string;
    arguments: Record<string, unknown>;
    raw?: string;
}
export interface ToolExecutionResult {
    success: boolean;
    output: string;
    diff?: string;
    metadata?: Record<string, unknown>;
}
export interface ToolExecutionContext {
    workspaceRoot: string;
    permissionMode: PermissionMode;
    confirmExecution: (toolName: string, summary: string, details?: string) => Promise<boolean>;
    recordBackup: (entry: FileBackupEntry) => void;
    todos: TodoItem[];
    setTodos: (todos: TodoItem[]) => void;
    runSubagent: (opts: {
        role: string;
        task: string;
        readOnly?: boolean;
    }) => Promise<string>;
    takykProjectId?: string | null;
    onLog?: (msg: string) => void;
}
