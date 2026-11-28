#!/usr/bin/env node
import { AgentEngine } from "./agent/engine.js";
import { TakykClient } from "./api/takyk-client.js";
import { ConfigStore } from "./config/store.js";
import { runSelfTest } from "./selftest.js";
import { startOpenAiProxyServer } from "./server/openai-proxy.js";
import { runInteractiveLogin, startInteractiveRepl } from "./ui/repl.js";
import { ansi, printBanner, printTodos, printToolCall, printToolResult, Spinner, StreamDisplayFilter, theme, } from "./ui/terminal.js";
async function main() {
    const args = process.argv.slice(2);
    let workspaceRoot = process.cwd();
    let apiUrlOverride;
    let modeOverride;
    let modelOverride;
    const positional = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if ((a === "--cwd" || a === "-C") && args[i + 1]) {
            workspaceRoot = args[++i];
        }
        else if (a === "--api-url" && args[i + 1]) {
            apiUrlOverride = args[++i];
        }
        else if ((a === "--mode" || a === "-m") && args[i + 1]) {
            const m = args[++i].toLowerCase();
            if (m === "default" || m === "plan" || m === "auto")
                modeOverride = m;
            else if (m === "yolo")
                modeOverride = "auto";
        }
        else if (a === "--model" && args[i + 1]) {
            modelOverride = args[++i];
        }
        else if (a === "--yolo" || a === "--auto") {
            modeOverride = "auto";
        }
        else if (a === "--plan") {
            modeOverride = "plan";
        }
        else if (a === "--help" || a === "-h") {
            printCliHelp();
            return;
        }
        else {
            positional.push(a);
        }
    }
    const subcmd = (positional[0] || "").toLowerCase();
    // 1. Self-test suite against embedded TakykAI API v1 mock server
    if (subcmd === "selftest" || subcmd === "test") {
        await runSelfTest();
        return;
    }
    const store = new ConfigStore(workspaceRoot);
    if (apiUrlOverride)
        store.update({ baseUrl: apiUrlOverride });
    if (modeOverride)
        store.setPermissionMode(modeOverride);
    if (modelOverride)
        store.setSelectedModel(modelOverride);
    const client = new TakykClient(store);
    const engine = new AgentEngine(store, client);
    // 2. Auth subcommands: `takyk auth`, `takyk login`, `takyk auth send-code`, `takyk auth verify <code>`, `takyk auth token <tok>`
    if (subcmd === "auth" || subcmd === "login") {
        const action = (positional[1] || "login").toLowerCase();
        if (action === "send-code") {
            const phone = positional[2] || store.get().defaultPhone;
            if (!phone) {
                console.log(ansi.red("Укажите номер телефона: takyk auth send-code +9936XXXXXXX"));
                process.exit(1);
            }
            console.log(ansi.dim(`Отправка запроса POST /api/v1/auth/send-code для ${phone}...`));
            await client.sendCode(phone);
            console.log(ansi.brightGreen(`✔ SMS-код отправлен на ${phone}. Теперь выполните: npm start -- auth verify <код> [номер]`));
            return;
        }
        if (action === "verify" || action === "verify-code") {
            const code = positional[2];
            const phone = positional[3] || store.get().defaultPhone;
            if (!code) {
                console.log(ansi.red("Укажите код из SMS: npm start -- auth verify <код> [номер]"));
                process.exit(1);
            }
            if (!phone) {
                console.log(ansi.red("Укажите номер телефона: npm start -- auth verify <код> +9936XXXXXXX"));
                process.exit(1);
            }
            const { user } = await client.verifyCode(phone, code);
            console.log(ansi.brightGreen(`✔ Токен получен и сохранён! Пользователь: ${user?.username || user?.phone || phone}`));
            return;
        }
        if (action === "token") {
            const tok = positional[2];
            const ref = positional[3] || "";
            if (!tok) {
                console.log(ansi.red("Укажите токен: npm start -- auth token <access_token> [refresh_token]"));
                process.exit(1);
            }
            store.setTokens({ access_token: tok, refresh_token: ref });
            console.log(ansi.brightGreen("✔ Токен сохранён в ~/.takyk/config.json"));
            return;
        }
        await runInteractiveLogin(engine);
        return;
    }
    // 3. OpenAI-compatible proxy server: `takyk serve [port]`
    if (subcmd === "serve" || subcmd === "proxy") {
        const port = Number(positional[1]) || 4141;
        await engine.initialize();
        await startOpenAiProxyServer(engine, port);
        printBanner();
        console.log(ansi.brightGreen(`  ✔ OpenAI-совместимый прокси-сервер для TakykAI запущен!`));
        console.log(`  • Base URL:  ${ansi.cyan(`http://127.0.0.1:${port}/v1`)}`);
        console.log(`  • Models:    ${ansi.cyan(`http://127.0.0.1:${port}/v1/models`)}`);
        console.log(`  • Chat API:  ${ansi.cyan(`http://127.0.0.1:${port}/v1/chat/completions`)}`);
        console.log(ansi.dim("\n  Нажмите Ctrl+C для остановки сервера.\n"));
        return;
    }
    // 4. One-shot headless execution: `takyk run "задача"`
    if (subcmd === "run" && positional.slice(1).length > 0) {
        const prompt = positional.slice(1).join(" ");
        await engine.initialize();
        if (!store.isLoggedIn()) {
            const ok = await runInteractiveLogin(engine);
            if (!ok)
                process.exit(1);
        }
        const spinner = new Spinner();
        let filter = new StreamDisplayFilter();
        let streamStarted = false;
        spinner.start("Takyk думает...");
        await engine.runTurn(prompt, {
            onStepStart: (step) => {
                filter = new StreamDisplayFilter();
                streamStarted = false;
                spinner.start(step === 1 ? "Takyk думает..." : `Takyk думает (ход ${step})...`);
            },
            onTextDelta: (d) => {
                if (!streamStarted) {
                    spinner.stop();
                    streamStarted = true;
                    process.stdout.write(`\n  ${theme.brandBright("✦ Takyk")}\n  `);
                }
                filter.write(d);
            },
            onToolCall: (tc) => {
                spinner.stop();
                filter.flush();
                streamStarted = false;
                printToolCall(tc);
                spinner.start(`Выполняется инструмент ${tc.name}...`);
            },
            onToolResult: (tc, res) => {
                spinner.stop();
                printToolResult(tc, res);
            },
            onTodosUpdated: (todos) => {
                spinner.stop();
                printTodos(todos);
            },
        });
        spinner.stop();
        filter.flush();
        engine.mcp.closeAll();
        return;
    }
    // 5. Default: Interactive TUI / REPL
    await startInteractiveRepl(engine);
}
function printCliHelp() {
    printBanner();
    console.log(`
  ${ansi.bold("Использование:")}
    ${ansi.cyan("takyk")}                             Запустить интерактивный TUI/CLI харнесс
    ${ansi.cyan("takyk login")}                       Войти по номеру через SMS (/api/v1/auth/send-code) или токену
    ${ansi.cyan("takyk auth send-code [+993...]")}    Отправить SMS-код на номер
    ${ansi.cyan("takyk auth verify <код> [номер]")}   Подтвердить SMS-код и сохранить токен в ~/.takyk/config.json
    ${ansi.cyan("takyk auth token <access_token>")}   Сохранить готовый Bearer-токен вручную
    ${ansi.cyan('takyk run "<задача>" --auto')}       Выполнить задачу в headless-режиме
    ${ansi.cyan("takyk serve [port]")}                Запустить локальный OpenAI-совместимый сервер (/v1/chat/completions)
    ${ansi.cyan("takyk selftest")}                    Запустить полную проверку харнесса на локальном эмуляторе API TakykAI

  ${ansi.bold("Флаги:")}
    ${ansi.cyan("--mode <default|plan|auto>")}        Режим разрешений (по умолчанию: default)
    ${ansi.cyan("--model <Qamar2|Qamar2-Lite>")}     Выбрать модель TakykAI
    ${ansi.cyan("--cwd <path>")}                      Рабочая директория проекта
    ${ansi.cyan("--api-url <url>")}                   Переопределить базовый URL API (по умолчанию https://takykai.com.tm)
`);
}
main().catch((err) => {
    console.error(ansi.brightRed(`\nFatal error: ${err?.message || String(err)}`));
    process.exit(1);
});
