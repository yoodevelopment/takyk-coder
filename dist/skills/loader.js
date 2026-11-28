import fs from "node:fs";
import path from "node:path";
const BUILTIN_SKILLS = [
    {
        name: "coding",
        description: "Clean architecture, minimal diffs, type safety, and automated verification after edits.",
        source: "builtin",
        instructions: [
            "- Before editing any file, inspect its surrounding code and imports with `read_file` or `grep_search`.",
            "- Prefer small, surgical `edit_file` operations over rewriting whole files.",
            "- Verify changes by running typechecks, linters, or unit tests via `run_command` when available.",
        ].join("\n"),
    },
    {
        name: "research",
        description: "Deep codebase exploration, dependency analysis, and structured synthesis.",
        source: "builtin",
        instructions: [
            "- Start with `list_dir` or `glob_files` to map the repository layout.",
            "- Use `grep_search` to trace symbols, endpoints, and call sites before drawing conclusions.",
            "- For large investigations, delegate isolated lookups to `delegate_subagent` with `read_only: true`.",
        ].join("\n"),
    },
    {
        name: "debug",
        description: "Root-cause debugging from stack traces, logs, and reproducible tests.",
        source: "builtin",
        instructions: [
            "- Reproduce the bug or inspect the exact error trace first.",
            "- Identify the root cause rather than papering over symptoms.",
            "- After applying a fix, run the failing command or test to confirm resolution.",
        ].join("\n"),
    },
    {
        name: "refactor",
        description: "Safe structural refactoring while preserving public contracts and behavior.",
        source: "builtin",
        instructions: [
            "- Map all callers of a function/module with `grep_search` before renaming or changing signatures.",
            "- Keep each step compiling and verifiable; use `/undo` if a step breaks invariants.",
        ].join("\n"),
    },
];
export class SkillsLoader {
    workspaceRoot;
    globalDir;
    constructor(workspaceRoot, globalDir) {
        this.workspaceRoot = workspaceRoot;
        this.globalDir = globalDir;
    }
    /**
     * Loads workspace instructions from AGENTS.md, CLAUDE.md, or .takyk/instructions.md
     */
    loadWorkspaceInstructions() {
        const candidates = [
            path.join(this.workspaceRoot, "AGENTS.md"),
            path.join(this.workspaceRoot, "CLAUDE.md"),
            path.join(this.workspaceRoot, ".takyk", "instructions.md"),
        ];
        const parts = [];
        for (const file of candidates) {
            if (fs.existsSync(file)) {
                try {
                    const text = fs.readFileSync(file, "utf8").trim();
                    if (text) {
                        parts.push(`### From ${path.relative(this.workspaceRoot, file)}\n${text}`);
                    }
                }
                catch {
                    // ignore
                }
            }
        }
        return parts.join("\n\n");
    }
    scanSkillDir(dir, source) {
        const found = [];
        if (!fs.existsSync(dir))
            return found;
        try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.isDirectory()) {
                    const skillMd = path.join(dir, entry.name, "SKILL.md");
                    if (fs.existsSync(skillMd)) {
                        const raw = fs.readFileSync(skillMd, "utf8");
                        found.push(this.parseSkillMarkdown(entry.name, raw, source));
                    }
                }
                else if (entry.isFile() && entry.name.endsWith(".md")) {
                    const name = entry.name.replace(/\.md$/i, "");
                    const raw = fs.readFileSync(path.join(dir, entry.name), "utf8");
                    found.push(this.parseSkillMarkdown(name, raw, source));
                }
            }
        }
        catch {
            // ignore
        }
        return found;
    }
    parseSkillMarkdown(fallbackName, raw, source) {
        let name = fallbackName;
        let description = `Custom ${source} skill (${fallbackName})`;
        let body = raw.trim();
        const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(raw);
        if (fmMatch) {
            const fm = fmMatch[1];
            body = fmMatch[2].trim();
            const nameMatch = /^name:\s*(.+)$/m.exec(fm);
            const descMatch = /^description:\s*(.+)$/m.exec(fm);
            if (nameMatch)
                name = nameMatch[1].trim().replace(/^["']|["']$/g, "");
            if (descMatch)
                description = descMatch[1].trim().replace(/^["']|["']$/g, "");
        }
        return {
            name,
            description,
            instructions: body,
            source,
        };
    }
    listAllSkills() {
        const map = new Map();
        for (const s of BUILTIN_SKILLS)
            map.set(s.name, s);
        for (const s of this.scanSkillDir(path.join(this.globalDir, "skills"), "global"))
            map.set(s.name, s);
        for (const s of this.scanSkillDir(path.join(this.workspaceRoot, ".takyk", "skills"), "workspace")) {
            map.set(s.name, s);
        }
        return [...map.values()];
    }
    buildActiveSkillsPrompt(activeNames) {
        const all = this.listAllSkills();
        const active = all.filter((s) => activeNames.includes(s.name));
        if (active.length === 0)
            return "";
        return active.map((s) => `### Skill: ${s.name} (${s.description})\n${s.instructions}`).join("\n\n");
    }
}
