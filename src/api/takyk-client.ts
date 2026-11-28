import fs from "node:fs";
import path from "node:path";
import { ConfigStore } from "../config/store.js";
import {
  TakykAuthTokens,
  TakykChat,
  TakykFileAttachment,
  TakykMemoryItem,
  TakykMessage,
  TakykModel,
  TakykProject,
  TakykStreamCallbacks,
  TakykUsage,
  TakykUser,
} from "../types.js";

export const CLIENT_FEATURES = "documents";

export class TakykApiError extends Error {
  public status: number;
  public code: string | null;
  public reason: string | null;

  constructor(message: string, status: number, code: string | null = null, reason: string | null = null) {
    super(message);
    this.name = "TakykApiError";
    this.status = status;
    this.code = code;
    this.reason = reason;
  }
}

export class TakykClient {
  private store: ConfigStore;
  private refreshPromise: Promise<"ok" | "invalid" | "offline"> | null = null;

  constructor(store: ConfigStore) {
    this.store = store;
  }

  /**
   * Normalizes baseUrl whether configured as "https://takykai.com.tm" or "https://takykai.com.tm/api/v1/"
   */
  public getOrigin(): string {
    const raw = this.store.get().baseUrl.trim().replace(/\/+$/, "");
    return raw.replace(/\/api\/v1$/i, "");
  }

