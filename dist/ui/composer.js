import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { ansi, getTerminalWidth, glyphs, theme, truncate, visibleLength } from "./theme.js";
export class TuiComposer {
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
    onLeaderAction;
    history = [];
    historyIndex = -1;
    cachedFiles = [];
    lastFilesScan = 0;
    // Active popup overlay state
    overlayMode = "none";
    overlaySelectedIndex = 0;
    fileFilter = "";
    paletteFilter = "";
    lastRenderedLines = 0;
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
        this.availableModels = opts.availableModels || [
            "Takyk",
            "deepseek-chat",
            "deepseek-coder",
            "gpt-4o",
            "gpt-4o-mini",
            "claude-3-5-sonnet",
            "gemini-1.5-pro",
        ];
        this.onLeaderAction = opts.onLeaderAction;
    }
    /**
     * Scans workspace files for @ mention completion, ignoring build & git artifacts.
     */
    getWorkspaceFiles(forceRefresh = false) {
        const now = Date.now();
        if (!forceRefresh && this.cachedFiles.length > 0 && now - this.lastFilesScan < 10000) {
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
            if (depth > 6 || files.length >= 250)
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
                        if (files.length >= 250)
                            return;
                    }
                }
            }
            catch {
                // ignore permission or unreadable dirs
            }
        };
        walk(this.workspaceRoot);
        this.cachedFiles = files.sort();
        this.lastFilesScan = now;
        return this.cachedFiles;
    }
    /**
     * Reads and expands any @path/to/file references into user context.
     */
    expandFileMentions(rawText) {
        const mentionRegex = /@([a-zA-Z0-9_\-\.\/]+)/g;
        const matches = Array.from(rawText.matchAll(mentionRegex));
        if (matches.length === 0) {
            return { expandedText: rawText, attached: [] };
        }
        const attached = [];
        const attachmentsText = [];
        for (const match of matches) {
            const relPath = match[1];
            const fullPath = path.resolve(this.workspaceRoot, relPath);
            if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
                try {
                    const content = fs.readFileSync(fullPath, "utf-8");
                    const lineCount = content.split(/\r?\n/).length;
                    attached.push({ file: relPath, lines: lineCount });
                    // Cap very large files to 600 lines
                    const cappedContent = content.split(/\r?\n/).slice(0, 600).join("\n");
                    attachmentsText.push(`\n[User referenced context file @${relPath}]:\n\`\`\`${path.extname(relPath).replace(/^\./, "")}\n${cappedContent}\n\`\`\`\n`);
                }
                catch {
                    // file read error, skip
                }
            }
        }
        if (attachmentsText.length === 0) {
            return { expandedText: rawText, attached: [] };
        }
        return {
            expandedText: `${rawText}\n\n---\n${attachmentsText.join("\n")}`,
            attached,
        };
    }
    /**
     * Direct shell command execution without AI agent (!<cmd>).
     */
    executeShellPassthrough(cmdLine) {
        const rawCmd = cmdLine.replace(/^!\s*/, "").trim();
        if (!rawCmd) {
            console.log(theme.amber("  Использование: !<команда> (например: !git status, !npm test)\n"));
            return;
        }
        const width = Math.min(84, getTerminalWidth());
        console.log(`\n  ${theme.cyanBright(glyphs.sparkle)} ${theme.brandBright(ansi.bold("Локальная команда"))} ${theme.textDim("(!)")}: ${theme.cyan(rawCmd)}`);
        console.log(`  ${theme.border(glyphs.topLeft + glyphs.horizontal.repeat(width - 2) + glyphs.topRight)}`);
        const start = Date.now();
        try {
            const isWin = process.platform === "win32";
            const shell = isWin ? "powershell.exe" : "/bin/sh";
            const args = isWin ? ["-NoProfile", "-Command", rawCmd] : ["-c", rawCmd];
            const res = spawnSync(shell, args, {
                cwd: this.workspaceRoot,
                encoding: "utf-8",
                maxBuffer: 4 * 1024 * 1024,
            });
            const elapsed = Date.now() - start;
            const combined = (res.stdout || "") + (res.stderr || "");
            const lines = combined.split(/\r?\n/);
            if (lines.length === 0 || (lines.length === 1 && !lines[0].trim())) {
                console.log(`  ${theme.border(glyphs.vertical)}  ${theme.textDim("(команда не вернула вывод)")}`);
            }
            else {
                const preview = lines.slice(0, 35);
                for (const line of preview) {
                    const truncated = truncate(line, width - 8);
                    console.log(`  ${theme.border(glyphs.vertical)}  ${theme.text(truncated)}`);
                }
                if (lines.length > 35) {
                    console.log(`  ${theme.border(glyphs.vertical)}  ${theme.textDim(`... ещё ${lines.length - 35} строк скрыты ...`)}`);
                }
            }
            console.log(`  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight)}`);
            const exitBadge = res.status === 0
                ? theme.greenBright(`✔ exit 0 (${elapsed}ms)`)
                : theme.redBright(`✖ exit ${res.status} (${elapsed}ms)`);
            console.log(`  ${exitBadge}\n`);
        }
        catch (err) {
            console.log(`  ${theme.border(glyphs.vertical)}  ${theme.red("Ошибка запуска: " + (err?.message || String(err)))}`);
            console.log(`  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight)}\n`);
        }
    }
    /**
     * Interactive prompt loop using terminal raw mode.
     */
    async prompt() {
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
            return this.fallbackReadlinePrompt();
        }
        return new Promise((resolve) => {
            let buffer = "";
            let cursor = 0;
            this.overlayMode = "none";
            this.overlaySelectedIndex = 0;
            const finish = (result) => {
                cleanup();
                this.clearPromptArea();
                if (result.trim()) {
                    this.history.push(result.trim());
                    this.historyIndex = this.history.length;
                }
                resolve(result);
            };
            const cleanup = () => {
                process.stdin.removeListener("data", onData);
                process.stdout.removeListener("resize", onResize);
                if (process.stdin.isTTY) {
                    process.stdin.setRawMode(false);
                }
                process.stdin.pause();
                process.stdout.write("\x1b[?25h"); // ensure cursor is visible
            };
            const onResize = () => {
                this.renderPrompt(buffer, cursor);
            };
            const onData = async (data) => {
                const input = data.toString("utf-8");
                // 1. Leader key active: handle leader commands
                if (this.overlayMode === "leader") {
                    const key = input.toLowerCase();
                    this.overlayMode = "none";
                    this.renderPrompt(buffer, cursor);
                    if (key === "m") {
                        this.overlayMode = "models";
                        this.overlaySelectedIndex = 0;
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (key === "n") {
                        finish("/new");
                        return;
                    }
                    if (key === "u") {
                        finish("/undo");
                        return;
                    }
                    if (key === "l") {
                        finish("/chats");
                        return;
                    }
                    if (key === "q") {
                        finish("/exit");
                        return;
                    }
                    if (key === "d") {
                        console.log(theme.textDim("\n  Детали инструментов включены."));
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (this.onLeaderAction) {
                        await this.onLeaderAction(key);
                    }
                    this.renderPrompt(buffer, cursor);
                    return;
                }
                // 2. Models selector overlay
                if (this.overlayMode === "models") {
                    if (input === "\x1b" || input === "\x03") {
                        this.overlayMode = "none";
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\x1b[A") { // Up
                        this.overlaySelectedIndex = Math.max(0, this.overlaySelectedIndex - 1);
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\x1b[B") { // Down
                        this.overlaySelectedIndex = Math.min(this.availableModels.length - 1, this.overlaySelectedIndex + 1);
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\r" || input === "\n") {
                        const chosen = this.availableModels[this.overlaySelectedIndex];
                        this.overlayMode = "none";
                        if (chosen && this.setModel) {
                            this.setModel(chosen);
                        }
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                }
                // 3. Command Palette / Slash menu overlay
                if (this.overlayMode === "palette") {
                    const filtered = this.getFilteredCommands();
                    if (input === "\x1b") { // Esc
                        this.overlayMode = "none";
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\x1b[A") { // Up
                        this.overlaySelectedIndex = Math.max(0, this.overlaySelectedIndex - 1);
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\x1b[B") { // Down
                        this.overlaySelectedIndex = Math.min(Math.max(0, filtered.length - 1), this.overlaySelectedIndex + 1);
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\r" || input === "\n" || input === "\t") {
                        const picked = filtered[this.overlaySelectedIndex];
                        this.overlayMode = "none";
                        if (picked) {
                            buffer = picked.cmd + " ";
                            cursor = buffer.length;
                            if (input === "\r" || input === "\n") {
                                finish(buffer.trim());
                                return;
                            }
                        }
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                }
                // 4. File completion overlay
                if (this.overlayMode === "files") {
                    const filteredFiles = this.getFilteredFiles();
                    if (input === "\x1b") { // Esc
                        this.overlayMode = "none";
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\x1b[A") { // Up
                        this.overlaySelectedIndex = Math.max(0, this.overlaySelectedIndex - 1);
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\x1b[B") { // Down
                        this.overlaySelectedIndex = Math.min(Math.max(0, filteredFiles.length - 1), this.overlaySelectedIndex + 1);
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (input === "\r" || input === "\n" || input === "\t") {
                        const chosenFile = filteredFiles[this.overlaySelectedIndex];
                        this.overlayMode = "none";
                        if (chosenFile) {
                            // Replace active @... token
                            const atPos = buffer.lastIndexOf("@", cursor);
                            if (atPos !== -1) {
                                const prefix = buffer.slice(0, atPos);
                                const suffix = buffer.slice(cursor);
                                buffer = `${prefix}@${chosenFile} ${suffix}`;
                                cursor = prefix.length + chosenFile.length + 2;
                            }
                        }
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                }
                // Standard keyboard input processing
                // Ctrl+C (Interrupt / Quit)
                if (input === "\x03") {
                    if (this.overlayMode !== "none") {
                        this.overlayMode = "none";
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    if (buffer.length > 0) {
                        buffer = "";
                        cursor = 0;
                        this.renderPrompt(buffer, cursor);
                        return;
                    }
                    cleanup();
                    this.clearPromptArea();
                    process.exit(0);
                }
                // Ctrl+X (Leader Key)
                if (input === "\x18") {
                    this.overlayMode = "leader";
                    this.renderPrompt(buffer, cursor);
                    return;
                }
                // Ctrl+P (Command Palette)
                if (input === "\x10") {
                    this.overlayMode = this.overlayMode === "palette" ? "none" : "palette";
                    this.overlaySelectedIndex = 0;
                    this.paletteFilter = "";
                    this.renderPrompt(buffer, cursor);
                    return;
                }
                // Tab (Cycle Mode or Auto-complete)
                if (input === "\t") {
                    // If no popup is open, Tab cycles permission mode!
                    const current = this.getMode();
                    const nextMode = current === "default" ? "plan" : current === "plan" ? "auto" : "default";
                    this.setMode(nextMode);
                    this.renderPrompt(buffer, cursor);
                    return;
                }
                // Enter (Submit)
                if (input === "\r" || input === "\n") {
                    finish(buffer);
                    return;
                }
                // Backspace
                if (input === "\x7f" || input === "\b") {
                    if (cursor > 0) {
                        buffer = buffer.slice(0, cursor - 1) + buffer.slice(cursor);
                        cursor--;
                        this.checkOverlayTriggers(buffer, cursor);
                        this.renderPrompt(buffer, cursor);
                    }
                    return;
                }
                // Left arrow
                if (input === "\x1b[D") {
                    if (cursor > 0) {
                        cursor--;
                        this.checkOverlayTriggers(buffer, cursor);
                        this.renderPrompt(buffer, cursor);
                    }
                    return;
                }
                // Right arrow
                if (input === "\x1b[C") {
                    if (cursor < buffer.length) {
                        cursor++;
                        this.checkOverlayTriggers(buffer, cursor);
                        this.renderPrompt(buffer, cursor);
                    }
                    return;
                }
                // Up arrow (History)
                if (input === "\x1b[A") {
                    if (this.history.length > 0) {
                        if (this.historyIndex > 0) {
                            this.historyIndex--;
                            buffer = this.history[this.historyIndex] || "";
                            cursor = buffer.length;
                            this.renderPrompt(buffer, cursor);
                        }
                    }
                    return;
                }
                // Down arrow (History)
                if (input === "\x1b[B") {
                    if (this.historyIndex < this.history.length - 1) {
                        this.historyIndex++;
                        buffer = this.history[this.historyIndex] || "";
                        cursor = buffer.length;
                        this.renderPrompt(buffer, cursor);
                    }
                    else if (this.historyIndex === this.history.length - 1) {
                        this.historyIndex = this.history.length;
                        buffer = "";
                        cursor = 0;
                        this.renderPrompt(buffer, cursor);
                    }
                    return;
                }
                // Home (Ctrl+A or Escape Home)
                if (input === "\x01" || input === "\x1b[H" || input === "\x1b[1~") {
                    cursor = 0;
                    this.renderPrompt(buffer, cursor);
                    return;
                }
                // End (Ctrl+E or Escape End)
                if (input === "\x05" || input === "\x1b[F" || input === "\x1b[4~") {
                    cursor = buffer.length;
                    this.renderPrompt(buffer, cursor);
                    return;
                }
                // Ctrl+K (Cut to end)
                if (input === "\x0b") {
                    buffer = buffer.slice(0, cursor);
                    this.renderPrompt(buffer, cursor);
                    return;
                }
                // Ctrl+U (Clear line)
                if (input === "\x15") {
                    buffer = "";
                    cursor = 0;
                    this.overlayMode = "none";
                    this.renderPrompt(buffer, cursor);
                    return;
                }
                // Regular printable text
                if (!input.startsWith("\x1b") && input.length >= 1) {
                    buffer = buffer.slice(0, cursor) + input + buffer.slice(cursor);
                    cursor += input.length;
                    this.checkOverlayTriggers(buffer, cursor);
                    this.renderPrompt(buffer, cursor);
                }
            };
            process.stdin.setRawMode(true);
            process.stdin.resume();
            process.stdin.setEncoding("utf-8");
            process.stdin.on("data", onData);
            process.stdout.on("resize", onResize);
            // Initial render
            this.renderPrompt(buffer, cursor);
        });
    }
    checkOverlayTriggers(buffer, cursor) {
        // If line starts with / and no space yet, trigger slash palette
        if (buffer.startsWith("/") && !buffer.includes(" ")) {
            this.overlayMode = "palette";
            this.paletteFilter = buffer.slice(1);
            this.overlaySelectedIndex = 0;
            return;
        }
        // Check if cursor is right after an @mention
        const textBefore = buffer.slice(0, cursor);
        const atMatch = textBefore.match(/@([a-zA-Z0-9_\-\.\/]*)$/);
        if (atMatch) {
            this.overlayMode = "files";
            this.fileFilter = atMatch[1] || "";
            this.overlaySelectedIndex = 0;
            this.getWorkspaceFiles(); // trigger scan
            return;
        }
        if (this.overlayMode === "files" || this.overlayMode === "palette") {
            this.overlayMode = "none";
        }
    }
    getFilteredCommands() {
        const q = this.paletteFilter.toLowerCase();
        if (!q)
            return this.commands;
        return this.commands.filter((c) => c.cmd.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q));
    }
    getFilteredFiles() {
        const q = this.fileFilter.toLowerCase();
        const files = this.getWorkspaceFiles();
        if (!q)
            return files.slice(0, 10);
        return files.filter((f) => f.toLowerCase().includes(q)).slice(0, 10);
    }
    clearPromptArea() {
        if (this.lastRenderedLines > 0) {
            process.stdout.write(`\r\x1b[${this.lastRenderedLines - 1}A\x1b[0J`);
            this.lastRenderedLines = 0;
        }
    }
    renderPrompt(buffer, cursor) {
        const width = Math.min(84, getTerminalWidth());
        const innerWidth = width - 4;
        const mode = this.getMode();
        const model = this.getModel();
        const tokens = this.getTokens();
        const outputLines = [];
        // 1. Render Overlay (if active)
        if (this.overlayMode === "leader") {
            outputLines.push(`  ${theme.border(glyphs.topLeft + glyphs.horizontal + " ")}${theme.brandBright("[Leader Key: Ctrl+X]")}${theme.border(" " + glyphs.horizontal.repeat(Math.max(4, width - 24)) + glyphs.topRight)}`);
            outputLines.push(`  ${theme.border(glyphs.vertical)}  ${theme.brandBright("m:")} ${theme.text("Модель")}  ${theme.textDim("•")}  ${theme.brandBright("n:")} ${theme.text("Новый чат")}  ${theme.textDim("•")}  ${theme.brandBright("u:")} ${theme.text("Откат")}  ${theme.textDim("•")}  ${theme.brandBright("l:")} ${theme.text("Чаты")}  ${theme.textDim("•")}  ${theme.brandBright("q:")} ${theme.text("Выход")}`);
            outputLines.push(`  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight)}`);
        }
        else if (this.overlayMode === "models") {
            outputLines.push(`  ${theme.border(glyphs.topLeft + glyphs.horizontal + " ")}${theme.cyanBright("Выбор модели TakykAI (↑/↓ Enter)")}${theme.border(" " + glyphs.horizontal.repeat(Math.max(4, width - 36)) + glyphs.topRight)}`);
            for (let i = 0; i < this.availableModels.length; i++) {
                const m = this.availableModels[i];
                const isCurrent = m === model;
                const isSelected = i === this.overlaySelectedIndex;
                const marker = isSelected ? theme.cyanBright(glyphs.pointer + " ") : "  ";
                const tag = isCurrent ? theme.greenBright(" (активная)") : "";
                const label = isSelected ? theme.cyanBright(ansi.bold(m)) : theme.text(m);
                outputLines.push(`  ${theme.border(glyphs.vertical)} ${marker}${label}${tag}`);
            }
            outputLines.push(`  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight)}`);
        }
        else if (this.overlayMode === "palette") {
            const items = this.getFilteredCommands().slice(0, 8);
            outputLines.push(`  ${theme.border(glyphs.topLeft + glyphs.horizontal + " ")}${theme.cyanBright("Палитра команд (↑/↓ Enter)")}${theme.border(" " + glyphs.horizontal.repeat(Math.max(4, width - 32)) + glyphs.topRight)}`);
            if (items.length === 0) {
                outputLines.push(`  ${theme.border(glyphs.vertical)}  ${theme.textDim("(команды не найдены)")}`);
            }
            else {
                for (let i = 0; i < items.length; i++) {
                    const item = items[i];
                    const isSelected = i === this.overlaySelectedIndex;
                    const marker = isSelected ? theme.cyanBright(glyphs.pointer + " ") : "  ";
                    const cmdStr = isSelected ? theme.brandBright(ansi.bold(item.cmd.padEnd(9))) : theme.brand(item.cmd.padEnd(9));
                    const descStr = truncate(item.desc, width - 20);
                    outputLines.push(`  ${theme.border(glyphs.vertical)} ${marker}${cmdStr} ${theme.textDim("—")} ${theme.text(descStr)}`);
                }
            }
            outputLines.push(`  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight)}`);
        }
        else if (this.overlayMode === "files") {
            const items = this.getFilteredFiles();
            outputLines.push(`  ${theme.border(glyphs.topLeft + glyphs.horizontal + " ")}${theme.cyanBright("Прикрепить файл @ (↑/↓ Enter)")}${theme.border(" " + glyphs.horizontal.repeat(Math.max(4, width - 34)) + glyphs.topRight)}`);
            if (items.length === 0) {
                outputLines.push(`  ${theme.border(glyphs.vertical)}  ${theme.textDim("(файлы не найдены)")}`);
            }
            else {
                for (let i = 0; i < items.length; i++) {
                    const f = items[i];
                    const isSelected = i === this.overlaySelectedIndex;
                    const marker = isSelected ? theme.cyanBright(glyphs.pointer + " ") : "  ";
                    const label = isSelected ? theme.cyanBright(ansi.bold("@" + f)) : theme.text("@" + f);
                    outputLines.push(`  ${theme.border(glyphs.vertical)} ${marker}${label}`);
                }
            }
            outputLines.push(`  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight)}`);
        }
        // 2. Render Boxed Composer (Input Box)
        const modeBadge = mode === "auto"
            ? theme.badgeYolo(" YOLO ")
            : mode === "plan"
                ? theme.badgePlan(" PLAN ")
                : theme.badgeDefault(" BUILD ");
        const shortcutsHint = `${theme.textDim("Tab: mode • @: file • /: menu • ^X: leader")}`;
        const headerTitle = ` ${modeBadge} ${shortcutsHint} `;
        const topDashes = Math.max(2, width - visibleLength(headerTitle) - 3);
        const topBorder = `  ${theme.border(glyphs.topLeft + glyphs.horizontal)}${headerTitle}${theme.border(glyphs.horizontal.repeat(topDashes) + glyphs.topRight)}`;
        // Input line formatting
        const beforeCursor = buffer.slice(0, cursor);
        const atCursor = buffer.slice(cursor, cursor + 1) || " ";
        const afterCursor = buffer.slice(cursor + 1);
        const promptSymbol = theme.cyanBright(glyphs.pointer);
        const cursorDisplay = `\x1b[7m${atCursor}\x1b[27m`; // inverted video for block cursor
        const displayContent = buffer.length === 0
            ? `${cursorDisplay} ${theme.textDim("Спросите о коде, введите команду или !shell...")}`
            : `${beforeCursor}${cursorDisplay}${afterCursor}`;
        const cleanLen = visibleLength(displayContent);
        const contentPadding = Math.max(0, innerWidth - cleanLen - 2);
        const inputLine = `  ${theme.border(glyphs.vertical)}  ${promptSymbol} ${displayContent}${" ".repeat(contentPadding)} ${theme.border(glyphs.vertical)}`;
        // Footer border with Context Meter & Model
        const pct = Math.min(100, Math.round((tokens.used / Math.max(1, tokens.total)) * 100));
        const barLen = 8;
        const filled = Math.round((pct / 100) * barLen);
        const bar = `${theme.green("█".repeat(filled))}${theme.textDim("░".repeat(barLen - filled))}`;
        const tokenDisplay = `${bar} ${theme.textMuted(`${pct}%`)}`;
        const wsName = path.basename(this.workspaceRoot) || "workspace";
        const footerText = ` ${theme.textDim(wsName)} • ${theme.brandBright(model)} • ${tokenDisplay} `;
        const botDashes = Math.max(2, width - visibleLength(footerText) - 3);
        const bottomBorder = `  ${theme.border(glyphs.bottomLeft + glyphs.horizontal)}${footerText}${theme.border(glyphs.horizontal.repeat(botDashes) + glyphs.bottomRight)}`;
        outputLines.push(topBorder, inputLine, bottomBorder);
        // Render all lines smoothly
        process.stdout.write("\x1b[?25l"); // hide cursor during write
        this.clearPromptArea();
        process.stdout.write(outputLines.join("\n") + "\n");
        this.lastRenderedLines = outputLines.length;
    }
    fallbackReadlinePrompt() {
        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
        });
        return new Promise((resolve) => {
            rl.question(`  ${glyphs.pointer} `, (ans) => {
                rl.close();
                resolve(ans.trim());
            });
        });
    }
}
