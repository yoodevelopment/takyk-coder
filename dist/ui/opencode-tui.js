import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { renderInlineMarkdown } from "./markdown.js";
import { TerminalScreen } from "./screen.js";
import { ansi, glyphs, theme, truncate, visibleLength } from "./theme.js";
function wrapLine(text, maxLen) {
    if (visibleLength(text) <= maxLen)
        return [text];
    const words = text.split(" ");
    const lines = [];
    let current = "";
    for (const w of words) {
        if (!current) {
            current = w;
        }
        else if (visibleLength(current + " " + w) <= maxLen) {
            current += " " + w;
        }
        else {
            lines.push(current);
            current = w;
        }
    }
    if (current)
        lines.push(current);
    return lines.length > 0 ? lines : [text];
}
export class OpenCodeTUI {
    screen = new TerminalScreen();
    workspaceRoot;
    getMode;
    setMode;
    getModel;
    setModel;
    getChatId;
    getTokens;
    isLoggedIn;
    commands;
    availableModels;
    onSubmitPrompt;
    onCommand;
    messages = [];
    inputBuffer = "";
    inputCursor = 0;
    inputHistory = [];
    inputHistoryIndex = -1;
    isRunningTurn = false;
    spinnerFrame = 0;
    spinnerTimer;
    currentStatusText = "";
    scrollOffset = 0;
    autoScroll = true;
    // Active modal
    activeModal = "none";
    modalQuery = "";
    modalSelectedIndex = 0;
    cachedFiles = [];
    lastFileScanTime = 0;
    isStarted = false;
    keyDataHandler = (data) => {
        void this.onKeyData(data);
    };
    resizeHandler = () => {
        this.render();
    };
    constructor(opts) {
        this.workspaceRoot = opts.workspaceRoot;
        this.getMode = opts.getMode;
        this.setMode = opts.setMode;
        this.getModel = opts.getModel;
        this.setModel = opts.setModel;
        this.getChatId = opts.getChatId;
        this.getTokens = opts.getTokens;
        this.isLoggedIn = opts.isLoggedIn;
        this.commands = opts.commands;
        this.availableModels = opts.availableModels;
        this.onSubmitPrompt = opts.onSubmitPrompt;
        this.onCommand = opts.onCommand;
        // Safety cleanup on unexpected exit
        process.on("exit", () => this.stop());
        process.on("SIGINT", () => {
            this.stop();
            process.exit(0);
        });
    }
    start() {
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
            return;
        }
        if (this.isStarted)
            return;
        this.isStarted = true;
        this.screen.enter();
        // Welcome card in viewport
        const curModel = this.getModel();
        this.addMessage({
            role: "system",
            title: "Takyk Coder — OpenCode Interface",
            content: `Модель: ${curModel} (TakykAI API v1)\nРабочая директория: ${this.workspaceRoot}\n\n• Нажимайте Tab для переключения режимов (BUILD / PLAN / YOLO)\n• Вводите @ для автодополнения и прикрепления файлов проекта\n• Вводите / или нажимайте Ctrl+P для палитры команд\n• Нажимайте Ctrl+X для меню быстрых действий (Leader Key)\n• Вводите !команда для запуска shell без обращения к нейросети`,
        });
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdin.setEncoding("utf-8");
        process.stdin.on("data", this.keyDataHandler);
        process.stdout.on("resize", this.resizeHandler);
        this.render();
    }
    stop() {
        if (!this.isStarted)
            return;
        this.isStarted = false;
        if (this.spinnerTimer) {
            clearInterval(this.spinnerTimer);
            this.spinnerTimer = undefined;
        }
        if (process.stdin.isTTY) {
            try {
                process.stdin.setRawMode(false);
            }
            catch {
                // ignore
            }
        }
        process.stdin.removeListener("data", this.keyDataHandler);
        process.stdout.removeListener("resize", this.resizeHandler);
        process.stdin.pause();
        this.screen.leave();
    }
    // Message Management
    addMessage(msg) {
        const full = {
            ...msg,
            id: "msg_" + Math.random().toString(36).slice(2, 9),
            timestamp: Date.now(),
        };
        this.messages.push(full);
        if (this.autoScroll) {
            this.scrollToBottom();
        }
        this.render();
        return full;
    }
    updateMessage(id, update) {
        const idx = this.messages.findIndex((m) => m.id === id);
        if (idx !== -1) {
            this.messages[idx] = { ...this.messages[idx], ...update };
            if (this.autoScroll) {
                this.scrollToBottom();
            }
            this.render();
        }
    }
    appendToLastAssistantMessage(delta) {
        const last = this.messages[this.messages.length - 1];
        if (last && last.role === "assistant") {
            last.content += delta;
            if (this.autoScroll) {
                this.scrollToBottom();
            }
            this.render();
        }
        else {
            this.addMessage({
                role: "assistant",
                content: delta,
                status: "running",
            });
        }
    }
    setTurnStatus(running, text = "") {
        this.isRunningTurn = running;
        this.currentStatusText = text;
        if (running) {
            if (!this.spinnerTimer) {
                const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
                this.spinnerTimer = setInterval(() => {
                    this.spinnerFrame = (this.spinnerFrame + 1) % frames.length;
                    this.render();
                }, 80);
            }
        }
        else {
            if (this.spinnerTimer) {
                clearInterval(this.spinnerTimer);
                this.spinnerTimer = undefined;
            }
        }
        this.render();
    }
    scrollToBottom() {
        this.scrollOffset = 999999;
    }
    // Workspace Files Scanner
    getWorkspaceFiles(force = false) {
        const now = Date.now();
        if (!force && this.cachedFiles.length > 0 && now - this.lastFileScanTime < 15000) {
            return this.cachedFiles;
        }
        const files = [];
        const ignoreDirs = new Set([
            "node_modules",
            ".git",
            "dist",
            ".gemini",
            "coverage",
            ".next",
            "build",
            ".cache",
            ".turbo",
        ]);
        const walk = (dir, depth = 0) => {
            if (depth > 5 || files.length >= 300)
                return;
            try {
                const entries = fs.readdirSync(dir, { withFileTypes: true });
                for (const entry of entries) {
                    if (entry.name.startsWith(".") && entry.name !== ".env.example")
                        continue;
                    if (entry.isDirectory()) {
                        if (!ignoreDirs.has(entry.name)) {
                            walk(path.join(dir, entry.name), depth + 1);
                        }
                    }
                    else if (entry.isFile()) {
                        const rel = path.relative(this.workspaceRoot, path.join(dir, entry.name)).replace(/\\/g, "/");
                        files.push(rel);
                        if (files.length >= 300)
                            return;
                    }
                }
            }
            catch {
                // ignore
            }
        };
        walk(this.workspaceRoot);
        this.cachedFiles = files.sort();
        this.lastFileScanTime = now;
        return this.cachedFiles;
    }
    expandFileMentions(text) {
        const mentionRegex = /@([a-zA-Z0-9_\-\.\/]+)/g;
        const matches = Array.from(text.matchAll(mentionRegex));
        if (matches.length === 0)
            return { expanded: text, attached: [] };
        const attached = [];
        const attachmentsText = [];
        for (const match of matches) {
            const rel = match[1];
            const full = path.resolve(this.workspaceRoot, rel);
            if (fs.existsSync(full) && fs.statSync(full).isFile()) {
                try {
                    const content = fs.readFileSync(full, "utf-8");
                    const lines = content.split(/\r?\n/).length;
                    attached.push({ file: rel, lines });
                    const snippet = content.split(/\r?\n/).slice(0, 500).join("\n");
                    attachmentsText.push(`\n[User referenced context file @${rel}]:\n\`\`\`${path.extname(rel).replace(/^\./, "")}\n${snippet}\n\`\`\`\n`);
                }
                catch {
                    // ignore
                }
            }
        }
        if (attachmentsText.length === 0)
            return { expanded: text, attached: [] };
        return {
            expanded: `${text}\n\n---\n${attachmentsText.join("\n")}`,
            attached,
        };
    }
    // Shell passthrough
    runShellCommand(cmdStr) {
        const raw = cmdStr.replace(/^!\s*/, "").trim();
        if (!raw)
            return;
        const start = Date.now();
        let stdout = "";
        let status = 0;
        try {
            const isWin = process.platform === "win32";
            const shell = isWin ? "powershell.exe" : "/bin/sh";
            const args = isWin ? ["-NoProfile", "-Command", raw] : ["-c", raw];
            const res = spawnSync(shell, args, {
                cwd: this.workspaceRoot,
                encoding: "utf-8",
                maxBuffer: 4 * 1024 * 1024,
            });
            status = res.status || 0;
            stdout = (res.stdout || "") + (res.stderr || "");
        }
        catch (err) {
            status = 1;
            stdout = err?.message || String(err);
        }
        const elapsed = Date.now() - start;
        this.addMessage({
            role: "shell",
            title: `! ${raw}`,
            content: stdout.trim() || "(команда не вернула вывод)",
            status: status === 0 ? "success" : "error",
            durationMs: elapsed,
        });
    }
    // Key Handler
    async onKeyData(data) {
        const key = data.toString("utf-8");
        // 1. Leader Mode Key Processing
        if (this.activeModal === "leader") {
            const k = key.toLowerCase();
            this.activeModal = "none";
            if (k === "m") {
                this.openModal("models");
                return;
            }
            if (k === "n") {
                await this.onCommand("new", []);
                return;
            }
            if (k === "u") {
                await this.onCommand("undo", []);
                return;
            }
            if (k === "l") {
                await this.onCommand("chats", []);
                return;
            }
            if (k === "q") {
                this.stop();
                process.exit(0);
            }
            this.render();
            return;
        }
        // 2. Modals Key Processing
        if (this.activeModal !== "none") {
            if (key === "\x1b" || key === "\x03") { // Esc / Ctrl+C
                this.activeModal = "none";
                this.render();
                return;
            }
            if (key === "\x1b[A") { // Up
                this.modalSelectedIndex = Math.max(0, this.modalSelectedIndex - 1);
                this.render();
                return;
            }
            if (key === "\x1b[B") { // Down
                const count = this.getModalItemCount();
                this.modalSelectedIndex = Math.min(Math.max(0, count - 1), this.modalSelectedIndex + 1);
                this.render();
                return;
            }
            if (key === "\r" || key === "\n" || key === "\t") {
                await this.commitModalSelection();
                return;
            }
            if (key === "\x7f" || key === "\b") { // Backspace in search
                if (this.modalQuery.length > 0) {
                    this.modalQuery = this.modalQuery.slice(0, -1);
                    this.modalSelectedIndex = 0;
                    this.render();
                }
                return;
            }
            if (!key.startsWith("\x1b") && key.length >= 1) {
                this.modalQuery += key;
                this.modalSelectedIndex = 0;
                this.render();
                return;
            }
            return;
        }
        // 3. Main Input Key Processing
        // Ctrl+C
        if (key === "\x03") {
            if (this.isRunningTurn) {
                this.setTurnStatus(false);
                this.addMessage({
                    role: "system",
                    content: "Генерация отменена пользователем (Ctrl+C).",
                });
                return;
            }
            if (this.inputBuffer.length > 0) {
                this.inputBuffer = "";
                this.inputCursor = 0;
                this.render();
                return;
            }
            this.stop();
            process.exit(0);
        }
        // Tab -> Switch Mode
        if (key === "\t") {
            const cur = this.getMode();
            const next = cur === "default" ? "plan" : cur === "plan" ? "auto" : "default";
            this.setMode(next);
            this.render();
            return;
        }
        // Ctrl+P -> Command Palette Modal
        if (key === "\x10") {
            this.openModal("palette");
            return;
        }
        // Ctrl+X -> Leader Key
        if (key === "\x18") {
            this.openModal("leader");
            return;
        }
        // PageUp
        if (key === "\x1b[5~") {
            this.scrollOffset = Math.max(0, this.scrollOffset - 8);
            this.autoScroll = false;
            this.render();
            return;
        }
        // PageDown
        if (key === "\x1b[6~") {
            this.scrollOffset += 8;
            this.render();
            return;
        }
        // Enter -> Submit
        if (key === "\r" || key === "\n") {
            const text = this.inputBuffer.trim();
            if (!text)
                return;
            this.inputHistory.push(text);
            this.inputHistoryIndex = this.inputHistory.length;
            this.inputBuffer = "";
            this.inputCursor = 0;
            this.autoScroll = true;
            // Check for ! shell
            if (text.startsWith("!")) {
                this.runShellCommand(text);
                return;
            }
            // Check for / command
            if (text.startsWith("/")) {
                const [cmd, ...args] = text.slice(1).trim().split(/\s+/);
                this.addMessage({
                    role: "user",
                    content: text,
                });
                await this.onCommand(cmd, args);
                return;
            }
            // Agent prompt with @file attachments
            const { expanded, attached } = this.expandFileMentions(text);
            let previewText = text;
            if (attached.length > 0) {
                previewText += `\n${theme.textDim(`[Прикреплено файлов: ${attached.map((a) => `@${a.file} (${a.lines} стр)`).join(", ")}]`)}`;
            }
            this.addMessage({
                role: "user",
                content: previewText,
            });
            await this.onSubmitPrompt(expanded);
            return;
        }
        // Backspace
        if (key === "\x7f" || key === "\b") {
            if (this.inputCursor > 0) {
                this.inputBuffer = this.inputBuffer.slice(0, this.inputCursor - 1) + this.inputBuffer.slice(this.inputCursor);
                this.inputCursor--;
                this.render();
            }
            return;
        }
        // Left Arrow
        if (key === "\x1b[D") {
            if (this.inputCursor > 0) {
                this.inputCursor--;
                this.render();
            }
            return;
        }
        // Right Arrow
        if (key === "\x1b[C") {
            if (this.inputCursor < this.inputBuffer.length) {
                this.inputCursor++;
                this.render();
            }
            return;
        }
        // Up Arrow (History or Scroll)
        if (key === "\x1b[A") {
            if (this.inputBuffer.length === 0 && this.inputHistory.length === 0) {
                this.scrollOffset = Math.max(0, this.scrollOffset - 3);
                this.autoScroll = false;
                this.render();
                return;
            }
            if (this.inputHistory.length > 0 && this.inputHistoryIndex > 0) {
                this.inputHistoryIndex--;
                this.inputBuffer = this.inputHistory[this.inputHistoryIndex] || "";
                this.inputCursor = this.inputBuffer.length;
                this.render();
            }
            return;
        }
        // Down Arrow (History or Scroll)
        if (key === "\x1b[B") {
            if (this.inputBuffer.length === 0 && this.inputHistory.length === 0) {
                this.scrollOffset += 3;
                this.render();
                return;
            }
            if (this.inputHistoryIndex < this.inputHistory.length - 1) {
                this.inputHistoryIndex++;
                this.inputBuffer = this.inputHistory[this.inputHistoryIndex] || "";
                this.inputCursor = this.inputBuffer.length;
                this.render();
            }
            else if (this.inputHistoryIndex === this.inputHistory.length - 1) {
                this.inputHistoryIndex = this.inputHistory.length;
                this.inputBuffer = "";
                this.inputCursor = 0;
                this.render();
            }
            return;
        }
        // Home (Ctrl+A or Escape Home)
        if (key === "\x01" || key === "\x1b[H" || key === "\x1b[1~") {
            this.inputCursor = 0;
            this.render();
            return;
        }
        // End (Ctrl+E or Escape End)
        if (key === "\x05" || key === "\x1b[F" || key === "\x1b[4~") {
            this.inputCursor = this.inputBuffer.length;
            this.render();
            return;
        }
        // Regular characters
        if (!key.startsWith("\x1b") && key.length >= 1) {
            if (key === "@") {
                this.openModal("files");
                return;
            }
            if (key === "/" && this.inputBuffer.length === 0) {
                this.openModal("palette");
                return;
            }
            this.inputBuffer = this.inputBuffer.slice(0, this.inputCursor) + key + this.inputBuffer.slice(this.inputCursor);
            this.inputCursor += key.length;
            this.render();
        }
    }
    openModal(type) {
        this.activeModal = type;
        this.modalQuery = "";
        this.modalSelectedIndex = 0;
        if (type === "files") {
            this.getWorkspaceFiles(true);
        }
        this.render();
    }
    getModalItemCount() {
        if (this.activeModal === "palette") {
            const q = this.modalQuery.toLowerCase();
            return this.commands.filter((c) => c.cmd.includes(q) || c.desc.toLowerCase().includes(q)).length;
        }
        if (this.activeModal === "files") {
            const q = this.modalQuery.toLowerCase();
            return this.getWorkspaceFiles().filter((f) => f.toLowerCase().includes(q)).length;
        }
        if (this.activeModal === "models") {
            return this.availableModels.length;
        }
        return 0;
    }
    async commitModalSelection() {
        if (this.activeModal === "palette") {
            const q = this.modalQuery.toLowerCase();
            const filtered = this.commands.filter((c) => c.cmd.includes(q) || c.desc.toLowerCase().includes(q));
            const picked = filtered[this.modalSelectedIndex];
            this.activeModal = "none";
            if (picked) {
                const [cmd, ...args] = picked.cmd.slice(1).split(/\s+/);
                this.addMessage({ role: "user", content: picked.cmd });
                await this.onCommand(cmd, args);
            }
            else {
                this.render();
            }
            return;
        }
        if (this.activeModal === "files") {
            const q = this.modalQuery.toLowerCase();
            const filtered = this.getWorkspaceFiles().filter((f) => f.toLowerCase().includes(q));
            const picked = filtered[this.modalSelectedIndex];
            this.activeModal = "none";
            if (picked) {
                this.inputBuffer = `${this.inputBuffer}@${picked} `;
                this.inputCursor = this.inputBuffer.length;
            }
            this.render();
            return;
        }
        if (this.activeModal === "models") {
            const chosen = this.availableModels[this.modalSelectedIndex];
            this.activeModal = "none";
            if (chosen) {
                this.setModel(chosen);
                this.addMessage({
                    role: "system",
                    content: `Модель переключена на: ${theme.brandBright(chosen)}`,
                });
            }
            this.render();
            return;
        }
    }
    // Atomic Full Frame Rendering
    render() {
        if (!this.isStarted)
            return;
        const { width, height } = this.screen.getDimensions();
        const composerHeight = 4;
        const headerHeight = 2;
        const viewportHeight = Math.max(4, height - headerHeight - composerHeight);
        // 1. Prepare Header
        const headerLines = this.renderHeader(width);
        // 2. Prepare Viewport Lines
        const allViewportLines = [];
        for (const msg of this.messages) {
            allViewportLines.push(...this.renderMessageBlock(msg, width));
        }
        // Scroll calculation
        const totalLines = allViewportLines.length;
        const maxScroll = Math.max(0, totalLines - viewportHeight);
        if (this.scrollOffset > maxScroll) {
            this.scrollOffset = maxScroll;
        }
        const visibleLines = allViewportLines.slice(this.scrollOffset, this.scrollOffset + viewportHeight);
        while (visibleLines.length < viewportHeight) {
            visibleLines.push(" ".repeat(width));
        }
        // 3. Prepare Composer Lines
        const composerLines = this.renderComposer(width);
        // Combine base frame
        const frameLines = [...headerLines, ...visibleLines, ...composerLines];
        // 4. If Modal is active, draw it on top
        if (this.activeModal !== "none") {
            this.drawModalOverlay(frameLines, width, height);
        }
        // Atomic write without terminal scrolling
        this.screen.writeFrame(frameLines.slice(0, height));
    }
    renderHeader(width) {
        const mode = this.getMode();
        const model = this.getModel();
        const tokens = this.getTokens();
        const wsName = path.basename(this.workspaceRoot) || "workspace";
        const modeBadge = mode === "auto"
            ? theme.badgeYolo(" YOLO ")
            : mode === "plan"
                ? theme.badgePlan(" PLAN ")
                : theme.badgeDefault(" BUILD ");
        const pct = Math.min(100, Math.round((tokens.used / Math.max(1, tokens.total)) * 100));
        const tokenDisplay = `${theme.textDim("tok:")} ${theme.textMuted(`${tokens.used} (${pct}%)`)}`;
        const title = `${theme.brandBright(glyphs.sparkle + " TAKYK CODER")} ${theme.textDim("v1.0.0")}`;
        const context = `${theme.amber(wsName)} ${theme.border(glyphs.vertical)} ${theme.cyan(model)} ${theme.border(glyphs.vertical)} ${tokenDisplay} ${theme.border(glyphs.vertical)} ${modeBadge}`;
        const padTitle = Math.max(2, width - visibleLength(title) - visibleLength(context) - 5);
        const line1 = `  ${title}${" ".repeat(padTitle)}${context}`;
        const line2 = `  ${theme.border(glyphs.horizontal.repeat(width - 4))}`;
        return [line1, line2];
    }
    renderMessageBlock(msg, width) {
        const lines = [];
        const maxInner = width - 8;
        if (msg.role === "user") {
            const top = `  ${theme.cyan(glyphs.topLeft + glyphs.horizontal + " ")}${theme.cyanBright("Пользователь")}${theme.cyan(" " + glyphs.horizontal.repeat(Math.max(2, width - 20)) + glyphs.topRight)}`;
            const bot = `  ${theme.cyan(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 4) + glyphs.bottomRight)}`;
            lines.push(top);
            for (const raw of (msg.content || "").split(/\r?\n/)) {
                for (const wrapped of wrapLine(raw, maxInner)) {
                    lines.push(`  ${theme.cyan(glyphs.vertical)}  ${theme.text(wrapped)}`);
                }
            }
            lines.push(bot);
        }
        else if (msg.role === "assistant") {
            const top = `  ${theme.brand(glyphs.topLeft + glyphs.horizontal + " ")}${theme.brandBright(glyphs.sparkle + " TakykAI")}${theme.brand(" " + glyphs.horizontal.repeat(Math.max(2, width - 16)) + glyphs.topRight)}`;
            const bot = `  ${theme.brand(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 4) + glyphs.bottomRight)}`;
            lines.push(top);
            for (const raw of (msg.content || "").split(/\r?\n/)) {
                for (const wrapped of wrapLine(raw, maxInner)) {
                    const formatted = renderInlineMarkdown(wrapped);
                    lines.push(`  ${theme.brand(glyphs.vertical)}  ${formatted}`);
                }
            }
            lines.push(bot);
        }
        else if (msg.role === "tool_call") {
            const header = `  ${theme.amber(glyphs.dot)} ${theme.amberBright(msg.title || "Tool Call")}${msg.details ? " " + theme.textDim(truncate(msg.details, maxInner - 20)) : ""}`;
            lines.push(header);
        }
        else if (msg.role === "tool_result") {
            const badge = msg.status === "success"
                ? theme.greenBright(glyphs.check + " " + (msg.title || "Результат"))
                : theme.redBright(glyphs.crossMark + " " + (msg.title || "Ошибка"));
            lines.push(`  ${badge} ${theme.textDim(`(${msg.durationMs || 0}ms)`)}`);
            if (msg.diff && msg.diff !== "(no changes)") {
                lines.push(`  ${theme.border(glyphs.topLeft + glyphs.horizontal + " ")}${theme.cyanBright("diff")}${theme.border(" " + glyphs.horizontal.repeat(Math.max(4, width - 12)) + glyphs.topRight)}`);
                for (const dl of msg.diff.split(/\r?\n/).slice(0, 20)) {
                    if (dl.startsWith("+") && !dl.startsWith("+++")) {
                        lines.push(`  ${theme.border(glyphs.vertical)} ${theme.greenBright(truncate(dl, maxInner))}`);
                    }
                    else if (dl.startsWith("-") && !dl.startsWith("---")) {
                        lines.push(`  ${theme.border(glyphs.vertical)} ${theme.redBright(truncate(dl, maxInner))}`);
                    }
                    else {
                        lines.push(`  ${theme.border(glyphs.vertical)} ${theme.textDim(truncate(dl, maxInner))}`);
                    }
                }
                lines.push(`  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(Math.max(4, width - 6)) + glyphs.bottomRight)}`);
            }
        }
        else if (msg.role === "shell") {
            const badge = msg.status === "success"
                ? theme.greenBright(`✔ ${msg.title} (${msg.durationMs}ms)`)
                : theme.redBright(`✖ ${msg.title} (${msg.durationMs}ms)`);
            lines.push(`  ${badge}`);
            for (const raw of (msg.content || "").split(/\r?\n/).slice(0, 15)) {
                lines.push(`    ${theme.textDim(truncate(raw, maxInner - 4))}`);
            }
        }
        else {
            // system
            lines.push(`  ${theme.textDim(glyphs.info)} ${theme.textMuted(truncate(msg.content || "", maxInner))}`);
        }
        lines.push(""); // spacing
        return lines;
    }
    renderComposer(width) {
        const mode = this.getMode();
        const modeBadge = mode === "auto"
            ? theme.badgeYolo(" YOLO ")
            : mode === "plan"
                ? theme.badgePlan(" PLAN ")
                : theme.badgeDefault(" BUILD ");
        const spinner = this.isRunningTurn
            ? ` ${theme.amberBright(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"][this.spinnerFrame])} ${theme.text(this.currentStatusText || "Думает...")} `
            : ` ${modeBadge} ${theme.textDim("Tab: mode • @: file • /: menu • ^P: palette • ^X: leader")} `;
        const topDashes = Math.max(2, width - visibleLength(spinner) - 6);
        const top = `  ${theme.border(glyphs.topLeft + glyphs.horizontal)}${spinner}${theme.border(glyphs.horizontal.repeat(topDashes) + glyphs.topRight)}`;
        // Input line with cursor
        const before = this.inputBuffer.slice(0, this.inputCursor);
        const at = this.inputBuffer.slice(this.inputCursor, this.inputCursor + 1) || " ";
        const after = this.inputBuffer.slice(this.inputCursor + 1);
        const cursorStr = `\x1b[7m${at}\x1b[27m`;
        const promptContent = this.inputBuffer.length === 0
            ? `${cursorStr} ${theme.textDim("Спросите о коде, введите @файл, /меню или !shell...")}`
            : `${before}${cursorStr}${after}`;
        const innerPad = Math.max(0, width - visibleLength(promptContent) - 8);
        const mid = `  ${theme.border(glyphs.vertical)}  ${theme.cyanBright(glyphs.pointer)} ${promptContent}${" ".repeat(innerPad)} ${theme.border(glyphs.vertical)}`;
        const botDashes = Math.max(2, width - 6);
        const bot = `  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(botDashes) + glyphs.bottomRight)}`;
        return [top, mid, bot];
    }
    drawModalOverlay(frameLines, screenWidth, screenHeight) {
        const modalWidth = Math.min(68, screenWidth - 6);
        const modalHeight = Math.min(14, screenHeight - 6);
        const startRow = Math.max(2, Math.floor((screenHeight - modalHeight) / 2));
        const startCol = Math.max(3, Math.floor((screenWidth - modalWidth) / 2));
        const innerWidth = modalWidth - 4;
        const modalLines = [];
        if (this.activeModal === "palette") {
            const q = this.modalQuery.toLowerCase();
            const items = this.commands.filter((c) => c.cmd.includes(q) || c.desc.toLowerCase().includes(q));
            modalLines.push(`╭─ ${theme.cyanBright("Command Palette")} ─────────────────────────────── ${theme.textDim("[Esc]")} ─╮`);
            modalLines.push(`│ > ${theme.text(this.modalQuery)}█${" ".repeat(Math.max(0, innerWidth - visibleLength(this.modalQuery) - 3))} │`);
            modalLines.push(`├${"─".repeat(modalWidth - 2)}┤`);
            const listHeight = modalHeight - 4;
            for (let i = 0; i < listHeight; i++) {
                const item = items[i];
                if (!item) {
                    modalLines.push(`│ ${" ".repeat(innerWidth)} │`);
                    continue;
                }
                const isSel = i === this.modalSelectedIndex;
                const marker = isSel ? theme.cyanBright("▸ ") : "  ";
                const cmdStr = isSel ? theme.brandBright(ansi.bold(item.cmd.padEnd(10))) : theme.brand(item.cmd.padEnd(10));
                const desc = truncate(item.desc, innerWidth - 14);
                const lineContent = `${marker}${cmdStr} ${theme.textDim("—")} ${theme.text(desc)}`;
                const pad = Math.max(0, innerWidth - visibleLength(lineContent));
                modalLines.push(`│ ${lineContent}${" ".repeat(pad)} │`);
            }
            modalLines.push(`╰${"─".repeat(modalWidth - 2)}╯`);
        }
        else if (this.activeModal === "files") {
            const q = this.modalQuery.toLowerCase();
            const items = this.getWorkspaceFiles().filter((f) => f.toLowerCase().includes(q));
            modalLines.push(`╭─ ${theme.cyanBright("Select File (@)")} ───────────────────────────── ${theme.textDim("[Esc]")} ─╮`);
            modalLines.push(`│ > ${theme.text(this.modalQuery)}█${" ".repeat(Math.max(0, innerWidth - visibleLength(this.modalQuery) - 3))} │`);
            modalLines.push(`├${"─".repeat(modalWidth - 2)}┤`);
            const listHeight = modalHeight - 4;
            for (let i = 0; i < listHeight; i++) {
                const f = items[i];
                if (!f) {
                    modalLines.push(`│ ${" ".repeat(innerWidth)} │`);
                    continue;
                }
                const isSel = i === this.modalSelectedIndex;
                const marker = isSel ? theme.cyanBright("▸ ") : "  ";
                const label = isSel ? theme.cyanBright(ansi.bold("@" + f)) : theme.text("@" + f);
                const pad = Math.max(0, innerWidth - visibleLength("@" + f) - 2);
                modalLines.push(`│ ${marker}${label}${" ".repeat(pad)} │`);
            }
            modalLines.push(`╰${"─".repeat(modalWidth - 2)}╯`);
        }
        else if (this.activeModal === "models") {
            const curModel = this.getModel();
            modalLines.push(`╭─ ${theme.cyanBright("Select Model")} ────────────────────────────────── ${theme.textDim("[Esc]")} ─╮`);
            modalLines.push(`├${"─".repeat(modalWidth - 2)}┤`);
            for (let i = 0; i < this.availableModels.length; i++) {
                const m = this.availableModels[i];
                const isSel = i === this.modalSelectedIndex;
                const isCur = m === curModel;
                const marker = isSel ? theme.cyanBright("▸ ") : "  ";
                const dot = isCur ? theme.greenBright("● ") : "○ ";
                const nameStr = isSel ? theme.cyanBright(ansi.bold(m)) : theme.text(m);
                const activeTag = isCur ? theme.greenBright(" [активна]") : "";
                const lineContent = `${marker}${dot}${nameStr}${activeTag}`;
                const pad = Math.max(0, innerWidth - visibleLength(lineContent));
                modalLines.push(`│ ${lineContent}${" ".repeat(pad)} │`);
            }
            while (modalLines.length < modalHeight - 1) {
                modalLines.push(`│ ${" ".repeat(innerWidth)} │`);
            }
            modalLines.push(`╰${"─".repeat(modalWidth - 2)}╯`);
        }
        else if (this.activeModal === "leader") {
            modalLines.push(`╭─ ${theme.brandBright("Leader Key [Ctrl+X]")} ───────────────────────────── ${theme.textDim("[Esc]")} ─╮`);
            modalLines.push(`├${"─".repeat(modalWidth - 2)}┤`);
            modalLines.push(`│  ${theme.cyanBright("m:")} Выбор модели TakykAI                                      │`);
            modalLines.push(`│  ${theme.cyanBright("n:")} Начать новый чат (/new)                                    │`);
            modalLines.push(`│  ${theme.cyanBright("u:")} Откатить последнее изменение файлов (/undo)               │`);
            modalLines.push(`│  ${theme.cyanBright("l:")} Список последних чатов на сервере (/chats)                 │`);
            modalLines.push(`│  ${theme.cyanBright("q:")} Выйти из Takyk Coder (/exit)                               │`);
            while (modalLines.length < modalHeight - 1) {
                modalLines.push(`│ ${" ".repeat(innerWidth)} │`);
            }
            modalLines.push(`╰${"─".repeat(modalWidth - 2)}╯`);
        }
        // Splice modal lines into frameLines
        for (let i = 0; i < modalLines.length; i++) {
            const r = startRow + i;
            if (r < frameLines.length) {
                const modalLine = modalLines[i];
                frameLines[r] = " ".repeat(startCol) + modalLine + " ".repeat(Math.max(0, screenWidth - startCol - visibleLength(modalLine)));
            }
        }
    }
}
