export interface SkillEntry {
    name: string;
    description: string;
    instructions: string;
    source: "builtin" | "global" | "workspace";
}
export declare class SkillsLoader {
    private workspaceRoot;
    private globalDir;
    constructor(workspaceRoot: string, globalDir: string);
    /**
     * Loads workspace instructions from AGENTS.md, CLAUDE.md, or .takyk/instructions.md
     */
    loadWorkspaceInstructions(): string;
    private scanSkillDir;
    private parseSkillMarkdown;
    listAllSkills(): SkillEntry[];
    buildActiveSkillsPrompt(activeNames: string[]): string;
}
