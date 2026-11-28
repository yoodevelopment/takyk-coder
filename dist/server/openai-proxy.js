import http from "node:http";
/**
 * Exposes a local OpenAI-compatible HTTP API (`/v1/models` and `/v1/chat/completions`)
 * backed by `https://takykai.com.tm/api/v1/`, allowing external coding tools (Cursor, Cline, Continue, OpenAI SDK)
 * to use TakykAI seamlessly.
 */
export function startOpenAiProxyServer(engine, port = 4141) {
    return new Promise((resolve, reject) => {
        const server = http.createServer(async (req, res) => {
            res.setHeader("Access-Control-Allow-Origin", "*");
            res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
            res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            if (req.method === "OPTIONS") {
                res.writeHead(204);
                res.end();
                return;
            }
            const url = req.url || "/";
            if (req.method === "GET" && (url === "/v1/models" || url === "/models")) {
                let modelIds = ["Takyk", "Takyk-Lite"];
                try {
                    const remoteModels = await engine.client.fetchModels();
                    if (remoteModels.length > 0) {
                        modelIds = remoteModels.map((m) => m.id);
                    }
                }
                catch {
                    // fallback to default list
                }
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(JSON.stringify({
                    object: "list",
                    data: modelIds.map((id) => ({
                        id,
                        object: "model",
                        created: Math.floor(Date.now() / 1000),
                        owned_by: "takykai",
                    })),
                }));
                return;
            }
            if (req.method === "POST" && (url === "/v1/chat/completions" || url === "/chat/completions")) {
                let rawBody = "";
                for await (const chunk of req) {
                    rawBody += chunk.toString();
                }
                let payload;
                try {
                    payload = JSON.parse(rawBody);
                }
                catch {
                    res.writeHead(400, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({ error: { message: "Invalid JSON body" } }));
                    return;
                }
                const messages = Array.isArray(payload.messages)
                    ? payload.messages
                    : [];
                const model = payload.model || engine.store.get().selectedModel || "Takyk";
                const stream = Boolean(payload.stream);
                const runAgentTools = Boolean(payload.takyk_agent_tools);
                // Build prompt from OpenAI messages array
                const formattedPrompt = messages
                    .map((m) => {
                    const text = typeof m.content === "string"
                        ? m.content
                        : Array.isArray(m.content)
                            ? m.content.map((p) => p.text || "").join("\n")
                            : JSON.stringify(m.content);
                    return `[${m.role.toUpperCase()}]\n${text}`;
                })
                    .join("\n\n");
                const completionId = `chatcmpl-${Date.now()}`;
                const created = Math.floor(Date.now() / 1000);
                try {
                    if (runAgentTools) {
                        const turnRes = await engine.runTurn(formattedPrompt);
                        res.writeHead(200, { "Content-Type": "application/json" });
                        res.end(JSON.stringify({
                            id: completionId,
                            object: "chat.completion",
                            created,
                            model,
                            choices: [
                                {
                                    index: 0,
                                    message: { role: "assistant", content: turnRes.finalResponse },
                                    finish_reason: "stop",
                                },
                            ],
                        }));
                        return;
                    }
                    const chat = await engine.client.createChat("OpenAI Proxy Session", engine.store.get().harnessProjectId);
                    if (stream) {
                        res.writeHead(200, {
                            "Content-Type": "text/event-stream",
                            "Cache-Control": "no-cache",
                            Connection: "keep-alive",
                        });
                        await engine.client.streamChatMessage({
                            chatId: chat.id,
                            content: formattedPrompt,
                            model,
                            onTextChunk: (delta) => {
                                const chunkObj = {
                                    id: completionId,
                                    object: "chat.completion.chunk",
                                    created,
                                    model,
                                    choices: [
                                        {
                                            index: 0,
                                            delta: { content: delta },
                                            finish_reason: null,
                                        },
                                    ],
                                };
                                res.write(`data: ${JSON.stringify(chunkObj)}\n\n`);
                            },
                        });
                        const stopChunk = {
                            id: completionId,
                            object: "chat.completion.chunk",
                            created,
                            model,
                            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                        };
                        res.write(`data: ${JSON.stringify(stopChunk)}\n\n`);
                        res.write("data: [DONE]\n\n");
                        res.end();
                    }
                    else {
                        const { fullText } = await engine.client.streamChatMessage({
                            chatId: chat.id,
                            content: formattedPrompt,
                            model,
                            onTextChunk: () => { },
                        });
                        res.writeHead(200, { "Content-Type": "application/json" });
                        res.end(JSON.stringify({
                            id: completionId,
                            object: "chat.completion",
                            created,
                            model,
                            choices: [
                                {
                                    index: 0,
                                    message: { role: "assistant", content: fullText },
                                    finish_reason: "stop",
                                },
                            ],
                        }));
                    }
                }
                catch (err) {
                    res.writeHead(err?.status || 500, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({
                        error: {
                            message: err?.message || "TakykAI proxy error",
                            type: "takyk_api_error",
                        },
                    }));
                }
                return;
            }
            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: { message: "Not found" } }));
        });
        server.on("error", reject);
        server.listen(port, "127.0.0.1", () => resolve(server));
    });
}
