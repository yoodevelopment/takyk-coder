import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { McpServerConfig, ToolDefinition, ToolParameterSchema } from "../types.js";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

class StdioMcpConnection {
  public readonly serverName: string;
  private config: McpServerConfig;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (val: any) => void; reject: (err: Error) => void }>();
  private buffer = "";

  constructor(serverName: string, config: McpServerConfig) {
    this.serverName = serverName;
    this.config = config;
  }

  public async connect(): Promise<void> {
    if (this.proc) return;

    this.proc = spawn(this.config.command, this.config.args || [], {
      cwd: this.config.cwd || process.cwd(),
      env: { ...process.env, ...(this.config.env || {}) },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    this.proc.stdout.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      let newlineIdx: number;
      while ((newlineIdx = this.buffer.indexOf("\n")) !== -1) {
        const line = this.buffer.slice(0, newlineIdx).trim();
        this.buffer = this.buffer.slice(newlineIdx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (typeof msg.id === "number" && this.pending.has(msg.id)) {
            const handler = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            if (msg.error) {
              handler.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            } else {
              handler.resolve(msg.result);
            }
          }
        } catch {
          // ignore non-JSON diagnostic lines
        }
      }
    });

    this.proc.on("close", () => {
      for (const [, handler] of this.pending) {
        handler.reject(new Error(`MCP server '${this.serverName}' closed`));
      }
      this.pending.clear();
      this.proc = null;
    });

    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "takyk-coder", version: "1.0.0" },
    });

    this.notify("notifications/initialized", {});
  }

  public notify(method: string, params?: Record<string, unknown>): void {
    if (!this.proc) return;
    const msg = JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) });
    this.proc.stdin.write(msg + "\n");
  }

  public request<T = any>(method: string, params?: Record<string, unknown>, timeoutMs = 15000): Promise<T> {
    if (!this.proc) {
      return Promise.reject(new Error(`MCP server '${this.serverName}' is not connected`));
    }
    const id = this.nextId++;
    const payload: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params ? { params } : {}),
    };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request '${method}' to '${this.serverName}' timed out`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.proc!.stdin.write(JSON.stringify(payload) + "\n");
    });
  }

  public close(): void {
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
  }
}

export class McpManager {
  private connections = new Map<string, StdioMcpConnection>();
  private discoveredTools: ToolDefinition[] = [];

  public async connectAll(servers: Record<string, McpServerConfig>): Promise<ToolDefinition[]> {
    this.discoveredTools = [];
    for (const [name, cfg] of Object.entries(servers)) {
      if (cfg.enabled === false) continue;
      try {
        const conn = new StdioMcpConnection(name, cfg);
        await conn.connect();
        this.connections.set(name, conn);
        const listRes = await conn.request<{ tools?: Array<any> }>("tools/list", {});
        const rawTools = listRes?.tools || [];

        for (const rt of rawTools) {
          const parameters: Record<string, ToolParameterSchema> = {};
          const props = rt.inputSchema?.properties || {};
          const reqList: string[] = Array.isArray(rt.inputSchema?.required) ? rt.inputSchema.required : [];
          for (const [pk, pv] of Object.entries<any>(props)) {
            parameters[pk] = {
              type: pv?.type || "string",
              description: pv?.description || "",
              required: reqList.includes(pk),
            };
          }

          const fullToolName = `mcp__${name}__${rt.name}`;
          this.discoveredTools.push({
            name: fullToolName,
            description: `[MCP:${name}] ${rt.description || rt.name}`,
            readOnly: false,
            parameters,
            execute: async (args) => {
              try {
                const callRes = await conn.request("tools/call", {
                  name: rt.name,
                  arguments: args,
                });
                const contentArr = Array.isArray(callRes?.content) ? callRes.content : [];
                const text = contentArr
                  .map((c: any) => (typeof c?.text === "string" ? c.text : JSON.stringify(c)))
                  .join("\n");
                return {
                  success: !callRes?.isError,
                  output: text || JSON.stringify(callRes),
                };
              } catch (err: any) {
                return {
                  success: false,
                  output: `MCP tool '${fullToolName}' error: ${err?.message || String(err)}`,
                };
              }
            },
          });
        }
      } catch {
        // Skip failed MCP server connection quietly so CLI startup isn't blocked
      }
    }
    return this.discoveredTools;
  }

  public getTools(): ToolDefinition[] {
    return this.discoveredTools;
  }

  public getConnectedServerNames(): string[] {
    return [...this.connections.keys()];
  }

  public closeAll(): void {
    for (const conn of this.connections.values()) {
      conn.close();
    }
    this.connections.clear();
  }
}
