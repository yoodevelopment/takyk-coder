import http from "node:http";
import { AgentEngine } from "../agent/engine.js";
/**
 * Exposes a local OpenAI-compatible HTTP API (`/v1/models` and `/v1/chat/completions`)
 * backed by `https://takykai.com.tm/api/v1/`, allowing external coding tools (Cursor, Cline, Continue, OpenAI SDK)
 * to use TakykAI seamlessly.
 */
export declare function startOpenAiProxyServer(engine: AgentEngine, port?: number): Promise<http.Server>;
