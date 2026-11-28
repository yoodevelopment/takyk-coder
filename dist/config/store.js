import fs from "node:fs";
import path from "node:path";
import os from "node:os";
export const DEFAULT_BASE_URL = process.env.TAKYK_API_URL || "https://takykai.com.tm";
export const DEFAULT_PHONE = process.env.TAKYK_PHONE || "";
function extractJwtExpMs(token) {
    if (!token)
        return null;
    const clean = token.replace(/^Bearer\s+/i, "").trim();
    const parts = clean.split(".");
    if (parts.length === 3) {
        try {
            const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
            if (typeof payload.exp === "number") {
                return payload.exp * 1000;
            }
        }
        catch { }
    }
    return null;
}
export class ConfigStore {
    globalDir;
    globalConfigPath;
    workspaceRoot;
    workspaceConfigDir;
    localMemoryPath;
    config;
    undoStack = [];
    constructor(workspaceRoot = process.cwd()) {
        this.workspaceRoot = path.resolve(workspaceRoot);
        this.globalDir = process.env.TAKYK_HOME
            ? path.resolve(process.env.TAKYK_HOME)
            : path.join(os.homedir(), ".takyk");
        this.globalConfigPath = path.join(this.globalDir, "config.json");
        this.workspaceConfigDir = path.join(this.workspaceRoot, ".takyk");
        this.localMemoryPath = path.join(this.workspaceConfigDir, "memory.json");
        this.config = this.load();
    }
    getDefaultConfig() {
        return {
            baseUrl: DEFAULT_BASE_URL,
            defaultPhone: DEFAULT_PHONE,
            selectedModel: "Qamar2",
            permissionMode: "default",
            maxSteps: 25,
            autoSyncProject: true,
            harnessProjectId: null,
            lastChatId: null,
            tokens: process.env.TAKYK_TOKEN
                ? {
                    access_token: process.env.TAKYK_TOKEN,
                    refresh_token: process.env.TAKYK_REFRESH_TOKEN || "",
                }
                : null,
            user: null,
            anonToken: null,
            mcpServers: {},
            activeSkills: ["coding", "research"],
        };
    }
    load() {
        const defaults = this.getDefaultConfig();
        try {
            if (fs.existsSync(this.globalConfigPath)) {
                const raw = JSON.parse(fs.readFileSync(this.globalConfigPath, "utf8"));
                this.config = {
                    ...defaults,
                    ...raw,
                    mcpServers: { ...defaults.mcpServers, ...(raw.mcpServers || {}) },
                };
            }
            else {
                this.config = defaults;
            }
        }
        catch {
            this.config = defaults;
        }
        // Merge workspace-specific .takyk/config.json or .takyk/mcp.json if present
        try {
            const wsMcpPath = path.join(this.workspaceConfigDir, "mcp.json");
            if (fs.existsSync(wsMcpPath)) {
                const wsMcp = JSON.parse(fs.readFileSync(wsMcpPath, "utf8"));
                const servers = wsMcp.mcpServers || wsMcp;
                if (servers && typeof servers === "object") {
                    this.config.mcpServers = { ...this.config.mcpServers, ...servers };
                }
            }
        }
        catch {
            // ignore invalid workspace mcp.json
        }
        if (process.env.TAKYK_API_URL) {
            this.config.baseUrl = process.env.TAKYK_API_URL;
        }
        if (process.env.TAKYK_TOKEN) {
            this.config.tokens = {
                access_token: process.env.TAKYK_TOKEN,
                refresh_token: process.env.TAKYK_REFRESH_TOKEN ||
                    this.config.tokens?.refresh_token ||
                    "",
            };
        }
        return this.config;
    }
    save() {
        fs.mkdirSync(this.globalDir, { recursive: true });
        fs.writeFileSync(this.globalConfigPath, JSON.stringify(this.config, null, 2), { encoding: "utf8", mode: 0o600 });
        // `mode` only applies when the file is created. Tighten permissions for
        // an existing config as well so tokens are not left world-readable.
        try {
            fs.chmodSync(this.globalConfigPath, 0o600);
        }
        catch {
            // Some filesystems do not support chmod, especially on Windows.
        }
    }
    get() {
        return this.config;
    }
    update(patch) {
        this.config = { ...this.config, ...patch };
        this.save();
        return this.config;
    }
    setTokens(tokens) {
        if (!tokens) {
            this.config.tokens = null;
            this.save();
            return;
        }
        const cleanAccess = tokens.access_token?.replace(/^Bearer\s+/i, "").trim() || "";
        const cleanRefresh = tokens.refresh_token?.replace(/^Bearer\s+/i, "").trim() || "";
        const now = Date.now();
        const jwtExp = extractJwtExpMs(cleanAccess);
        this.config.tokens = {
            ...tokens,
            access_token: cleanAccess,
            refresh_token: cleanRefresh,
            expires_at: tokens.expires_at ||
                jwtExp ||
                (tokens.expires_in
                    ? now + tokens.expires_in * 1000
                    : now + 7200 * 1000),
            refresh_expires_at: tokens.refresh_expires_at ||
                (tokens.refresh_expires_in
                    ? now + tokens.refresh_expires_in * 1000
                    : now + 5184000 * 1000),
        };
        this.save();
    }
    setUser(user) {
        this.config.user = user;
        this.save();
    }
    setPermissionMode(mode) {
        this.config.permissionMode = mode;
        this.save();
    }
    setSelectedModel(model) {
        this.config.selectedModel = model;
        this.save();
    }
    addMcpServer(name, cfg) {
        this.config.mcpServers[name] = cfg;
        this.save();
    }
    removeMcpServer(name) {
        delete this.config.mcpServers[name];
        this.save();
    }
    isLoggedIn() {
        return Boolean(this.config.tokens?.access_token || this.config.tokens?.refresh_token);
    }
    isTokenExpired() {
        const tokens = this.config.tokens;
        if (!tokens?.access_token)
            return true;
        if (tokens.expires_at && Date.now() >= tokens.expires_at - 30000) {
            return true;
        }
        return false;
    }
    // Undo / file backup stack
    recordBackup(entry) {
        this.undoStack.push(entry);
        try {
            const backupDir = path.join(this.workspaceConfigDir, "backups");
            fs.mkdirSync(backupDir, { recursive: true });
            const metaFile = path.join(backupDir, "history.json");
            const history = this.undoStack.slice(-30).map((b) => ({
                path: b.path,
                existed: b.existed,
                timestamp: b.timestamp,
                description: b.description,
            }));
            fs.writeFileSync(metaFile, JSON.stringify(history, null, 2), "utf8");
        }
        catch {
            // ignore backup metadata write failures
        }
    }
    popUndo() {
        return this.undoStack.pop();
    }
    getUndoStack() {
        return [...this.undoStack];
    }
    // Local workspace memory storage
    getLocalMemories() {
        try {
            if (fs.existsSync(this.localMemoryPath)) {
                return JSON.parse(fs.readFileSync(this.localMemoryPath, "utf8"));
            }
        }
        catch {
            // ignore
        }
        return [];
    }
    addLocalMemory(content) {
        const items = this.getLocalMemories();
        const entry = {
            id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            content,
            created_at: new Date().toISOString(),
        };
        items.push(entry);
        fs.mkdirSync(this.workspaceConfigDir, { recursive: true });
        fs.writeFileSync(this.localMemoryPath, JSON.stringify(items, null, 2), "utf8");
        return entry;
    }
    deleteLocalMemory(id) {
        const items = this.getLocalMemories();
        const filtered = items.filter((m) => m.id !== id);
        if (filtered.length === items.length)
            return false;
        fs.mkdirSync(this.workspaceConfigDir, { recursive: true });
        fs.writeFileSync(this.localMemoryPath, JSON.stringify(filtered, null, 2), "utf8");
        return true;
    }
    clearLocalMemories() {
        fs.mkdirSync(this.workspaceConfigDir, { recursive: true });
        fs.writeFileSync(this.localMemoryPath, "[]", "utf8");
    }
}
