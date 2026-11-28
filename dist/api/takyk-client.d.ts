import { ConfigStore } from "../config/store.js";
import { TakykAuthTokens, TakykChat, TakykFileAttachment, TakykMemoryItem, TakykMessage, TakykModel, TakykProject, TakykStreamCallbacks, TakykUsage, TakykUser } from "../types.js";
export declare const CLIENT_FEATURES = "documents";
export declare class TakykApiError extends Error {
    status: number;
    code: string | null;
    reason: string | null;
    constructor(message: string, status: number, code?: string | null, reason?: string | null);
}
export declare class TakykClient {
    private store;
    private refreshPromise;
    constructor(store: ConfigStore);
    /**
     * Normalizes baseUrl whether configured as "https://takykai.com.tm" or "https://takykai.com.tm/api/v1/"
     */
    getOrigin(): string;
    buildUrl(endpointPath: string): string;
    static normalizePhone(input: string): string;
    private getHeaders;
    private parseHttpError;
    request<T = any>(method: string, endpointPath: string, options?: {
        body?: unknown;
        params?: Record<string, string | number | boolean | undefined | null>;
        headers?: Record<string, string>;
        includeAuth?: boolean;
        timeoutMs?: number;
        signal?: AbortSignal;
        _retry?: boolean;
    }): Promise<T>;
    /**
     * POST /api/v1/auth/send-code
     * Body: { phone: "+9936XXXXXXX" }
     */
    sendCode(phone?: string): Promise<any>;
    /**
     * POST /api/v1/auth/resend-code
     * Body: { phone: "+9936XXXXXXX" }
     */
    resendCode(phone?: string): Promise<any>;
    /**
     * POST /api/v1/auth/verify-code
     * Body: { phone: "+9936XXXXXXX", code: "..." }
     * Returns: { access_token, refresh_token, expires_in, refresh_expires_in }
     */
    verifyCode(phone: string, code: string): Promise<{
        tokens: TakykAuthTokens;
        user: TakykUser | null;
    }>;
    /**
     * POST /api/v1/auth/refresh
     * Body: { refresh_token }
     */
    refreshTokens(): Promise<"ok" | "invalid" | "offline">;
    /**
     * POST /api/v1/auth/logout
     */
    logout(): Promise<void>;
    /**
     * GET /api/v1/auth/me
     */
    fetchMe(): Promise<TakykUser>;
    updateMe(patch: Record<string, unknown>): Promise<TakykUser>;
    setUsername(username: string): Promise<TakykUser>;
    fetchMyStats(): Promise<Record<string, unknown>>;
    /**
     * GET /api/v1/config
     */
    fetchConfig(): Promise<Record<string, any>>;
    /**
     * GET /api/v1/ai/models
     * Response: { models: [{ id: "Qamar2" | "Qamar2-Lite", name: string, description: string, is_available: boolean }] }
     */
    fetchModels(): Promise<TakykModel[]>;
    /**
     * Picks the best available model based on user's subscription tier (just like the official web app).
     */
    resolveAvailableModel(preferred?: string): Promise<string>;
    /**
     * GET /api/v1/ai/usage
     */
    fetchUsage(): Promise<TakykUsage>;
    fetchProjects(): Promise<TakykProject[]>;
    createProject(title: string, instructions?: string): Promise<TakykProject>;
    getProject(projectId: string): Promise<TakykProject>;
    updateProject(projectId: string, patch: {
        title?: string;
        instructions?: string;
    }): Promise<TakykProject>;
    deleteProject(projectId: string): Promise<void>;
    fetchProjectChats(projectId: string, page?: number, perPage?: number): Promise<{
        items: TakykChat[];
        pages?: number;
    }>;
    fetchChats(page?: number, perPage?: number): Promise<{
        items: TakykChat[];
        pages?: number;
    }>;
    searchChats(q: string, opts?: {
        page?: number;
        perPage?: number;
        projectId?: string;
        personal?: boolean;
    }): Promise<{
        items: TakykChat[];
    }>;
    createChat(title: string, projectId?: string | null): Promise<TakykChat>;
    getChat(chatId: string): Promise<TakykChat>;
    updateChat(chatId: string, title: string): Promise<TakykChat>;
    deleteChat(chatId: string): Promise<void>;
    moveChat(chatId: string, projectId: string | null): Promise<TakykChat>;
    fetchMessages(chatId: string, page?: number, perPage?: number): Promise<{
        items: TakykMessage[];
        pages: number;
    }>;
    /**
     * Exact implementation of TakykAI's SSE event stream reader (module 29980 in 4b9a67bf416f7eac.js)
     *
     * Supported SSE JSON payloads:
     * - { error: ... }
     * - { message: "user_sync", user_message: {...} }
     * - { message: "searching" }
     * - { message: "search_done", search: {...} }
     * - { message: "generating_image" }
     * - { message: "image_done", image: {...} }
     * - { message: "generating_document" }
     * - { message: "document_done", document: {...} }
     * - { message: "memory_updated", memory: {...} }
     * - { text: "<delta>" }
     * - { message: "done", ai_response: {...} }
     */
    readEventStream(response: Response, callbacks: TakykStreamCallbacks): Promise<{
        fullText: string;
        aiResponse?: TakykMessage;
    }>;
    private streamEndpoint;
    /**
     * POST /api/v1/chats/:chatId/messages/send
     * Body: { content, model, file_ids, stream: true }
     */
    streamChatMessage(params: {
        chatId: string;
        content: string;
        model?: string;
        fileIds?: string[];
    } & TakykStreamCallbacks): Promise<{
        fullText: string;
        aiResponse?: TakykMessage;
    }>;
    /**
     * PUT /api/v1/chats/:chatId/messages/:messageId
     * Body: { content, model, stream: true }
     */
    streamEditMessage(params: {
        chatId: string;
        messageId: string;
        content: string;
        model?: string;
    } & TakykStreamCallbacks): Promise<{
        fullText: string;
        aiResponse?: TakykMessage;
    }>;
    /**
     * POST /api/v1/chats/:chatId/files/upload
     */
    uploadDocuments(chatId: string, filePaths: string[]): Promise<TakykFileAttachment[]>;
    /**
     * POST /api/v1/chats/:chatId/photos/upload
     */
    uploadPhotos(chatId: string, filePaths: string[]): Promise<TakykFileAttachment[]>;
    private memoryEndpoint;
    fetchMemories(projectId?: string | null): Promise<TakykMemoryItem[]>;
    addMemory(content: string, projectId?: string | null): Promise<TakykMemoryItem>;
    updateMemory(memoryId: string, content: string, projectId?: string | null): Promise<TakykMemoryItem>;
    deleteMemory(memoryId: string, projectId?: string | null): Promise<void>;
    clearMemories(projectId?: string | null): Promise<void>;
}
