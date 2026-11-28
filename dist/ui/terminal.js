import { highlightCode, renderInlineMarkdown, renderMarkdownBlock } from "./markdown.js";
import { Spinner } from "./spinner.js";
import { ansi, getTerminalWidth, glyphs, theme, truncate, visibleLength } from "./theme.js";
export { ansi, glyphs, highlightCode, renderMarkdownBlock, Spinner, theme };
export function printBanner(opts) {
    const width = Math.min(84, getTerminalWidth());
    const innerWidth = width - 4;
    const pad = (s) => {
        const vLen = visibleLength(s);
        return s + " ".repeat(Math.max(0, innerWidth - vLen));
    };
    const titleLine = `${theme.brandBright(glyphs.sparkle + " TAKYK CODER")} ${theme.textDim("v1.0.0")} ${theme.textMuted("— Autonomous Agent (OpenCode TUI)")}`;
    const modelLine = `${theme.textDim("API:")} ${theme.cyan("https://takykai.com.tm/api/v1/")} ${theme.textDim("•")} ${theme.textDim("Model:")} ${theme.brandBright(opts?.model || "TakykAI")}`;
    const dirLine = `${theme.textDim("Workspace:")} ${theme.amber(truncate(opts?.workspace || process.cwd(), 50))}`;
    const shortcuts = `${theme.brandBright("Tab:")} ${theme.textDim("режим")} ${theme.textDim("•")} ${theme.brandBright("@:")} ${theme.textDim("файл")} ${theme.textDim("•")} ${theme.brandBright("/:")} ${theme.textDim("меню")} ${theme.textDim("•")} ${theme.brandBright("!:")} ${theme.textDim("shell")} ${theme.textDim("•")} ${theme.brandBright("^X:")} ${theme.textDim("leader")}`;
    const lines = [
        "",
        `  ${theme.border(glyphs.topLeft + glyphs.horizontal.repeat(innerWidth + 2) + glyphs.topRight)}`,
        `  ${theme.border(glyphs.vertical)} ${pad(titleLine)} ${theme.border(glyphs.vertical)}`,
        `  ${theme.border(glyphs.vertical)} ${pad(modelLine)} ${theme.border(glyphs.vertical)}`,
        `  ${theme.border(glyphs.vertical)} ${pad(dirLine)} ${theme.border(glyphs.vertical)}`,
        `  ${theme.border(glyphs.vertical)} ${pad(shortcuts)} ${theme.border(glyphs.vertical)}`,
        `  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(innerWidth + 2) + glyphs.bottomRight)}`,
        "",
    ];
    console.log(lines.join("\n"));
}
export function formatModeBadge(mode) {
    if (mode === "auto")
        return theme.badgeYolo(" YOLO ");
    if (mode === "plan")
        return theme.badgePlan(" PLAN ");
    return theme.badgeDefault(" BUILD ");
}
export function printStatusBar(opts) {
    const authBadge = opts.loggedIn
        ? `${theme.green(glyphs.dot)} ${theme.textMuted(opts.phone || "авторизован")}`
        : `${theme.red(glyphs.circle)} ${theme.red("не в сети")}${opts.phone ? ` ${theme.textDim(`(${opts.phone})`)}` : ""}`;
    const chatBadge = opts.chatId
        ? `${theme.cyan("#" + opts.chatId.slice(0, 8))}`
        : `${theme.textDim("новый чат")}`;
    const used = opts.usedTokens || 0;
    const total = opts.totalTokens || 32768;
    const pct = Math.min(100, Math.round((used / total) * 100));
    const tokenBadge = `${theme.textDim("контекст:")} ${theme.textMuted(`${used} tok (${pct}%)`)}`;
    const wsDisplay = truncate(opts.workspace, 24);
    console.log(`  ${formatModeBadge(opts.mode)}  ${theme.brandBright(opts.model)}  ${theme.border(glyphs.vertical)}  ${authBadge}  ${theme.border(glyphs.vertical)}  ${tokenBadge}  ${theme.border(glyphs.vertical)}  ${chatBadge}  ${theme.border(glyphs.vertical)}  ${theme.textDim(wsDisplay)}\n`);
}
export function printTodos(todos) {
    if (todos.length === 0)
        return;
    const width = Math.min(84, getTerminalWidth());
    const doneCount = todos.filter((t) => t.status === "done").length;
    const totalCount = todos.length;
    const pct = Math.round((doneCount / totalCount) * 100);
    const barLen = 10;
    const filledLen = Math.round((pct / 100) * barLen);
    const progressBar = `${theme.green("█".repeat(filledLen))}${theme.textDim("░".repeat(barLen - filledLen))}`;
    const headerTitle = `План задач ${progressBar} ${theme.textMuted(`${doneCount}/${totalCount} (${pct}%)`)}`;
    const titleFormatted = ` ${headerTitle} `;
    const topDashCount = Math.max(2, width - visibleLength(headerTitle) - 4);
    console.log(`\n  ${theme.cyan(glyphs.topLeft + glyphs.horizontal + glyphs.horizontal)}${titleFormatted}${theme.cyan(glyphs.horizontal.repeat(topDashCount) + glyphs.topRight)}`);
    for (const t of todos) {
        let icon = theme.textDim(glyphs.circle);
        let label = theme.textMuted(t.title);
        if (t.status === "done") {
            icon = theme.greenBright(glyphs.check);
            label = theme.textDim(ansi.italic(t.title));
        }
        else if (t.status === "in_progress") {
            icon = theme.amberBright(glyphs.halfCircle);
            label = theme.amberBright(ansi.bold(t.title));
        }
        else if (t.status === "failed") {
            icon = theme.redBright(glyphs.crossMark);
            label = theme.red(t.title);
        }
        const idTag = theme.textDim(`[${t.id}]`);
        console.log(`  ${theme.cyan(glyphs.vertical)}  ${icon} ${idTag} ${label}`);
    }
    console.log(`  ${theme.cyan(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight)}\n`);
}
export function printToolCall(call) {
    const width = Math.min(84, getTerminalWidth());
    let targetDesc = "";
    if (call.arguments?.path) {
        targetDesc = ` (${call.arguments.path})`;
    }
    else if (call.arguments?.command) {
        targetDesc = ` ($ ${truncate(String(call.arguments.command), 35)})`;
    }
    const title = `${glyphs.dot} Tool: ${call.name}${targetDesc}`;
    const header = `  ${theme.border(glyphs.topLeft + glyphs.horizontal + " ")}${theme.amberBright(title)}${theme.border(" " + glyphs.horizontal.repeat(Math.max(4, width - visibleLength(title) - 6)) + glyphs.topRight)}`;
    const footer = `  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(Math.max(6, width - 2)) + glyphs.bottomRight)}`;
    const argsEntries = Object.entries(call.arguments || {});
    const lines = [];
    if (argsEntries.length === 0) {
        lines.push(`  ${theme.border(glyphs.vertical)}  ${theme.textDim("(без аргументов)")}`);
    }
    else {
        for (const [k, v] of argsEntries) {
            if (k === "path" || k === "command")
                continue; // already in title
            let valStr = typeof v === "string" ? v : JSON.stringify(v);
            valStr = valStr.replace(/\s+/g, " ");
            valStr = truncate(valStr, width - k.length - 14);
            lines.push(`  ${theme.border(glyphs.vertical)}  ${theme.cyan(k)}: ${theme.text(valStr)}`);
        }
    }
    if (lines.length > 0) {
        console.log(["\n" + header, ...lines, footer].join("\n"));
    }
    else {
        console.log(`\n  ${theme.amberBright(glyphs.dot)} ${theme.amberBright(call.name)}${theme.textDim(targetDesc)}`);
    }
}
export function printToolResult(call, result) {
    const badge = result.success
        ? `${theme.greenBright(glyphs.check)} ${theme.text(call.name)}`
        : `${theme.redBright(glyphs.crossMark)} ${theme.red(call.name)} (${theme.red("ошибка")})`;
    const firstLine = (result.output || "").trim().split(/\r?\n/)[0] || "";
    const compactOutput = truncate(firstLine, 80);
    console.log(`  ${badge}${compactOutput ? ": " + theme.textDim(compactOutput) : ""}`);
    // Display OpenCode-style Diff Box with line styling
    if (result.diff && result.diff !== "(no changes)") {
        const diffLines = result.diff.split(/\r?\n/).slice(0, 40);
        const width = Math.min(84, getTerminalWidth());
        const filePath = call.arguments?.path ? ` ${call.arguments.path}` : "";
        console.log(`  ${theme.border(glyphs.topLeft + glyphs.horizontal + " ")}${theme.cyanBright("diff" + filePath)}${theme.border(" " + glyphs.horizontal.repeat(Math.max(4, width - visibleLength("diff" + filePath) - 6)) + glyphs.topRight)}`);
        let lineNum = 1;
        for (const dl of diffLines) {
            if (dl.startsWith("@@")) {
                console.log(`  ${theme.border(glyphs.vertical)} ${theme.cyan(dl)}`);
                continue;
            }
            const numStr = String(lineNum++).padStart(3, " ");
            if (dl.startsWith("+") && !dl.startsWith("+++")) {
                console.log(`  ${theme.border(glyphs.vertical)} ${theme.textDim(numStr)} ${theme.greenBright("+ " + dl.slice(1))}`);
            }
            else if (dl.startsWith("-") && !dl.startsWith("---")) {
                console.log(`  ${theme.border(glyphs.vertical)} ${theme.textDim(numStr)} ${theme.redBright("- " + dl.slice(1))}`);
            }
            else {
                console.log(`  ${theme.border(glyphs.vertical)} ${theme.textDim(numStr)}   ${theme.textDim(dl)}`);
            }
        }
        if (result.diff.split(/\r?\n/).length > 40) {
            console.log(`  ${theme.border(glyphs.vertical)} ${theme.textDim("... ещё строки скрыты ...")}`);
        }
        console.log(`  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(width - 2) + glyphs.bottomRight)}`);
    }
}
export class StreamDisplayFilter {
    buffer = "";
    insideToolCall = false;
    insideThought = false;
    printedAny = false;
    write(chunk) {
        this.buffer += chunk;
        while (this.buffer.length > 0) {
            // 1. Check for thinking / thought tags
            if (this.insideThought) {
                const closeThought = this.buffer.indexOf("</thought>") !== -1
                    ? this.buffer.indexOf("</thought>")
                    : this.buffer.indexOf("</thinking>");
                if (closeThought === -1) {
                    const text = this.buffer;
                    process.stdout.write(theme.textDim(ansi.italic(text)));
                    this.buffer = "";
                    this.printedAny = true;
                    break;
                }
                else {
                    const thoughtContent = this.buffer.slice(0, closeThought);
                    process.stdout.write(theme.textDim(ansi.italic(thoughtContent)) + "\n");
                    const tagLen = this.buffer.indexOf("</thought>") !== -1 ? "</thought>".length : "</thinking>".length;
                    this.buffer = this.buffer.slice(closeThought + tagLen);
                    this.insideThought = false;
                    this.printedAny = true;
                }
                continue;
            }
            // Check open thought tag
            const openThoughtIdx = this.buffer.search(/<(thought|thinking)>/i);
            if (openThoughtIdx !== -1) {
                if (openThoughtIdx > 0) {
                    this.writeSafeText(this.buffer.slice(0, openThoughtIdx));
                }
                const tagMatch = this.buffer.slice(openThoughtIdx).match(/^<(thought|thinking)>/i);
                const tagLen = tagMatch ? tagMatch[0].length : 9;
                this.buffer = this.buffer.slice(openThoughtIdx + tagLen);
                this.insideThought = true;
                process.stdout.write(`\n  ${theme.textDim(glyphs.arrowRight + " 💭 Мысли: ")}`);
                continue;
            }
            // 2. Check for tool_call tags (hide raw JSON tool calls from user stream)
            if (!this.insideToolCall) {
                const openIdx = this.buffer.indexOf("<tool_call");
                if (openIdx === -1) {
                    const partialMatch = /<[tT]?[oO]?[oO]?[lL]?_?[cC]?[aA]?[lL]?[lL]?$/.exec(this.buffer);
                    const safeLen = partialMatch ? partialMatch.index : this.buffer.length;
                    if (safeLen > 0) {
                        const out = this.buffer.slice(0, safeLen);
                        this.writeSafeText(out);
                        this.printedAny = true;
                        this.buffer = this.buffer.slice(safeLen);
                    }
                    break;
                }
                else {
                    if (openIdx > 0) {
                        this.writeSafeText(this.buffer.slice(0, openIdx));
                        this.printedAny = true;
                    }
                    this.buffer = this.buffer.slice(openIdx);
                    this.insideToolCall = true;
                }
            }
            else {
                const closeIdx = this.buffer.indexOf("</tool_call>");
                if (closeIdx === -1) {
                    break;
                }
                else {
                    this.buffer = this.buffer.slice(closeIdx + "</tool_call>".length);
                    this.insideToolCall = false;
                }
            }
        }
    }
    writeSafeText(text) {
        const formatted = renderInlineMarkdown(text);
        process.stdout.write(formatted);
    }
    flush() {
        if (!this.insideToolCall && this.buffer.length > 0) {
            this.writeSafeText(this.buffer);
            this.printedAny = true;
        }
        this.buffer = "";
        if (this.printedAny) {
            process.stdout.write("\n");
            this.printedAny = false;
        }
    }
}
