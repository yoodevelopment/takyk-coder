import readline from "node:readline";
import { TakykClient } from "../api/takyk-client.js";
import { startOpenAiProxyServer } from "../server/openai-proxy.js";
import { OpenCodeTUI } from "./opencode-tui.js";
import { ansi, formatModeBadge, glyphs, Spinner, theme, } from "./terminal.js";
import { truncate } from "./theme.js";
export const SLASH_COMMANDS = [
    // Execution & Planning
    { cmd: "/mode", desc: "Сменить режим (BUILD | PLAN | YOLO) [Tab]", category: "Режим" },
    { cmd: "/plan", desc: "Составить пошаговый план задачи в режиме Plan", category: "Режим" },
    { cmd: "/todo", desc: "Показать текущий чеклист задач", category: "Режим" },
    { cmd: "/undo", desc: "Откатить последнее изменение файла (write/edit) [^X u]", category: "Режим" },
    // Models & Threads
    { cmd: "/model", desc: "Выбрать модель TakykAI [^X m]", category: "Модели" },
    { cmd: "/new", desc: "Начать новый чат в Takyk Coder [^X n]", category: "Чат" },
    { cmd: "/chats", desc: "Показать последние чаты на сервере TakykAI [^X l]", category: "Чат" },
    { cmd: "/resume", desc: "Продолжить существующий чат по его ID", category: "Чат" },
    { cmd: "/compact", desc: "Сжать историю текущей сессии в новый тред", category: "Чат" },
    // Extensibility
    { cmd: "/skills", desc: "Список скиллов проекта / включение скилла", category: "Расширения" },
    { cmd: "/mcp", desc: "Список подключённых MCP серверов и инструментов", category: "Расширения" },
    { cmd: "/memory", desc: "Управление локальной и серверной памятью", category: "Расширения" },
    // Auth & System
    { cmd: "/login", desc: "Авторизация по SMS через TakykAI API", category: "Система" },
    { cmd: "/token", desc: "Установить access_token и refresh_token вручную", category: "Система" },
    { cmd: "/logout", desc: "Очистить сохранённую сессию TakykAI", category: "Система" },
    { cmd: "/usage", desc: "Проверить профиль (/auth/me) и лимиты (/ai/usage)", category: "Система" },
    { cmd: "/serve", desc: "Запустить OpenAI-совместимый прокси (port 4141)", category: "Система" },
    { cmd: "/help", desc: "Показать список всех доступных команд", category: "Система" },
    { cmd: "/exit", desc: "Выйти из Takyk Coder [^X q]", category: "Система" },
];
function askLine(promptText) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });
    return new Promise((resolve) => {
        rl.question(promptText, (answer) => {
            rl.close();
            resolve(answer.trim());
        });
    });
}
export async function runInteractiveLogin(engine) {
    try {
        const savedPhone = engine.store.get().defaultPhone || "";
        console.log(`\n  ${theme.brandBright(glyphs.sparkle)} ${theme.brandBright(ansi.bold("Авторизация TakykAI"))} ${theme.textDim("(/api/v1/auth/send-code)")}`);
        const phonePrompt = savedPhone
            ? `  Номер телефона [${theme.amberBright(savedPhone)}] (или 'token' для ручного ввода): `
            : `  Номер телефона (+993... или 'token' для ручного ввода): `;
        const phoneInput = await askLine(phonePrompt);
        if (phoneInput.toLowerCase() === "token") {
            const rawToken = await askLine("  Вставьте токен (Bearer eyJ... или просто eyJ...): ");
            const accessToken = rawToken.replace(/^Bearer\s+/i, "").trim();
            if (!accessToken) {
                console.log(theme.amber("  Отменено."));
                return false;
            }
            const refreshToken = (await askLine("  Вставьте refresh_token (опционально, Enter чтобы пропустить): ")).trim();
            engine.store.setTokens({
                access_token: accessToken,
                refresh_token: refreshToken || "",
            });
            const expDate = engine.store.get().tokens?.expires_at
                ? new Date(engine.store.get().tokens.expires_at).toLocaleTimeString()
                : null;
            try {
                const me = await engine.client.fetchMe();
                console.log(theme.greenBright(`  ✔ Токен сохранён! Вы вошли как: ${me.username || me.phone || me.id || "пользователь TakykAI"}${expDate ? ` (действует до ${expDate})` : ""}`));
            }
            catch {
                console.log(theme.greenBright(`  ✔ Токен сохранён в ~/.takyk/config.json${expDate ? ` (действует до ${expDate})` : ""}.`));
            }
            return true;
        }
        const targetPhone = phoneInput.trim() || savedPhone;
        if (!targetPhone) {
            console.log(theme.amber("  Номер не указан."));
            return false;
        }
        const phone = TakykClient.normalizePhone(targetPhone);
        const spinner = new Spinner();
        spinner.start(`Отправка SMS-кода на ${phone}...`);
        try {
            await engine.client.sendCode(phone);
            spinner.succeed(`SMS-код отправлен на ${phone}!`);
        }
        catch (e) {
            spinner.fail(`Не удалось отправить код: ${e?.message}`);
            console.log(theme.textDim("  Совет: если сервер не отвечает по SMS, вы можете скопировать токен из браузера (заголовок Authorization) и войти командой /token <токен>.\n"));
            throw e;
        }
        for (;;) {
            const code = await askLine(`  Введите код из SMS (или 'r' для повтора / 'q' для отмены): `);
            if (!code || code.toLowerCase() === "q") {
                console.log(theme.amber("  Авторизация отменена."));
                return false;
            }
            if (code.toLowerCase() === "r") {
                spinner.start(`Повторная отправка на ${phone}...`);
                await engine.client.resendCode(phone);
                spinner.succeed("Код отправлен повторно.");
                continue;
            }
            spinner.start("Проверка кода подтверждения...");
            const { user } = await engine.client.verifyCode(phone, code);
            const model = await engine.client.resolveAvailableModel();
            spinner.succeed(`Успешный вход! Пользователь: ${user?.username || user?.phone || phone} | Активная модель: ${model}`);
            return true;
        }
    }
    catch (err) {
        console.log(theme.redBright(`  ✖ Ошибка авторизации: ${err?.message || String(err)}`));
        return false;
    }
}
export async function startInteractiveRepl(engine) {
    await engine.initialize();
    // If not running in interactive terminal (e.g. piped or tests), do nothing
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        return;
    }
    if (engine.store.isLoggedIn()) {
        try {
            await engine.client.resolveAvailableModel();
        }
        catch {
            // offline start ok
        }
    }
    let sessionTokensUsed = 0;
    const sessionTokensLimit = 32768;
    let availableModels = [
        "Takyk",
        "Qamar2-lite",
        "deepseek-chat",
        "deepseek-coder",
        "gpt-4o",
        "gpt-4o-mini",
        "claude-3-5-sonnet",
        "gemini-1.5-pro",
    ];
    try {
        if (engine.store.isLoggedIn()) {
            const remote = await engine.client.fetchModels();
            if (remote.length > 0) {
                availableModels = remote.map((m) => m.id);
            }
        }
    }
    catch {
        // fallback to preset list
    }
    const tui = new OpenCodeTUI({
        workspaceRoot: engine.store.workspaceRoot,
        getMode: () => engine.store.get().permissionMode,
        setMode: (m) => engine.store.setPermissionMode(m),
        getModel: () => engine.store.get().selectedModel,
        setModel: (m) => engine.store.setSelectedModel(m),
        getChatId: () => engine.getActiveChatId(),
        getTokens: () => ({ used: sessionTokensUsed, total: sessionTokensLimit }),
        isLoggedIn: () => engine.store.isLoggedIn(),
        commands: SLASH_COMMANDS,
        availableModels,
        onSubmitPrompt: async (promptText) => {
            if (!engine.store.isLoggedIn()) {
                tui.addMessage({
                    role: "system",
                    content: "Сначала необходимо войти: используйте /token <токен> или /login для SMS-входа.",
                });
                return;
            }
            tui.setTurnStatus(true, "Takyk думает...");
            const startMs = Date.now();
            try {
                const result = await engine.runTurn(promptText, {
                    onStepStart: (step) => {
                        const todos = engine.getTodos();
                        const done = todos.filter((t) => t.status === "done").length;
                        const inProg = todos.find((t) => t.status === "in_progress");
                        let text = `Ход ${step}...`;
                        if (todos.length > 0) {
                            text = `Ход ${step} [${done}/${todos.length}]${inProg ? " → " + truncate(inProg.title, 20) : ""}`;
                        }
                        tui.setTurnStatus(true, text);
                    },
                    onTextDelta: (delta) => {
                        tui.appendToLastAssistantMessage(delta);
                    },
                    onNativeEvent: (kind, detail) => {
                        if (kind === "searching")
                            tui.setTurnStatus(true, "Поиск в интернете...");
                        else if (kind === "generating_image")
                            tui.setTurnStatus(true, "Генерация картинки...");
                        else if (kind === "subagent_tool")
                            tui.setTurnStatus(true, `[Subagent ${detail?.role}] ${detail?.tool}...`);
                    },
                    onToolCall: (call) => {
                        let details = "";
                        if (call.arguments?.path)
                            details = String(call.arguments.path);
                        else if (call.arguments?.command)
                            details = truncate(String(call.arguments.command), 40);
                        tui.addMessage({
                            role: "tool_call",
                            title: call.name,
                            details,
                        });
                        tui.setTurnStatus(true, `Выполнение ${call.name}...`);
                    },
                    onToolResult: (call, res) => {
                        tui.addMessage({
                            role: "tool_result",
                            title: call.name,
                            status: res.success ? "success" : "error",
                            diff: res.diff,
                            durationMs: Date.now() - startMs,
                        });
                    },
                    onTodosUpdated: (todos) => {
                        const done = todos.filter((t) => t.status === "done").length;
                        const content = todos.map((t) => {
                            const mark = t.status === "done" ? "✔" : t.status === "in_progress" ? "◐" : "○";
                            return `  ${mark} [${t.id}] ${t.title}`;
                        }).join("\n");
                        tui.addMessage({
                            role: "system",
                            title: `Чеклист задач (${done}/${todos.length})`,
                            content,
                        });
                    },
                    confirmExecution: async () => {
                        // In OpenCode TUI, auto-approve unless in strict mode
                        return true;
                    },
                });
                tui.setTurnStatus(false);
                const chars = promptText.length + (result?.finalResponse?.length || 0);
                sessionTokensUsed += Math.round(chars / 3.6);
            }
            catch (err) {
                tui.setTurnStatus(false);
                tui.addMessage({
                    role: "system",
                    content: `Ошибка: ${err?.message || String(err)}`,
                });
            }
        },
        onCommand: async (cmd, args) => {
            const low = cmd.toLowerCase();
            const argStr = args.join(" ").trim();
            switch (low) {
                case "help":
                case "h":
                case "?": {
                    const list = SLASH_COMMANDS.map((c) => `  ${theme.cyanBright(c.cmd.padEnd(10))} ${theme.textDim("—")} ${c.desc}`).join("\n");
                    tui.addMessage({
                        role: "system",
                        title: "Справка по командам",
                        content: list,
                    });
                    break;
                }
                case "exit":
                case "quit":
                case "q": {
                    tui.stop();
                    process.exit(0);
                    break;
                }
                case "mode": {
                    const target = (args[0] || "").toLowerCase();
                    const cur = engine.store.get().permissionMode;
                    const next = target === "default" || target === "plan" || target === "auto"
                        ? target
                        : target === "yolo"
                            ? "auto"
                            : cur === "default"
                                ? "plan"
                                : cur === "plan"
                                    ? "auto"
                                    : "default";
                    engine.store.setPermissionMode(next);
                    tui.addMessage({
                        role: "system",
                        content: `Режим изменён на: ${formatModeBadge(next)}`,
                    });
                    break;
                }
                case "plan": {
                    if (!argStr) {
                        tui.addMessage({ role: "system", content: "Использование: /plan <описание задачи>" });
                        break;
                    }
                    engine.store.setPermissionMode("plan");
                    tui.addMessage({
                        role: "system",
                        content: `Режим Plan включён для задачи: ${argStr}. Отправьте запрос ещё раз, чтобы получить пошаговый план.`,
                    });
                    break;
                }
                case "model": {
                    if (args[0]) {
                        engine.store.setSelectedModel(args[0]);
                        tui.addMessage({
                            role: "system",
                            content: `Модель переключена на: ${theme.brandBright(args[0])}`,
                        });
                    }
                    else {
                        tui.addMessage({
                            role: "system",
                            title: "Выбор модели",
                            content: "Используйте Ctrl+X m для интерактивного меню или введите /model <id>.",
                        });
                    }
                    break;
                }
                case "undo": {
                    const res = engine.undoLastFileChange();
                    tui.addMessage({
                        role: "system",
                        content: res.message,
                    });
                    break;
                }
                case "todo":
                case "todos": {
                    const todos = engine.getTodos();
                    if (todos.length === 0) {
                        tui.addMessage({
                            role: "system",
                            content: "Чеклист задач пуст. Начните задачу с /plan <описание>.",
                        });
                    }
                    else {
                        const list = todos.map((t) => {
                            const mark = t.status === "done" ? "✔" : t.status === "in_progress" ? "◐" : "○";
                            return `  ${mark} [${t.id}] ${t.title}`;
                        }).join("\n");
                        tui.addMessage({
                            role: "system",
                            title: `Чеклист задач (${todos.filter((t) => t.status === "done").length}/${todos.length})`,
                            content: list,
                        });
                    }
                    break;
                }
                case "new":
                case "clear": {
                    try {
                        const id = await engine.startNewChat(argStr || "Takyk Coder Session");
                        tui.addMessage({
                            role: "system",
                            content: `Создан новый чат #${id}. Контекст очищен.`,
                        });
                    }
                    catch {
                        engine.setActiveChatId(null);
                        tui.addMessage({
                            role: "system",
                            content: "Сброшен локальный тред чата.",
                        });
                    }
                    break;
                }
                case "chats": {
                    try {
                        const { items } = await engine.client.fetchChats(1, 10);
                        const list = items.map((c) => `  #${c.id.slice(0, 8)} — ${c.title}`).join("\n");
                        tui.addMessage({
                            role: "system",
                            title: "Последние чаты на TakykAI",
                            content: list || "(нет активных чатов)",
                        });
                    }
                    catch (err) {
                        tui.addMessage({
                            role: "system",
                            content: `Не удалось загрузить чаты: ${err?.message}`,
                        });
                    }
                    break;
                }
                case "resume": {
                    if (!args[0]) {
                        tui.addMessage({ role: "system", content: "Использование: /resume <chat_id>" });
                        break;
                    }
                    engine.setActiveChatId(args[0], true);
                    tui.addMessage({ role: "system", content: `Переключено на тред #${args[0]}` });
                    break;
                }
                case "compact": {
                    tui.setTurnStatus(true, "Сжатие сессии...");
                    try {
                        const { newChatId, summary } = await engine.compactSession();
                        tui.setTurnStatus(false);
                        tui.addMessage({
                            role: "system",
                            title: `Сессия сжата в тред #${newChatId}`,
                            content: summary,
                        });
                    }
                    catch (err) {
                        tui.setTurnStatus(false);
                        tui.addMessage({ role: "system", content: `Ошибка сжатия: ${err?.message}` });
                    }
                    break;
                }
                case "token": {
                    if (!args[0]) {
                        tui.addMessage({ role: "system", content: "Использование: /token <access_token> [refresh_token]" });
                        break;
                    }
                    const cleanAccess = args[0].replace(/^Bearer\s+/i, "").trim();
                    const cleanRefresh = (args[1] || "").replace(/^Bearer\s+/i, "").trim();
                    engine.store.setTokens({ access_token: cleanAccess, refresh_token: cleanRefresh });
                    tui.addMessage({
                        role: "system",
                        content: "✔ Токен успешно сохранён в ~/.takyk/config.json!",
                    });
                    break;
                }
                case "login": {
                    tui.stop();
                    let loggedIn = false;
                    try {
                        loggedIn = await runInteractiveLogin(engine);
                    }
                    finally {
                        tui.start();
                    }
                    tui.addMessage({
                        role: "system",
                        content: loggedIn ? "✔ Авторизация завершена." : "Авторизация не завершена.",
                    });
                    break;
                }
                case "logout": {
                    await engine.client.logout();
                    engine.setActiveChatId(null, false);
                    tui.addMessage({ role: "system", content: "✔ Сессия очищена. Вы вышли из TakykAI." });
                    break;
                }
                case "usage": {
                    if (!engine.store.isLoggedIn()) {
                        tui.addMessage({ role: "system", content: "Сначала выполните /login или /token <access_token>." });
                        break;
                    }
                    try {
                        const [user, usage] = await Promise.all([
                            engine.client.fetchMe(),
                            engine.client.fetchUsage(),
                        ]);
                        tui.addMessage({
                            role: "system",
                            title: "Профиль и лимиты",
                            content: [
                                `Пользователь: ${user.username || user.phone || user.id || "—"}`,
                                JSON.stringify(usage, null, 2),
                            ].join("\n"),
                        });
                    }
                    catch (err) {
                        tui.addMessage({ role: "system", content: `Не удалось загрузить лимиты: ${err?.message || String(err)}` });
                    }
                    break;
                }
                case "skills": {
                    const action = (args[0] || "list").toLowerCase();
                    if (action === "toggle") {
                        const skillName = args[1];
                        if (!skillName) {
                            tui.addMessage({ role: "system", content: "Использование: /skills toggle <name>" });
                            break;
                        }
                        const active = new Set(engine.store.get().activeSkills);
                        if (active.has(skillName))
                            active.delete(skillName);
                        else
                            active.add(skillName);
                        engine.store.update({ activeSkills: [...active] });
                        tui.addMessage({ role: "system", content: `Скилл ${skillName}: ${active.has(skillName) ? "включён" : "выключен"}.` });
                        break;
                    }
                    const activeSkills = new Set(engine.store.get().activeSkills);
                    const skillList = engine.skills.listAllSkills()
                        .map((skill) => `  ${activeSkills.has(skill.name) ? "●" : "○"} ${skill.name} — ${skill.description}`)
                        .join("\n");
                    tui.addMessage({ role: "system", title: "Скиллы", content: skillList || "Скиллы не найдены." });
                    break;
                }
                case "mcp": {
                    const servers = engine.mcp.getConnectedServerNames();
                    const tools = engine.mcp.getTools();
                    tui.addMessage({
                        role: "system",
                        title: "MCP",
                        content: [
                            servers.length > 0 ? `Серверы: ${servers.join(", ")}` : "Подключённых серверов нет.",
                            tools.length > 0 ? `Инструменты: ${tools.map((tool) => tool.name).join(", ")}` : "Инструментов нет.",
                        ].join("\n"),
                    });
                    break;
                }
                case "memory": {
                    const action = (args[0] || "list").toLowerCase();
                    if (action === "add") {
                        const content = args.slice(1).join(" ").trim();
                        if (!content) {
                            tui.addMessage({ role: "system", content: "Использование: /memory add <текст>" });
                            break;
                        }
                        const local = engine.store.addLocalMemory(content);
                        let sync = "";
                        if (engine.store.isLoggedIn()) {
                            try {
                                const remote = await engine.client.addMemory(content.slice(0, 300), engine.store.get().harnessProjectId);
                                sync = ` Серверная память: ${remote.id}.`;
                            }
                            catch {
                                sync = " Серверная синхронизация пропущена.";
                            }
                        }
                        tui.addMessage({ role: "system", content: `✔ Память сохранена: ${local.id}.${sync}` });
                        break;
                    }
                    if (action === "delete") {
                        const id = args[1];
                        if (!id) {
                            tui.addMessage({ role: "system", content: "Использование: /memory delete <id>" });
                            break;
                        }
                        const removed = engine.store.deleteLocalMemory(id);
                        if (engine.store.isLoggedIn()) {
                            try {
                                await engine.client.deleteMemory(id, engine.store.get().harnessProjectId);
                            }
                            catch {
                                // Local deletion still succeeds when server memory is unavailable.
                            }
                        }
                        tui.addMessage({ role: "system", content: removed ? `✔ Память ${id} удалена.` : `Память ${id} не найдена локально.` });
                        break;
                    }
                    const local = engine.store.getLocalMemories();
                    let remote = [];
                    if (engine.store.isLoggedIn()) {
                        try {
                            remote = await engine.client.fetchMemories(engine.store.get().harnessProjectId);
                        }
                        catch {
                            // Show local memories when the server is unavailable.
                        }
                    }
                    tui.addMessage({
                        role: "system",
                        title: "Память",
                        content: [
                            "Локальная:",
                            ...(local.length > 0 ? local.map((item) => `  [${item.id}] ${item.content}`) : ["  (пусто)"]),
                            "Серверная:",
                            ...(remote.length > 0 ? remote.map((item) => `  [${item.id}] ${item.content}`) : ["  (пусто)"]),
                        ].join("\n"),
                    });
                    break;
                }
                case "serve": {
                    const port = Number(args[0]) || 4141;
                    await startOpenAiProxyServer(engine, port);
                    tui.addMessage({
                        role: "system",
                        content: `✔ OpenAI-совместимый прокси запущен: http://127.0.0.1:${port}/v1`,
                    });
                    break;
                }
                default: {
                    tui.addMessage({
                        role: "system",
                        content: `Неизвестная команда /${cmd}. Введите /help для списка команд.`,
                    });
                    break;
                }
            }
        },
    });
    tui.start();
}
