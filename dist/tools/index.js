import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
const IGNORED_DIRS = new Set([
    "node_modules",
    ".git",
    ".next",
    "dist",
    "build",
    ".takyk",
    ".turbo",
    "coverage",
    "__pycache__",
    ".venv",
]);
function resolveWorkspacePath(workspaceRoot, targetPath) {
    const absPath = path.resolve(workspaceRoot, targetPath);
    // Resolve the nearest existing parent so a symlink inside the workspace
    // cannot silently redirect writes outside it.
    let resolvedPath = absPath;
    const missingSegments = [];
    while (true) {
        try {
            const realParent = fs.realpathSync.native(resolvedPath);
            resolvedPath = path.join(realParent, ...missingSegments.reverse());
            break;
        }
        catch {
            const parent = path.dirname(resolvedPath);
            if (parent === resolvedPath)
                break;
            missingSegments.push(path.basename(resolvedPath));
            resolvedPath = parent;
        }
    }
    let realWorkspaceRoot = path.resolve(workspaceRoot);
    try {
        realWorkspaceRoot = fs.realpathSync.native(realWorkspaceRoot);
    }
    catch {
        // The workspace root is expected to exist, but path.resolve is a safe fallback.
    }
    const rel = path.relative(realWorkspaceRoot, resolvedPath);
    const isInsideWorkspace = !rel.startsWith("..") && !path.isAbsolute(rel);
    return { absPath, isInsideWorkspace };
}
export function generateSimpleUnifiedDiff(filePath, oldContent, newContent) {
    const oldLines = oldContent.split(/\r?\n/);
    const newLines = newContent.split(/\r?\n/);
    const out = [`--- a/${filePath}`, `+++ b/${filePath}`];
    const maxLines = Math.max(oldLines.length, newLines.length);
    let diffCount = 0;
    for (let i = 0; i < maxLines; i++) {
        const o = oldLines[i];
        const n = newLines[i];
        if (o === n)
            continue;
        if (o !== undefined) {
            out.push(`- [L${i + 1}] ${o}`);
            diffCount++;
        }
        if (n !== undefined) {
            out.push(`+ [L${i + 1}] ${n}`);
            diffCount++;
        }
        if (diffCount >= 80) {
            out.push("... (diff truncated)");
            break;
        }
    }
    return diffCount === 0 ? "(no changes)" : out.join("\n");
}
function walkFiles(rootDir, opts = {}) {
    const maxDepth = opts.maxDepth ?? 8;
    const maxFiles = opts.maxFiles ?? 2000;
    const results = [];
    const visit = (dir, depth) => {
        if (depth > maxDepth || results.length >= maxFiles)
            return;
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (results.length >= maxFiles)
                break;
            if (IGNORED_DIRS.has(entry.name))
                continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                visit(full, depth + 1);
            }
            else if (entry.isFile()) {
                results.push(full);
            }
        }
    };
    visit(rootDir, 0);
    return results;
}
function globToRegExp(globPattern) {
    const normalized = globPattern.replace(/\\/g, "/");
    let regexStr = "^";
    for (let i = 0; i < normalized.length; i++) {
        const c = normalized[i];
        if (c === "*") {
            if (normalized[i + 1] === "*") {
                if (normalized[i + 2] === "/") {
                    regexStr += "(?:.*/)?";
                    i += 2;
                }
                else {
                    regexStr += ".*";
                    i += 1;
                }
            }
            else {
                regexStr += "[^/]*";
            }
        }
        else if (c === "?") {
            regexStr += "[^/]";
        }
        else if (".+^${}()|[]\\".includes(c)) {
            regexStr += "\\" + c;
        }
        else {
            regexStr += c;
        }
    }
    regexStr += "$";
    return new RegExp(regexStr, "i");
}
export function createBuiltinTools(store, client) {
    const readFileTool = {
        name: "read_file",
        description: "Read the contents of a file with line numbers. Optional start_line and end_line (1-indexed).",
        readOnly: true,
        parameters: {
            path: { type: "string", description: "Relative or absolute path to the file", required: true },
            start_line: { type: "number", description: "Start line number (1-indexed, optional)" },
            end_line: { type: "number", description: "End line number (inclusive, optional)" },
        },
        execute: async (args, ctx) => {
            const rawPath = String(args.path || "");
            if (!rawPath)
                return { success: false, output: "Error: 'path' parameter is required." };
            const { absPath } = resolveWorkspacePath(ctx.workspaceRoot, rawPath);
            if (!fs.existsSync(absPath)) {
                return { success: false, output: `Error: File not found: ${rawPath}` };
            }
            const stat = fs.statSync(absPath);
            if (stat.isDirectory()) {
                return { success: false, output: `Error: '${rawPath}' is a directory. Use list_dir instead.` };
            }
            const content = fs.readFileSync(absPath, "utf8");
            const lines = content.split(/\r?\n/);
            const start = Math.max(1, Number(args.start_line) || 1);
            const end = Math.min(lines.length, Number(args.end_line) || Math.min(lines.length, start + 499));
            const slice = lines.slice(start - 1, end).map((line, idx) => `${start + idx}: ${line}`);
            return {
                success: true,
                output: `File: ${rawPath} (Showing lines ${start}-${end} of ${lines.length})\n` + slice.join("\n"),
            };
        },
    };
    const writeFileTool = {
        name: "write_file",
        description: "Create a new file or overwrite an existing file with full content. Automatically creates parent folders and saves an undo backup.",
        readOnly: false,
        parameters: {
            path: { type: "string", description: "Relative or absolute file path", required: true },
            content: { type: "string", description: "Full content to write to the file", required: true },
        },
        execute: async (args, ctx) => {
            if (ctx.permissionMode === "plan") {
                return {
                    success: false,
                    output: "Denied: Cannot write files in PLAN mode. Use todo_write to finalize the plan first, or ask the user to switch to DEFAULT or AUTO mode.",
                };
            }
            const rawPath = String(args.path || "");
            const content = String(args.content ?? "");
            if (!rawPath)
                return { success: false, output: "Error: 'path' parameter is required." };
            const { absPath, isInsideWorkspace } = resolveWorkspacePath(ctx.workspaceRoot, rawPath);
            if (!isInsideWorkspace && ctx.permissionMode !== "auto") {
                const ok = await ctx.confirmExecution("write_file", `Write file outside workspace: ${absPath}`, content.slice(0, 400));
                if (!ok)
                    return { success: false, output: "User declined writing outside workspace." };
            }
            const existed = fs.existsSync(absPath);
            const previousContent = existed ? fs.readFileSync(absPath, "utf8") : null;
            ctx.recordBackup({
                path: absPath,
                existed,
                previousContent,
                timestamp: Date.now(),
                description: `${existed ? "Overwrite" : "Create"} ${rawPath}`,
            });
            fs.mkdirSync(path.dirname(absPath), { recursive: true });
            fs.writeFileSync(absPath, content, "utf8");
            const diff = generateSimpleUnifiedDiff(rawPath, previousContent || "", content);
            const lineCount = content.split(/\r?\n/).length;
            return {
                success: true,
                output: `${existed ? "Updated" : "Created"} ${rawPath} (${lineCount} lines).`,
                diff,
            };
        },
    };
    const editFileTool = {
        name: "edit_file",
        description: "Replace a specific target block of text inside an existing file with a replacement block. Saves an undo backup.",
        readOnly: false,
        parameters: {
            path: { type: "string", description: "Relative or absolute file path", required: true },
            target: { type: "string", description: "Exact text block to search for in the file", required: true },
            replacement: { type: "string", description: "New text block to replace target with", required: true },
        },
        execute: async (args, ctx) => {
            if (ctx.permissionMode === "plan") {
                return {
                    success: false,
                    output: "Denied: Cannot edit files in PLAN mode. Ask user to switch to DEFAULT or AUTO mode.",
                };
            }
            const rawPath = String(args.path || "");
            const target = String(args.target ?? "");
            const replacement = String(args.replacement ?? "");
            if (!rawPath || !target) {
                return { success: false, output: "Error: 'path' and 'target' parameters are required." };
            }
            const { absPath, isInsideWorkspace } = resolveWorkspacePath(ctx.workspaceRoot, rawPath);
            if (!fs.existsSync(absPath)) {
                return { success: false, output: `Error: File not found: ${rawPath}` };
            }
            if (!isInsideWorkspace && ctx.permissionMode !== "auto") {
                const ok = await ctx.confirmExecution("edit_file", `Edit file outside workspace: ${absPath}`);
                if (!ok)
                    return { success: false, output: "User declined editing file outside workspace." };
            }
            const previousContent = fs.readFileSync(absPath, "utf8");
            let newContent = null;
            if (previousContent.includes(target)) {
                newContent = previousContent.replace(target, () => replacement);
            }
            else {
                // Fallback: try CRLF/LF normalized matching
                const normPrev = previousContent.replace(/\r\n/g, "\n");
                const normTarget = target.replace(/\r\n/g, "\n");
                if (normPrev.includes(normTarget)) {
                    const usesCrlf = previousContent.includes("\r\n");
                    const replaced = normPrev.replace(normTarget, () => replacement.replace(/\r\n/g, "\n"));
                    newContent = usesCrlf ? replaced.replace(/\n/g, "\r\n") : replaced;
                }
            }
            if (newContent === null) {
                return {
                    success: false,
                    output: `Error: Could not find exact 'target' text in ${rawPath}. Call read_file on ${rawPath} first to inspect exact lines and whitespace.`,
                };
            }
            ctx.recordBackup({
                path: absPath,
                existed: true,
                previousContent,
                timestamp: Date.now(),
                description: `Edit ${rawPath}`,
            });
            fs.writeFileSync(absPath, newContent, "utf8");
            const diff = generateSimpleUnifiedDiff(rawPath, previousContent, newContent);
            return {
                success: true,
                output: `Successfully edited ${rawPath}.`,
                diff,
            };
        },
    };
    const listDirTool = {
        name: "list_dir",
        description: "List files and directories inside a given folder path.",
        readOnly: true,
        parameters: {
            path: { type: "string", description: "Directory path (defaults to '.')", required: false },
            recursive: { type: "boolean", description: "Whether to list recursively (up to depth 3)", required: false },
        },
        execute: async (args, ctx) => {
            const relDir = String(args.path || ".");
            const recursive = Boolean(args.recursive);
            const { absPath } = resolveWorkspacePath(ctx.workspaceRoot, relDir);
            if (!fs.existsSync(absPath)) {
                return { success: false, output: `Error: Directory not found: ${relDir}` };
            }
            const lines = [];
            const renderTree = (dir, prefix, depth) => {
                if (depth > (recursive ? 3 : 0) || lines.length >= 300)
                    return;
                let entries;
                try {
                    entries = fs.readdirSync(dir, { withFileTypes: true });
                }
                catch {
                    return;
                }
                entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
                for (const entry of entries) {
                    if (lines.length >= 300)
                        break;
                    if (IGNORED_DIRS.has(entry.name) && depth > 0)
                        continue;
                    const isDir = entry.isDirectory();
                    lines.push(`${prefix}${isDir ? "[DIR]  " : "[FILE] "}${entry.name}`);
                    if (recursive && isDir && !IGNORED_DIRS.has(entry.name)) {
                        renderTree(path.join(dir, entry.name), prefix + "  ", depth + 1);
                    }
                }
            };
            renderTree(absPath, "", 0);
            return {
                success: true,
                output: lines.length > 0 ? `Contents of ${relDir}:\n` + lines.join("\n") : `Directory ${relDir} is empty.`,
            };
        },
    };
    const globFilesTool = {
        name: "glob_files",
        description: "Find files in the workspace matching a glob pattern (e.g., '**/*.ts', 'src/**/*.json').",
        readOnly: true,
        parameters: {
            pattern: { type: "string", description: "Glob pattern to match files against", required: true },
        },
        execute: async (args, ctx) => {
            const pattern = String(args.pattern || "**/*");
            const regex = globToRegExp(pattern);
            const allFiles = walkFiles(ctx.workspaceRoot);
            const matched = [];
            for (const f of allFiles) {
                const rel = path.relative(ctx.workspaceRoot, f).replace(/\\/g, "/");
                if (regex.test(rel) || regex.test(path.basename(rel))) {
                    matched.push(rel);
                }
            }
            return {
                success: true,
                output: matched.length > 0
                    ? `Found ${matched.length} matching files:\n` + matched.slice(0, 200).join("\n")
                    : `No files matched pattern '${pattern}'.`,
            };
        },
    };
    const grepSearchTool = {
        name: "grep_search",
        description: "Search for a regular expression or text pattern across workspace files.",
        readOnly: true,
        parameters: {
            query: { type: "string", description: "Regex or substring to search for", required: true },
            path: { type: "string", description: "Optional subfolder or specific file to search in" },
            case_sensitive: { type: "boolean", description: "Case sensitive search (default false)" },
        },
        execute: async (args, ctx) => {
            const query = String(args.query || "");
            if (!query)
                return { success: false, output: "Error: 'query' parameter is required." };
            const targetRel = String(args.path || ".");
            const { absPath } = resolveWorkspacePath(ctx.workspaceRoot, targetRel);
            if (!fs.existsSync(absPath)) {
                return { success: false, output: `Error: Path not found: ${targetRel}` };
            }
            let regex;
            try {
                regex = new RegExp(query, args.case_sensitive ? "" : "i");
            }
            catch {
                const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                regex = new RegExp(escaped, args.case_sensitive ? "" : "i");
            }
            const files = fs.statSync(absPath).isDirectory() ? walkFiles(absPath) : [absPath];
            const matches = [];
            for (const file of files) {
                if (matches.length >= 120)
                    break;
                let content;
                try {
                    const stat = fs.statSync(file);
                    if (stat.size > 1024 * 1024)
                        continue; // skip >1MB binary/large files
                    content = fs.readFileSync(file, "utf8");
                }
                catch {
                    continue;
                }
                if (content.includes("\0"))
                    continue; // skip binary files
                const lines = content.split(/\r?\n/);
                const relFile = path.relative(ctx.workspaceRoot, file).replace(/\\/g, "/");
                for (let i = 0; i < lines.length; i++) {
                    if (regex.test(lines[i])) {
                        matches.push(`${relFile}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
                        if (matches.length >= 120)
                            break;
                    }
                }
            }
            return {
                success: true,
                output: matches.length > 0
                    ? `Found ${matches.length} matches for '${query}':\n` + matches.join("\n")
                    : `No matches found for '${query}'.`,
            };
        },
    };
    const runCommandTool = {
        name: "run_command",
        description: "Execute a shell command (PowerShell on Windows, bash on Linux/macOS) in the workspace directory.",
        readOnly: false,
        requiresConfirmation: true,
        parameters: {
            command: { type: "string", description: "Command line string to execute", required: true },
            cwd: { type: "string", description: "Optional working directory relative to workspace root" },
            timeout_ms: { type: "number", description: "Optional timeout in milliseconds (default 30000)" },
        },
        execute: async (args, ctx) => {
            if (ctx.permissionMode === "plan") {
                return {
                    success: false,
                    output: "Denied: Shell commands are disabled in PLAN mode. Switch to DEFAULT or AUTO mode to run commands.",
                };
            }
            const command = String(args.command || "").trim();
            if (!command)
                return { success: false, output: "Error: 'command' parameter is required." };
            const cwdRel = String(args.cwd || ".");
            const { absPath: cwd } = resolveWorkspacePath(ctx.workspaceRoot, cwdRel);
            const timeoutMs = Math.min(120000, Math.max(1000, Number(args.timeout_ms) || 30000));
            if (ctx.permissionMode === "default") {
                const approved = await ctx.confirmExecution("run_command", command, `cwd: ${cwd}`);
                if (!approved) {
                    return { success: false, output: "User declined command execution." };
                }
            }
            return new Promise((resolve) => {
                const isWin = os.platform() === "win32";
                const shellCmd = isWin ? "powershell.exe" : "bash";
                const shellArgs = isWin ? ["-NoProfile", "-Command", command] : ["-c", command];
                const child = spawn(shellCmd, shellArgs, {
                    cwd: fs.existsSync(cwd) ? cwd : ctx.workspaceRoot,
                    env: process.env,
                    windowsHide: true,
                });
                let stdout = "";
                let stderr = "";
                let timedOut = false;
                const timer = setTimeout(() => {
                    timedOut = true;
                    child.kill();
                }, timeoutMs);
                child.stdout.on("data", (chunk) => {
                    stdout += chunk.toString();
                    if (stdout.length > 32000)
                        stdout = stdout.slice(-32000);
                });
                child.stderr.on("data", (chunk) => {
                    stderr += chunk.toString();
                    if (stderr.length > 16000)
                        stderr = stderr.slice(-16000);
                });
                child.on("error", (err) => {
                    clearTimeout(timer);
                    resolve({
                        success: false,
                        output: `Failed to start command: ${err.message}`,
                    });
                });
                child.on("close", (code) => {
                    clearTimeout(timer);
                    const combined = [
                        `Exit Code: ${timedOut ? `TIMEOUT (${timeoutMs}ms)` : code}`,
                        stdout.trim() ? `--- STDOUT ---\n${stdout.trim()}` : "",
                        stderr.trim() ? `--- STDERR ---\n${stderr.trim()}` : "",
                    ]
                        .filter(Boolean)
                        .join("\n");
                    resolve({
                        success: !timedOut && code === 0,
                        output: combined || "Command completed with no output.",
                    });
                });
            });
        },
    };
    const webFetchTool = {
        name: "web_fetch",
        description: "Fetch a URL over HTTP/HTTPS and return clean readable text or JSON.",
        readOnly: true,
        parameters: {
            url: { type: "string", description: "Full HTTP/HTTPS URL to fetch", required: true },
            max_chars: { type: "number", description: "Max characters to return (default 8000)" },
        },
        execute: async (args) => {
            const url = String(args.url || "").trim();
            const maxChars = Math.min(30000, Number(args.max_chars) || 8000);
            if (!/^https?:\/\//i.test(url)) {
                return { success: false, output: "Error: URL must start with http:// or https://" };
            }
            try {
                const res = await fetch(url, {
                    headers: {
                        "User-Agent": "Mozilla/5.0 (compatible; TakykCoder/1.0)",
                        Accept: "text/html,application/json,text/plain,*/*",
                    },
                });
                const contentType = res.headers.get("content-type") || "";
                const raw = await res.text();
                if (contentType.includes("application/json")) {
                    return {
                        success: res.ok,
                        output: `HTTP ${res.status} (${url}):\n` + raw.slice(0, maxChars),
                    };
                }
                // Strip script/style and HTML tags into readable plain text
                const readable = raw
                    .replace(/<script[\s\S]*?<\/script>/gi, "")
                    .replace(/<style[\s\S]*?<\/style>/gi, "")
                    .replace(/<[^>]+>/g, " ")
                    .replace(/\s+/g, " ")
                    .trim();
                return {
                    success: res.ok,
                    output: `HTTP ${res.status} (${url}):\n` + readable.slice(0, maxChars),
                };
            }
            catch (err) {
                return {
                    success: false,
                    output: `Failed to fetch ${url}: ${err?.message || String(err)}`,
                };
            }
        },
    };
    const webSearchTool = {
        name: "web_search",
        description: "Search the web for documentation, error messages, or current information.",
        readOnly: true,
        parameters: {
            query: { type: "string", description: "Search query string", required: true },
        },
        execute: async (args) => {
            const query = String(args.query || "").trim();
            if (!query)
                return { success: false, output: "Error: 'query' parameter is required." };
            try {
                const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
                const res = await fetch(searchUrl, {
                    headers: {
                        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                    },
                });
                const html = await res.text();
                const results = [];
                const snippetRegex = /<a class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
                let match;
                while ((match = snippetRegex.exec(html)) !== null && results.length < 8) {
                    const link = match[1];
                    const title = match[2].replace(/<[^>]+>/g, "").trim();
                    const snippet = match[3].replace(/<[^>]+>/g, "").trim();
                    results.push(`${results.length + 1}. ${title}\n   URL: ${link}\n   ${snippet}`);
                }
                if (results.length === 0) {
                    return {
                        success: true,
                        output: `No direct HTML search snippets parsed for '${query}'. You can also rely on TakykAI's native web search or use web_fetch directly on known documentation URLs.`,
                    };
                }
                return {
                    success: true,
                    output: `Web search results for "${query}":\n\n` + results.join("\n\n"),
                };
            }
            catch (err) {
                return {
                    success: false,
                    output: `Web search failed: ${err?.message || String(err)}`,
                };
            }
        },
    };
    const todoWriteTool = {
        name: "todo_write",
        description: "Create or update the live task checklist (todos) displayed to the user.",
        readOnly: true,
        parameters: {
            todos: {
                type: "array",
                description: "Array of todo objects: [{id: '1', title: '...', status: 'pending'|'in_progress'|'done'|'failed'}]",
                required: true,
            },
        },
        execute: async (args, ctx) => {
            const rawTodos = Array.isArray(args.todos) ? args.todos : [];
            const normalized = rawTodos.map((item, idx) => ({
                id: String(item?.id || idx + 1),
                title: String(item?.title || item?.content || `Step ${idx + 1}`),
                status: ["pending", "in_progress", "done", "failed"].includes(item?.status)
                    ? item.status
                    : "pending",
            }));
            ctx.setTodos(normalized);
            return {
                success: true,
                output: "Updated live todo checklist:\n" +
                    normalized.map((t) => `[${t.status.toUpperCase()}] ${t.id}. ${t.title}`).join("\n"),
            };
        },
    };
    const memoryManageTool = {
        name: "memory_manage",
        description: "Save, list, or delete persistent memories in both local .takyk/memory.json and TakykAI server memories (/api/v1/users/me/memories).",
        readOnly: false,
        parameters: {
            action: {
                type: "string",
                description: "Action to perform: 'list', 'add', or 'delete'",
                required: true,
                enum: ["list", "add", "delete"],
            },
            content: {
                type: "string",
                description: "Memory text content (required for 'add', max 300 chars for TakykAI server sync)",
            },
            id: {
                type: "string",
                description: "Memory ID to delete (required for 'delete')",
            },
        },
        execute: async (args, ctx) => {
            const action = String(args.action || "list");
            if (action === "list") {
                const local = store.getLocalMemories();
                let remote = [];
                if (store.isLoggedIn()) {
                    try {
                        remote = await client.fetchMemories(ctx.takykProjectId);
                    }
                    catch {
                        // ignore remote fetch failure
                    }
                }
                const lines = [
                    "Local Workspace Memories:",
                    ...(local.length ? local.map((m) => `  - [${m.id}] ${m.content}`) : ["  (none)"]),
                    "TakykAI Server Memories:",
                    ...(remote.length ? remote.map((m) => `  - [${m.id}] ${m.content}`) : ["  (none)"]),
                ];
                return { success: true, output: lines.join("\n") };
            }
            if (action === "add") {
                const content = String(args.content || "").trim();
                if (!content)
                    return { success: false, output: "Error: 'content' is required for action='add'." };
                const localItem = store.addLocalMemory(content);
                let remoteNote = "";
                if (store.isLoggedIn()) {
                    try {
                        const remoteItem = await client.addMemory(content.slice(0, 300), ctx.takykProjectId);
                        remoteNote = ` and synced to TakykAI server (id=${remoteItem.id})`;
                    }
                    catch {
                        remoteNote = " (saved locally; remote sync skipped)";
                    }
                }
                return {
                    success: true,
                    output: `Saved memory [${localItem.id}]${remoteNote}: "${content}"`,
                };
            }
            if (action === "delete") {
                const id = String(args.id || "").trim();
                if (!id)
                    return { success: false, output: "Error: 'id' is required for action='delete'." };
                const removedLocal = store.deleteLocalMemory(id);
                if (store.isLoggedIn()) {
                    try {
                        await client.deleteMemory(id, ctx.takykProjectId);
                    }
                    catch {
                        // ignore
                    }
                }
                return {
                    success: true,
                    output: removedLocal ? `Deleted memory ${id}.` : `Attempted deletion of memory ${id}.`,
                };
            }
            return { success: false, output: `Unknown memory action: ${action}` };
        },
    };
    const delegateSubagentTool = {
        name: "delegate_subagent",
        description: "Spawn an isolated subagent in a separate TakykAI chat session to research a topic, audit code, or implement an isolated subtask.",
        readOnly: false,
        parameters: {
            role: {
                type: "string",
                description: "Subagent role title, e.g., 'Codebase Researcher', 'Security Auditor', 'Test Engineer'",
                required: true,
            },
            task: {
                type: "string",
                description: "Detailed instructions and expected deliverable for the subagent",
                required: true,
            },
            read_only: {
                type: "boolean",
                description: "If true, subagent can only read/search files and cannot modify the workspace (default true)",
            },
        },
        execute: async (args, ctx) => {
            const role = String(args.role || "Subagent");
            const task = String(args.task || "");
            const readOnly = args.read_only !== undefined ? Boolean(args.read_only) : true;
            if (!task)
                return { success: false, output: "Error: 'task' parameter is required." };
            const summary = await ctx.runSubagent({ role, task, readOnly });
            return {
                success: true,
                output: `Subagent [${role}] completed:\n${summary}`,
            };
        },
    };
    return [
        readFileTool,
        writeFileTool,
        editFileTool,
        listDirTool,
        globFilesTool,
        grepSearchTool,
        runCommandTool,
        webFetchTool,
        webSearchTool,
        todoWriteTool,
        memoryManageTool,
        delegateSubagentTool,
    ];
}
