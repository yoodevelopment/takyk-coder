import { ConfigStore } from "../config/store.js";
import { TakykClient } from "../api/takyk-client.js";
import { ToolDefinition } from "../types.js";
export declare function generateSimpleUnifiedDiff(filePath: string, oldContent: string, newContent: string): string;
export declare function createBuiltinTools(store: ConfigStore, client: TakykClient): ToolDefinition[];
