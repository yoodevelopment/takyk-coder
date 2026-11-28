import { ansi, glyphs, theme } from "./theme.js";
// Fast lightweight keyword syntax highlighter for terminal
const JS_KEYWORDS = new Set([
    "async", "await", "break", "case", "catch", "class", "const", "continue",
    "debugger", "default", "delete", "do", "else", "enum", "export", "extends",
    "false", "finally", "for", "from", "function", "if", "implements", "import",
    "in", "instanceof", "interface", "let", "new", "null", "package", "private",
    "protected", "public", "return", "static", "super", "switch", "this", "throw",
    "true", "try", "type", "typeof", "undefined", "var", "void", "while", "with", "yield"
]);
const PY_KEYWORDS = new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
    "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
    "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
    "raise", "return", "True", "try", "while", "with", "yield"
]);
const BASH_KEYWORDS = new Set([
    "if", "then", "else", "elif", "fi", "case", "esac", "for", "while", "until",
    "do", "done", "in", "function", "select", "time", "npm", "git", "node", "cd",
    "ls", "mkdir", "rm", "echo", "cat", "grep", "curl"
]);
export function highlightCode(code, lang = "") {
    const normLang = lang.toLowerCase().trim();
    const lines = code.split(/\r?\n/);
    return lines
        .map((line) => {
        // Diff highlight
        if (normLang === "diff") {
            if (line.startsWith("+") && !line.startsWith("+++"))
                return theme.green(line);
            if (line.startsWith("-") && !line.startsWith("---"))
                return theme.red(line);
            if (line.startsWith("@@"))
                return theme.cyan(line);
            return theme.textMuted(line);
        }
        // Single line comments
        if (normLang === "python" || normLang === "py" || normLang === "sh" || normLang === "bash") {
            const hashIdx = line.indexOf("#");
            if (hashIdx !== -1) {
                const before = line.slice(0, hashIdx);
                const comment = line.slice(hashIdx);
                return highlightTokens(before, normLang) + theme.textDim(ansi.italic(comment));
            }
        }
        else {
            const slashIdx = line.indexOf("//");
            if (slashIdx !== -1) {
                const before = line.slice(0, slashIdx);
                const comment = line.slice(slashIdx);
                return highlightTokens(before, normLang) + theme.textDim(ansi.italic(comment));
            }
        }
        return highlightTokens(line, normLang);
    })
        .join("\n");
}
function highlightTokens(line, lang) {
    // Simple token regex for strings, words, and numbers
    const regex = /(".*?"|'.*?'|`.*?`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b|[^\sA-Za-z0-9_$"'\`]+|\s+)/g;
    let match;
    let result = "";
    while ((match = regex.exec(line)) !== null) {
        const token = match[0];
        // String literals
        if ((token.startsWith('"') && token.endsWith('"')) ||
            (token.startsWith("'") && token.endsWith("'")) ||
            (token.startsWith("`") && token.endsWith("`"))) {
            result += theme.greenBright(token);
            continue;
        }
        // Numeric literals
        if (/^\d+(?:\.\d+)?$/.test(token)) {
            result += theme.amber(token);
            continue;
        }
        // Language keywords
        const isJsKw = (lang === "ts" || lang === "js" || lang === "typescript" || lang === "javascript" || lang === "json") && JS_KEYWORDS.has(token);
        const isPyKw = (lang === "py" || lang === "python") && PY_KEYWORDS.has(token);
        const isBashKw = (lang === "bash" || lang === "sh" || lang === "shell" || lang === "zsh") && BASH_KEYWORDS.has(token);
        if (isJsKw || isPyKw || isBashKw) {
            result += theme.brandBright(ansi.bold(token));
            continue;
        }
        // Default token
        result += token;
    }
    return result || line;
}
export function renderCodeBlockCard(code, lang = "", maxWidth = 90) {
    const language = lang || "text";
    const highlighted = highlightCode(code, language);
    const codeLines = highlighted.split(/\r?\n/);
    const totalLines = codeLines.length;
    const numWidth = Math.max(2, String(totalLines).length);
    const header = `  ${theme.border(glyphs.topLeft + glyphs.horizontal + " ")}${theme.brandBright(language)}${theme.border(" " + glyphs.horizontal.repeat(Math.max(4, maxWidth - language.length - 8)) + glyphs.topRight)}`;
    const footer = `  ${theme.border(glyphs.bottomLeft + glyphs.horizontal.repeat(Math.max(6, maxWidth - 4)) + glyphs.bottomRight)}`;
    const formattedLines = codeLines.map((line, idx) => {
        const lineNum = String(idx + 1).padStart(numWidth, " ");
        return `  ${theme.border(glyphs.vertical)} ${theme.textDim(lineNum)} ${theme.border(glyphs.vertical)} ${line}`;
    });
    return [header, ...formattedLines, footer].join("\n");
}
export function renderInlineMarkdown(text) {
    // Bold: **text**
    let out = text.replace(/\*\*(.+?)\*\*/g, (_, m) => ansi.bold(m));
    // Italic: *text*
    out = out.replace(/(?<!\*)\*([^*]+?)\*(?!\*)/g, (_, m) => ansi.italic(m));
    // Inline code: `code`
    out = out.replace(/`([^`]+)`/g, (_, m) => theme.cyan(` ${m} `));
    return out;
}
export function renderMarkdownBlock(markdown) {
    const lines = markdown.split(/\r?\n/);
    const result = [];
    let inCodeFence = false;
    let codeFenceLang = "";
    let codeBuffer = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // Code fence toggle
        const fenceMatch = /^```(\w*)/.exec(line.trim());
        if (fenceMatch) {
            if (!inCodeFence) {
                inCodeFence = true;
                codeFenceLang = fenceMatch[1] || "";
                codeBuffer = [];
            }
            else {
                inCodeFence = false;
                result.push(renderCodeBlockCard(codeBuffer.join("\n"), codeFenceLang));
                codeBuffer = [];
            }
            continue;
        }
        if (inCodeFence) {
            codeBuffer.push(line);
            continue;
        }
        // Headings
        if (line.startsWith("# ")) {
            result.push(`\n  ${theme.brandBright(ansi.bold(glyphs.sparkle + " " + line.slice(2).toUpperCase()))}\n`);
            continue;
        }
        if (line.startsWith("## ")) {
            result.push(`\n  ${theme.cyanBright(ansi.bold(glyphs.arrowRight + " " + line.slice(3)))}\n`);
            continue;
        }
        if (line.startsWith("### ")) {
            result.push(`\n  ${theme.amberBright(ansi.bold(glyphs.bullet + " " + line.slice(4)))}\n`);
            continue;
        }
        // Unordered lists
        if (/^\s*[-*]\s+/.test(line)) {
            const indent = line.match(/^\s*/)?.[0] || "";
            const content = line.replace(/^\s*[-*]\s+/, "");
            result.push(`  ${indent}${theme.cyan(glyphs.bullet)} ${renderInlineMarkdown(content)}`);
            continue;
        }
        // Ordered lists
        if (/^\s*\d+\.\s+/.test(line)) {
            const match = line.match(/^(\s*)(\d+\.)\s+(.*)$/);
            if (match) {
                result.push(`  ${match[1]}${theme.brandBright(match[2])} ${renderInlineMarkdown(match[3])}`);
                continue;
            }
        }
        // Blockquote
        if (line.startsWith("> ")) {
            result.push(`  ${theme.border(glyphs.vertical)} ${theme.textDim(ansi.italic(renderInlineMarkdown(line.slice(2))))}`);
            continue;
        }
        // Normal paragraph
        result.push(`  ${renderInlineMarkdown(line)}`);
    }
    if (inCodeFence && codeBuffer.length > 0) {
        result.push(renderCodeBlockCard(codeBuffer.join("\n"), codeFenceLang));
    }
    return result.join("\n");
}