  public buildUrl(endpointPath: string): string {
    const origin = this.getOrigin();
    const clean = endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`;
    const withPrefix = clean.startsWith("/api/v1") ? clean : `/api/v1${clean}`;
    return `${origin}${withPrefix}`;
  }

  public static normalizePhone(input: string): string {
    const digits = input.replace(/[^\d+]/g, "");
    if (digits.startsWith("+993")) return digits;
    if (digits.startsWith("993") && digits.length === 11) return `+${digits}`;
    if (digits.startsWith("8") && digits.length === 9) return `+993${digits.slice(1)}`;
    if (digits.length === 8) return `+993${digits}`;
    return digits.startsWith("+") ? digits : `+${digits}`;
  }

  private getHeaders(extra: Record<string, string> = {}, includeAuth = true): Record<string, string> {
    const origin = this.getOrigin();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Client-Features": CLIENT_FEATURES,
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
      "Origin": origin,
      "Referer": `${origin}/`,
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "ru-RU,ru;q=0.9,tk;q=0.8,en-US;q=0.7,en;q=0.6",
      "Sec-Ch-Ua": '"Not(A:Brand";v="99", "Google Chrome";v="133", "Chromium";v="133"',
      "Sec-Ch-Ua-Mobile": "?0",
      "Sec-Ch-Ua-Platform": '"Windows"',
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-origin",
      ...extra,
    };
    if (includeAuth) {
      const token = this.store.get().tokens?.access_token;
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
    }
    return headers;
  }

  private async parseHttpError(res: Response): Promise<TakykApiError> {
    let message = `HTTP ${res.status}`;
    let code: string | null = null;
    let reason: string | null = null;

    try {
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const body = (await res.json()) as Record<string, any>;
        const detail = body?.detail;
        code = detail?.code || body?.code || null;
        reason = detail?.reason || body?.reason || null;
        if (detail) {
          message =
            typeof detail === "string"
              ? detail
              : detail.message || (Array.isArray(detail) && detail[0]?.msg) || message;
        } else if (body?.message) {
          message = String(body.message);
        } else if (res.status === 402) {
          message = "You have reached your limit. Please upgrade your subscription to continue.";
        } else if (res.status === 403) {
          message = "HTTP 403 Forbidden: Доступ отклонён сервером TakykAI (проверьте авторизацию или IP).";
        }
      } else {
        const text = await res.text();
        if (res.status === 504 || text.includes("504 Gateway Time-out")) {
          message =
            "504 Gateway Time-out от takykai.com.tm/api/v1/. Проверьте, что вы подключены через TMCell / туркменский интернет без зарубежного VPN.";
        } else if (res.status === 403) {
          message = "HTTP 403 Forbidden: Доступ запрещён защитой сервера TakykAI.";
        } else if (text.trim()) {
          message = `HTTP ${res.status}: ${text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180)}`;
        }
      }
    } catch {
      if (res.status === 402) {
        message = "You have reached your limit. Please upgrade your subscription to continue.";
      }
    }

    return new TakykApiError(message, res.status, code, reason);
  }

  public async request<T = any>(
    method: string,
    endpointPath: string,
    options: {
      body?: unknown;
      params?: Record<string, string | number | boolean | undefined | null>;
      headers?: Record<string, string>;
      includeAuth?: boolean;
      timeoutMs?: number;
      signal?: AbortSignal;
      _retry?: boolean;
    } = {}
  ): Promise<T> {
    let url = this.buildUrl(endpointPath);
    if (options.params) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(options.params)) {
        if (v !== undefined && v !== null) qs.set(k, String(v));
      }
      const queryStr = qs.toString();
      if (queryStr) url += `?${queryStr}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs ?? 25000);
    const onExternalAbort = () => controller.abort();
    if (options.signal?.aborted) {
      controller.abort();
    } else {
      options.signal?.addEventListener("abort", onExternalAbort, { once: true });
    }

    try {
      if ((options.includeAuth ?? true) && !options._retry && this.store.isTokenExpired() && this.store.get().tokens?.refresh_token) {
        await this.refreshTokens();
      }

      const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
      const headers = this.getHeaders(options.headers, options.includeAuth ?? true);
      if (isFormData) {
        delete headers["Content-Type"];
      }

      const res = await fetch(url, {
        method,
        headers,
        body:
          options.body === undefined
            ? undefined
            : isFormData
            ? (options.body as FormData)
            : JSON.stringify(options.body),
        signal: controller.signal,
      });

      if (res.status === 401 && (options.includeAuth ?? true) && !options._retry) {
        const refreshStatus = await this.refreshTokens();
        if (refreshStatus === "ok") {
          return this.request<T>(method, endpointPath, { ...options, _retry: true });
        }
      }

      if (!res.ok) {
        throw await this.parseHttpError(res);
      }

      if (res.status === 204) {
        return undefined as T;
      }

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        return (await res.json()) as T;
      }
      const text = await res.text();
      try {
        return JSON.parse(text) as T;
      } catch {
        return text as unknown as T;
      }
    } catch (err: any) {
      if (err?.name === "AbortError" && !options.signal?.aborted) {
        throw new TakykApiError(
          `Таймаут запроса к ${url}. Убедитесь, что отключён зарубежный VPN и используется сеть TMCell / Туркменистан.`,
          504,
          "timeout"
        );
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  // ==================== AUTH ENDPOINTS ====================

  /**
   * POST /api/v1/auth/send-code
   * Body: { phone: "+9936XXXXXXX" }
   */
  public async sendCode(phone: string = this.store.get().defaultPhone): Promise<any> {
    const normalized = TakykClient.normalizePhone(phone);
    if (!normalized || normalized.replace(/[^\d]/g, "").length < 8) {
      throw new Error("Укажите корректный номер телефона (например, +9936XXXXXXX или 6XXXXXXX)");
    }
    return this.request("POST", "/api/v1/auth/send-code", {
      body: { phone: normalized },
      includeAuth: false,
    });
  }

  /**
   * POST /api/v1/auth/resend-code
   * Body: { phone: "+9936XXXXXXX" }
   */
  public async resendCode(phone: string = this.store.get().defaultPhone): Promise<any> {
    const normalized = TakykClient.normalizePhone(phone);
    if (!normalized || normalized.replace(/[^\d]/g, "").length < 8) {
      throw new Error("Укажите корректный номер телефона для повторной отправки");
    }
    try {
      return await this.request("POST", "/api/v1/auth/resend-code", {
        body: { phone: normalized },
        includeAuth: false,
      });
    } catch (err: any) {
      if (err instanceof TakykApiError && (err.status === 404 || err.status === 405)) {
        return this.request("POST", "/api/v1/resend-code", {
          body: { phone: normalized },
          includeAuth: false,
        });
      }
      throw err;
    }
  }

  /**
   * POST /api/v1/auth/verify-code
   * Body: { phone: "+9936XXXXXXX", code: "..." }
   * Returns: { access_token, refresh_token, expires_in, refresh_expires_in }
   */
  public async verifyCode(phone: string, code: string): Promise<{ tokens: TakykAuthTokens; user: TakykUser | null }> {
    const normalized = TakykClient.normalizePhone(phone);
    const data = await this.request<TakykAuthTokens>("POST", "/api/v1/auth/verify-code", {
      body: { phone: normalized, code: code.trim() },
      includeAuth: false,
    });

    this.store.setTokens(data);
    this.store.update({ defaultPhone: normalized });

    let user: TakykUser | null = null;
    try {
      user = await this.fetchMe();
      this.store.setUser(user);
    } catch {
      // ignore if fetchMe fails immediately
    }
    return { tokens: data, user };
  }

  /**
   * POST /api/v1/auth/refresh
   * Body: { refresh_token }
   */
  public async refreshTokens(): Promise<"ok" | "invalid" | "offline"> {
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = (async () => {
      const refreshToken = this.store.get().tokens?.refresh_token;
      if (!refreshToken) return "invalid";
      try {
        const data = await this.request<TakykAuthTokens>("POST", "/api/v1/auth/refresh", {
          body: { refresh_token: refreshToken },
          includeAuth: false,
          _retry: true,
        });
        if (data?.access_token) {
          this.store.setTokens({
            ...data,
            refresh_token: data.refresh_token || refreshToken,
          });
          return "ok";
        }
        return "invalid";
      } catch (err: any) {
        if (err instanceof TakykApiError && err.status >= 500) {
          return "offline";
        }
        return "invalid";
      }
    })();

    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  /**
   * POST /api/v1/auth/logout
   */
  public async logout(): Promise<void> {
    const tokens = this.store.get().tokens;
    if (tokens?.access_token && tokens?.refresh_token) {
      try {
        await this.request("POST", "/api/v1/auth/logout", {
          body: { refresh_token: tokens.refresh_token },
        });
      } catch {
        // ignore network errors on logout
      }
    }
    this.store.setTokens(null);
    this.store.setUser(null);
  }

  /**
   * GET /api/v1/auth/me
   */
  public async fetchMe(): Promise<TakykUser> {
    const user = await this.request<TakykUser>("GET", "/api/v1/auth/me");
    this.store.setUser(user);
    return user;
  }

  public async updateMe(patch: Record<string, unknown>): Promise<TakykUser> {
    return this.request<TakykUser>("PATCH", "/api/v1/users/me", { body: patch });
  }

  public async setUsername(username: string): Promise<TakykUser> {
    return this.request<TakykUser>("PUT", "/api/v1/users/me/username", {
      body: { username },
    });
  }

  public async fetchMyStats(): Promise<Record<string, unknown>> {
    return this.request("GET", "/api/v1/users/me/stats");
  }

  // ==================== AI MODELS & USAGE ====================

  /**
   * GET /api/v1/config
   */
  public async fetchConfig(): Promise<Record<string, any>> {
    return this.request("GET", "/api/v1/config", { includeAuth: false });
  }

  /**
   * GET /api/v1/ai/models
   * Response: { models: [{ id: "Qamar2" | "Qamar2-Lite", name: string, description: string, is_available: boolean }] }
   */
  public async fetchModels(): Promise<TakykModel[]> {
    const res = await this.request<{ models?: TakykModel[] } | TakykModel[]>("GET", "/api/v1/ai/models");
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.models)) return res.models;
    return [{ id: "Qamar2-Lite", name: "Qamar2 Lite", is_available: true }];
  }

  /**
   * Picks the best available model based on user's subscription tier (just like the official web app).
   */
  public async resolveAvailableModel(preferred?: string): Promise<string> {
    const target = preferred || this.store.get().selectedModel || "Qamar2";
    try {
      const models = await this.fetchModels();
      if (models.length > 0) {
        const exact = models.find((m) => m.id.toLowerCase() === target.toLowerCase());
        if (exact && exact.is_available) {
          this.store.setSelectedModel(exact.id);
          return exact.id;
        }
        const firstAvailable = models.find((m) => m.is_available) || models[0];
        if (firstAvailable) {
          this.store.setSelectedModel(firstAvailable.id);
          return firstAvailable.id;
        }
      }
    } catch {
      // Fallback to stored model if /ai/models is unreachable
    }
    return target;
  }

  /**
   * GET /api/v1/ai/usage
   */
  public async fetchUsage(): Promise<TakykUsage> {
    return this.request<TakykUsage>("GET", "/api/v1/ai/usage");
  }

  // ==================== PROJECTS ====================

  public async fetchProjects(): Promise<TakykProject[]> {
    const data = await this.request<{ items?: TakykProject[] } | TakykProject[]>("GET", "/api/v1/projects");
    if (Array.isArray(data)) return data;
    return data?.items || [];
  }

  public async createProject(title: string, instructions?: string): Promise<TakykProject> {
    return this.request<TakykProject>("POST", "/api/v1/projects", {
      body: { title, ...(instructions ? { instructions } : {}) },
    });
  }

  public async getProject(projectId: string): Promise<TakykProject> {
    return this.request<TakykProject>("GET", `/api/v1/projects/${projectId}`);
  }

  public async updateProject(
    projectId: string,
    patch: { title?: string; instructions?: string }
  ): Promise<TakykProject> {
    return this.request<TakykProject>("PATCH", `/api/v1/projects/${projectId}`, {
      body: patch,
    });
  }

  public async deleteProject(projectId: string): Promise<void> {
    await this.request("DELETE", `/api/v1/projects/${projectId}`);
  }

  public async fetchProjectChats(
    projectId: string,
    page = 1,
    perPage = 50
  ): Promise<{ items: TakykChat[]; pages?: number }> {
    const data = await this.request<any>("GET", `/api/v1/projects/${projectId}/chats`, {
      params: { page, per_page: perPage },
    });
    return Array.isArray(data) ? { items: data } : { items: data?.items || [], pages: data?.pages };
  }

  // ==================== CHATS & MESSAGES ====================

  public async fetchChats(page = 1, perPage = 50): Promise<{ items: TakykChat[]; pages?: number }> {
    const data = await this.request<any>("GET", "/api/v1/chats", {
      params: { page, per_page: perPage },
    });
    return Array.isArray(data) ? { items: data } : { items: data?.items || [], pages: data?.pages };
  }

  public async searchChats(
    q: string,
    opts: { page?: number; perPage?: number; projectId?: string; personal?: boolean } = {}
  ): Promise<{ items: TakykChat[] }> {
    const params: Record<string, string | number | boolean> = {
      q,
      page: opts.page ?? 1,
      per_page: opts.perPage ?? 20,
    };
    if (opts.projectId) params.project_id = opts.projectId;
    else if (opts.personal) params.personal = true;

    const data = await this.request<any>("GET", "/api/v1/chats/search", { params });
    return Array.isArray(data) ? { items: data } : { items: data?.items || [] };
  }

  public async createChat(title: string, projectId: string | null = null): Promise<TakykChat> {
    return this.request<TakykChat>("POST", "/api/v1/chats", {
      body: projectId ? { title, project_id: projectId } : { title },
    });
  }

  public async getChat(chatId: string): Promise<TakykChat> {
    return this.request<TakykChat>("GET", `/api/v1/chats/${chatId}`);
  }

  public async updateChat(chatId: string, title: string): Promise<TakykChat> {
    return this.request<TakykChat>("PATCH", `/api/v1/chats/${chatId}`, {
      body: { title },
    });
  }

  public async deleteChat(chatId: string): Promise<void> {
    await this.request("DELETE", `/api/v1/chats/${chatId}`);
  }

  public async moveChat(chatId: string, projectId: string | null): Promise<TakykChat> {
    return this.request<TakykChat>("POST", `/api/v1/chats/${chatId}/move`, {
      body: { project_id: projectId },
    });
  }

  public async fetchMessages(
    chatId: string,
    page = 1,
    perPage = 50
  ): Promise<{ items: TakykMessage[]; pages: number }> {
    const data = await this.request<any>("GET", `/api/v1/chats/${chatId}/messages`, {
      params: { page, per_page: perPage },
    });
    if (Array.isArray(data)) {
      return { items: data, pages: 1 };
    }
    return {
      items: data?.items || [],
      pages: data?.pages || 1,
    };
  }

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
  public async readEventStream(
    response: Response,
    callbacks: TakykStreamCallbacks
  ): Promise<{ fullText: string; aiResponse?: TakykMessage }> {
    if (!response.body) {
      throw new Error("Response body is empty");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";
    let aiResponse: TakykMessage | undefined;

    const processEventBlock = (rawBlock: string): boolean => {
      const trimmed = rawBlock.trim();
      if (!trimmed) return false;

      const dataLines = trimmed
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim());

      const jsonStr = dataLines.length > 0 ? dataLines.join("\n") : trimmed.startsWith("{") ? trimmed : "";
      if (!jsonStr) return false;

      let event: Record<string, any>;
      try {
        event = JSON.parse(jsonStr);
      } catch {
        return false;
      }

      if ("error" in event) {
        callbacks.onError?.(event.error);
        return true;
      }
      if ("message" in event && event.message === "user_sync") {
        callbacks.onUserSync?.(event.user_message);
        return false;
      }
      if ("message" in event && event.message === "searching") {
        callbacks.onSearchStart?.();
        return false;
      }
      if ("message" in event && event.message === "search_done") {
        callbacks.onSearchDone?.(event.search);
        return false;
      }
      if ("message" in event && event.message === "generating_image") {
        callbacks.onImageStart?.();
        return false;
      }
      if ("message" in event && event.message === "image_done") {
        callbacks.onImageDone?.(event.image);
        return false;
      }
      if ("message" in event && event.message === "generating_document") {
        callbacks.onDocumentStart?.();
        return false;
      }
      if ("message" in event && event.message === "document_done") {
        callbacks.onDocumentDone?.(event.document);
        return false;
      }
      if ("message" in event && event.message === "memory_updated") {
        callbacks.onMemory?.(event.memory);
        return false;
      }
      if ("text" in event && typeof event.text === "string") {
        fullText += event.text;
        callbacks.onTextChunk(event.text);
        return false;
      }
      if ("message" in event && event.message === "done") {
        aiResponse = event.ai_response;
        if (aiResponse?.content && !fullText) {
          fullText = aiResponse.content;
          callbacks.onTextChunk(aiResponse.content);
        }
        callbacks.onDone?.(event.ai_response, event);
        return true;
      }
      // Fallback if non-stream JSON response was returned directly
      if ("content" in event && typeof event.content === "string" && !("message" in event)) {
        fullText += event.content;
        callbacks.onTextChunk(event.content);
        aiResponse = event as TakykMessage;
        callbacks.onDone?.(aiResponse, event);
        return true;
      }
      return false;
    };

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIndex: number;
      while ((sepIndex = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        const shouldStop = processEventBlock(block);
        if (shouldStop) {
          return { fullText, aiResponse };
        }
      }
    }

    if (buffer.trim()) {
      processEventBlock(buffer);
    }

    return { fullText, aiResponse };
  }

  private async streamEndpoint(
    method: "POST" | "PUT",
    endpointPath: string,
    payload: Record<string, unknown>,
    callbacks: TakykStreamCallbacks
  ): Promise<{ fullText: string; aiResponse?: TakykMessage }> {
    if (this.store.isTokenExpired() && this.store.get().tokens?.refresh_token) {
      await this.refreshTokens();
    }

    const url = this.buildUrl(endpointPath);
    const doFetch = async () =>
      fetch(url, {
        method,
        headers: this.getHeaders(),
        body: JSON.stringify(payload),
        signal: callbacks.signal,
      });

    let res = await doFetch();
    if (res.status === 401) {
      const refreshStatus = await this.refreshTokens();
      if (refreshStatus === "ok") {
        res = await doFetch();
      }
    }

    if (!res.ok) {
      throw await this.parseHttpError(res);
    }

    return this.readEventStream(res, callbacks);
  }

  /**
   * POST /api/v1/chats/:chatId/messages/send
   * Body: { content, model, file_ids, stream: true }
   */
  public async streamChatMessage(
    params: {
      chatId: string;
      content: string;
      model?: string;
      fileIds?: string[];
    } & TakykStreamCallbacks
  ): Promise<{ fullText: string; aiResponse?: TakykMessage }> {
    const model = params.model || this.store.get().selectedModel || "Qamar2";
    return this.streamEndpoint(
      "POST",
      `/api/v1/chats/${params.chatId}/messages/send`,
      {
        content: params.content,
        model,
        ...(params.fileIds && params.fileIds.length > 0 ? { file_ids: params.fileIds } : {}),
        stream: true,
      },
      params
    );
  }

  /**
   * PUT /api/v1/chats/:chatId/messages/:messageId
   * Body: { content, model, stream: true }
   */
  public async streamEditMessage(
    params: {
      chatId: string;
      messageId: string;
      content: string;
      model?: string;
    } & TakykStreamCallbacks
  ): Promise<{ fullText: string; aiResponse?: TakykMessage }> {
    const model = params.model || this.store.get().selectedModel || "Qamar2";
    return this.streamEndpoint(
      "PUT",
      `/api/v1/chats/${params.chatId}/messages/${params.messageId}`,
      {
        content: params.content,
        model,
        stream: true,
      },
      params
    );
  }

  // ==================== FILE UPLOADS ====================

  /**
   * POST /api/v1/chats/:chatId/files/upload
   */
  public async uploadDocuments(chatId: string, filePaths: string[]): Promise<TakykFileAttachment[]> {
    const form = new FormData();
    for (const fp of filePaths) {
      const abs = path.resolve(fp);
      const bytes = fs.readFileSync(abs);
      const blob = new Blob([bytes]);
      form.append("files", blob, path.basename(abs));
    }
    const res = await this.request<{ files?: TakykFileAttachment[] }>(
      "POST",
      `/api/v1/chats/${chatId}/files/upload`,
      { body: form }
    );
    return res?.files || [];
  }

  /**
   * POST /api/v1/chats/:chatId/photos/upload
   */
  public async uploadPhotos(chatId: string, filePaths: string[]): Promise<TakykFileAttachment[]> {
    const form = new FormData();
    for (const fp of filePaths) {
      const abs = path.resolve(fp);
      const bytes = fs.readFileSync(abs);
      const blob = new Blob([bytes]);
      form.append("files", blob, path.basename(abs));
    }
    const res = await this.request<{ files?: TakykFileAttachment[] } | TakykFileAttachment[]>(
      "POST",
      `/api/v1/chats/${chatId}/photos/upload`,
      { body: form }
    );
    return Array.isArray(res) ? res : res?.files || [];
  }

  // ==================== MEMORIES ====================

  private memoryEndpoint(projectId?: string | null): string {
    return projectId ? `/api/v1/projects/${projectId}/memories` : "/api/v1/users/me/memories";
  }

  public async fetchMemories(projectId?: string | null): Promise<TakykMemoryItem[]> {
    const res = await this.request<{ items?: TakykMemoryItem[] } | TakykMemoryItem[]>(
      "GET",
      this.memoryEndpoint(projectId)
    );
    return Array.isArray(res) ? res : res?.items || [];
  }

  public async addMemory(content: string, projectId?: string | null): Promise<TakykMemoryItem> {
    return this.request<TakykMemoryItem>("POST", this.memoryEndpoint(projectId), {
      body: { content },
    });
  }

  public async updateMemory(
    memoryId: string,
    content: string,
    projectId?: string | null
  ): Promise<TakykMemoryItem> {
    return this.request<TakykMemoryItem>("PATCH", `${this.memoryEndpoint(projectId)}/${memoryId}`, {
      body: { content },
    });
  }

  public async deleteMemory(memoryId: string, projectId?: string | null): Promise<void> {
    await this.request("DELETE", `${this.memoryEndpoint(projectId)}/${memoryId}`);
  }

  public async clearMemories(projectId?: string | null): Promise<void> {
    await this.request("DELETE", this.memoryEndpoint(projectId));
  }
}
