import { McpServerConfig, ToolDefinition } from "../types.js";
export declare class McpManager {
    private connections;
    private discoveredTools;
    connectAll(servers: Record<string, McpServerConfig>): Promise<ToolDefinition[]>;
    getTools(): ToolDefinition[];
    getConnectedServerNames(): string[];
    closeAll(): void;
}
