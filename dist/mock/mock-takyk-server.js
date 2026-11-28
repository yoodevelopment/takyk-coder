import http from "node:http";
/**
 * High-fidelity local emulator of `https://takykai.com.tm/api/v1/`
 * matching the exact production routes, headers, and SSE event formats extracted from the Next.js frontend.
 */
export function startMockTakykServer(port = 0) {
    const sentCodes = new Map();
    const projects = new Map();
    const chats = new Map();
    const chatMessages = new Map();
    const memories = [];
    return new Promise((resolve, reject) => {
        const server = http.createServer(async (req, res) => {
            const urlObj = new URL(req.url || "/", "http://127.0.0.1");
            const pathname = urlObj.pathname;
            const method = req.method || "GET";
            let rawBody = "";
            for await (const chunk of req) {
                rawBody += chunk.toString();
            }
            let body = {};
            if (rawBody) {
                try {
                    body = JSON.parse(rawBody);
                }
                catch {
                    body = {};
                }
            }
            const sendJson = (status, data) => {
                res.writeHead(status, { "Content-Type": "application/json" });
                res.end(JSON.stringify(data));
            };
            // 1. POST /api/v1/auth/send-code
            if (method === "POST" && pathname === "/api/v1/auth/send-code") {
                if (!body.phone || !String(body.phone).startsWith("+993")) {
                    return sendJson(422, { detail: { message: "Invalid phone number format" } });
                }
                sentCodes.set(body.phone, "123456");
                return sendJson(200, { status: "ok", message: "SMS code sent", mock_code: "123456" });
            }
            // 2. POST /api/v1/resend-code
            if (method === "POST" && pathname === "/api/v1/resend-code") {
                sentCodes.set(body.phone, "123456");
                return sendJson(200, { status: "ok", message: "Code resent" });
            }
            // 3. POST /api/v1/auth/verify-code
            if (method === "POST" && pathname === "/api/v1/auth/verify-code") {
                const expected = sentCodes.get(body.phone) || "123456";
                if (String(body.code) !== expected) {
                    return sendJson(400, { detail: { message: "Invalid verification code" } });
                }
                return sendJson(200, {
                    access_token: "mock_access_token_takyk_v1",
                    refresh_token: "mock_refresh_token_takyk_v1",
                    expires_in: 7200,
                    refresh_expires_in: 5184000,
                });
            }
            // 4. POST /api/v1/auth/refresh
            if (method === "POST" && pathname === "/api/v1/auth/refresh") {
                if (!body.refresh_token) {
                    return sendJson(401, { detail: { message: "Missing refresh_token" } });
                }
                return sendJson(200, {
                    access_token: "mock_access_token_refreshed_v1",
                    refresh_token: "mock_refresh_token_takyk_v1",
                    expires_in: 7200,
                    refresh_expires_in: 5184000,
                });
            }
            // Check Authorization header for protected endpoints
            const authHeader = req.headers["authorization"] || "";
            if (pathname !== "/api/v1/config" && !authHeader.startsWith("Bearer mock_access_token")) {
                return sendJson(401, { detail: { message: "Unauthorized" } });
            }
            // 5. GET /api/v1/auth/me
            if (method === "GET" && pathname === "/api/v1/auth/me") {
                return sendJson(200, {
                    id: "usr_takyk_test",
                    phone: "+99300000000",
                    username: "takyk_coder",
                    avatar_gradient: "from-blue-500 to-purple-600",
                });
            }
            // 6. GET /api/v1/ai/models
            if (method === "GET" && pathname === "/api/v1/ai/models") {
                return sendJson(200, {
                    models: [
                        {
                            id: "Takyk",
                            name: "TAKYK Pro",
                            description: "Güýçli emeli aň modeli — programmirleme we çylşyrymly meseleler üçin",
                            is_available: true,
                        },
                        {
                            id: "Takyk-Lite",
                            name: "TAKYK Çalsyn",
                            description: "Çalt işleýän emeli aň modeli — gündelik soraglara tiz jogaplar",
                            is_available: true,
                        },
                    ],
                });
            }
            // 7. GET /api/v1/ai/usage
            if (method === "GET" && pathname === "/api/v1/ai/usage") {
                return sendJson(200, {
                    has_active_subscription: true,
                    messages_used: 12,
                    messages_limit: 500,
                });
            }
            // 8. Projects: GET/POST /api/v1/projects
            if (method === "GET" && pathname === "/api/v1/projects") {
                return sendJson(200, { items: [...projects.values()] });
            }
            if (method === "POST" && pathname === "/api/v1/projects") {
                const id = `proj_${projects.size + 1}`;
                const proj = {
                    id,
                    title: body.title || "Untitled Project",
                    instructions: body.instructions || "",
                    role: "owner",
                };
                projects.set(id, proj);
                return sendJson(200, proj);
            }
            const projMatch = /^\/api\/v1\/projects\/([^/]+)$/.exec(pathname);
            if (projMatch && method === "GET") {
                const proj = projects.get(projMatch[1]);
                return proj ? sendJson(200, proj) : sendJson(404, { detail: "Not found" });
            }
            // 9. Memories
            if (pathname.endsWith("/memories")) {
                if (method === "GET")
                    return sendJson(200, { items: memories });
                if (method === "POST") {
                    const item = { id: `rmem_${memories.length + 1}`, content: body.content };
                    memories.push(item);
                    return sendJson(200, item);
                }
            }
            // 10. Chats: GET/POST /api/v1/chats
            if (method === "GET" && pathname === "/api/v1/chats") {
                return sendJson(200, { items: [...chats.values()], pages: 1 });
            }
            if (method === "POST" && pathname === "/api/v1/chats") {
                const id = `chat_${chats.size + 1}`;
                const chat = {
                    id,
                    title: body.title || "New Chat",
                    project_id: body.project_id || null,
                    created_at: new Date().toISOString(),
                };
                chats.set(id, chat);
                chatMessages.set(id, []);
                return sendJson(200, chat);
            }
            // 11. POST /api/v1/chats/:chatId/messages/send (SSE streaming!)
            const sendMatch = /^\/api\/v1\/chats\/([^/]+)\/messages\/send$/.exec(pathname);
            if (sendMatch && method === "POST") {
                const chatId = sendMatch[1];
                const history = chatMessages.get(chatId) || [];
                const userMsg = {
                    id: `msg_u_${history.length + 1}`,
                    chat_id: chatId,
                    role: "user",
                    is_ai: false,
                    content: String(body.content || ""),
                    created_at: new Date().toISOString(),
                };
                history.push(userMsg);
                // Determine smart scripted agent reply based on prompt/tool results
                let assistantReply = "";
                const content = userMsg.content;
                if (content.includes("Acting as a specialized subagent") || content.includes("specialized subagent")) {
                    assistantReply = "Subagent audit complete: workspace structure and TypeScript configuration verified.";
                }
                else if (content.includes("[DEMO_CODING_TASK]")) {
                    assistantReply = [
                        "Составляю план и создаю тестовый файл `demo_hello.ts`.",
                        '<tool_call>{"name": "todo_write", "arguments": {"todos": [{"id": "1", "title": "Создать demo_hello.ts", "status": "in_progress"}, {"id": "2", "title": "Отредактировать и проверить файл", "status": "pending"}]}}</tool_call>',
                        '<tool_call>{"name": "write_file", "arguments": {"path": "demo_hello.ts", "content": "export const greeting = \\"Salam TakykAI!\\";\\n"}}</tool_call>',
                    ].join("\n");
                }
                else if (content.includes('<tool_result name="write_file"')) {
                    assistantReply = [
                        "Файл создан, теперь обновим строку через `edit_file` и проверим через `read_file`.",
                        '<tool_call>{"name": "edit_file", "arguments": {"path": "demo_hello.ts", "target": "Salam TakykAI!", "replacement": "Salam TakykAI Harness v1!"}}</tool_call>',
                        '<tool_call>{"name": "read_file", "arguments": {"path": "demo_hello.ts"}}</tool_call>',
                        '<tool_call>{"name": "todo_write", "arguments": {"todos": [{"id": "1", "title": "Создать demo_hello.ts", "status": "done"}, {"id": "2", "title": "Отредактировать и проверить файл", "status": "done"}]}}</tool_call>',
                    ].join("\n");
                }
                else if (content.includes('<tool_result name="read_file"')) {
                    assistantReply =
                        "Готово! Файл `demo_hello.ts` успешно создан, отредактирован через `edit_file` и проверен через `read_file`.";
                }
                else {
                    assistantReply = `Привет от TakykAI (${body.model || "Takyk"})! Ваш запрос успешно обработан.`;
                }
                const aiMsg = {
                    id: `msg_a_${history.length + 1}`,
                    chat_id: chatId,
                    role: "assistant",
                    is_ai: true,
                    content: assistantReply,
                    created_at: new Date().toISOString(),
                };
                history.push(aiMsg);
                chatMessages.set(chatId, history);
                res.writeHead(200, {
                    "Content-Type": "text/event-stream",
                    "Cache-Control": "no-cache",
                    Connection: "keep-alive",
                });
                // Emit exact TakykAI SSE sequence: user_sync -> text chunks -> done
                res.write(`data: ${JSON.stringify({ message: "user_sync", user_message: userMsg })}\n\n`);
                const chunkSize = 35;
                for (let i = 0; i < assistantReply.length; i += chunkSize) {
                    const slice = assistantReply.slice(i, i + chunkSize);
                    res.write(`data: ${JSON.stringify({ text: slice })}\n\n`);
                }
                res.write(`data: ${JSON.stringify({ message: "done", ai_response: aiMsg })}\n\n`);
                res.end();
                return;
            }
            return sendJson(404, { detail: `Mock route not found: ${method} ${pathname}` });
        });
        server.on("error", reject);
        server.listen(port, "127.0.0.1", () => {
            const addr = server.address();
            const actualPort = typeof addr === "object" && addr ? addr.port : port;
            resolve({
                server,
                baseUrl: `http://127.0.0.1:${actualPort}`,
            });
        });
    });
}
