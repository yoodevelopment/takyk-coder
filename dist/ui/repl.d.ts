import { AgentEngine } from "../agent/engine.js";
import { TuiCommandItem } from "./opencode-tui.js";
export declare const SLASH_COMMANDS: TuiCommandItem[];
export declare function runInteractiveLogin(engine: AgentEngine): Promise<boolean>;
export declare function startInteractiveRepl(engine: AgentEngine): Promise<void>;
