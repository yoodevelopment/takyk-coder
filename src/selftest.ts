import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { AgentEngine } from "./agent/engine.js";
import { TakykClient } from "./api/takyk-client.js";
import { ConfigStore } from "./config/store.js";
import { startMockTakykServer } from "./mock/mock-takyk-server.js";
import { startOpenAiProxyServer } from "./server/openai-proxy.js";
import { TuiComposer } from "./ui/composer.js";
import { ansi } from "./ui/terminal.js";

export async function runSelfTest(): Promise<void> {
  console.log(
    ansi.brightCyan(
      "\n  ╭──────────────────────────────────────────────────────────────╮",
    ),
  );
  console.log(
    ansi.brightCyan("  │") +
      ansi.bold(
        "  ✦ TAKYK CODER — End-to-End Self-Test Suite                  ",
      ) +
      ansi.brightCyan("│"),
  );
  console.log(
    ansi.brightCyan(
      "  ╰──────────────────────────────────────────────────────────────╯\n",
    ),
  );

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "takyk-selftest-"));
  const prevHome = process.env.TAKYK_HOME;
  process.env.TAKYK_HOME = path.join(tempDir, ".takyk-global");

  const { server: mockServer, baseUrl } = await startMockTakykServer(0);
  let proxyServer: any = null;

  const assert = (cond: unknown, label: string) => {
    if (!cond) {
      throw new Error(`Assertion failed: ${label}`);
    }
    console.log(`  ${ansi.brightGreen("✔")} ${label}`);
  };

  try {
    const store = new ConfigStore(tempDir);
    store.update({
      baseUrl,
      defaultPhone: "+99300000000",
      permissionMode: "auto",
    });

    const client = new TakykClient(store);
    const engine = new AgentEngine(store, client);
    await engine.initialize();

    // 1. Test SMS Auth flow (/api/v1/auth/send-code -> /api/v1/auth/verify-code)
    const sendRes = await client.sendCode("+99300000000");
    assert(
      sendRes?.status === "ok",
      "POST /api/v1/auth/send-code (+99300000000)",
    );

    const { tokens, user } = await client.verifyCode("+99300000000", "123456");
    assert(
      Boolean(tokens.access_token),
      "POST /api/v1/auth/verify-code -> access_token & refresh_token saved",
    );
    assert(
      user?.phone === "+99300000000",
      "GET /api/v1/auth/me -> user profile verified (+99300000000)",
    );

    // 2. Test automatic 401 refresh interceptor (/api/v1/auth/refresh)
    store.setTokens({
      access_token: "expired_token_forcing_401",
      refresh_token: tokens.refresh_token,
    });
    const refreshedMe = await client.fetchMe();
    assert(
      refreshedMe.phone === "+99300000000" &&
        store.get().tokens?.access_token === "mock_access_token_refreshed_v1",
      "Automatic 401 token refresh via POST /api/v1/auth/refresh",
    );

    // 3. Test model discovery (/api/v1/ai/models)
    const chosenModel = await client.resolveAvailableModel("Takyk");
    assert(
      chosenModel === "Takyk",
      "GET /api/v1/ai/models -> model resolution ('Takyk')",
    );

    // 4. Test Project sync (/api/v1/projects)
    const projectId = await engine.ensureHarnessProject();
    assert(
      Boolean(projectId),
      "POST /api/v1/projects -> 'Takyk Coder Harness' project synced with instructions",
    );

    // 5. Test multi-step ReAct coding task over SSE stream (/api/v1/chats/:id/messages/send)
    const toolCallsObserved: string[] = [];
    const turnResult = await engine.runTurn(
      "[DEMO_CODING_TASK] Создай и обнови demo_hello.ts",
      {
        onToolCall: (tc) => toolCallsObserved.push(tc.name),
      },
    );

    const demoFilePath = path.join(tempDir, "demo_hello.ts");
    assert(
      fs.existsSync(demoFilePath),
      "ReAct loop executed write_file tool and created demo_hello.ts",
    );
    const fileContent = fs.readFileSync(demoFilePath, "utf8");
    assert(
      fileContent.includes("Salam TakykAI Harness v1!"),
      "ReAct loop executed edit_file & read_file tools over multi-turn SSE stream",
    );
    assert(
      toolCallsObserved.includes("todo_write") &&
        toolCallsObserved.includes("write_file") &&
        toolCallsObserved.includes("edit_file") &&
        toolCallsObserved.includes("read_file"),
      `Observed expected tool sequence: ${toolCallsObserved.join(" → ")}`,
    );
    assert(
      engine.getTodos().every((t) => t.status === "done"),
      "Live Todo checklist updated to 'done'",
    );
    assert(
      turnResult.stepsExecuted === 3,
      `Multi-step ReAct turn completed in ${turnResult.stepsExecuted} steps`,
    );

    // 6. Test Subagent delegation
    const subReport = await engine.runSubagent({
      role: "Codebase Auditor",
      task: "Verify project structure",
      readOnly: true,
    });
    assert(
      subReport.includes("Subagent audit complete"),
      "Isolated subagent chat session executed and reported back",
    );

    // 7. Test Undo stack (/undo)
    const undo1 = engine.undoLastFileChange(); // reverts edit_file
    assert(
      undo1.restored &&
        fs.readFileSync(demoFilePath, "utf8").includes("Salam TakykAI!"),
      "/undo restored file content prior to edit_file",
    );
    const undo2 = engine.undoLastFileChange(); // reverts write_file (deletes file)
    assert(
      undo2.restored && !fs.existsSync(demoFilePath),
      "/undo removed newly created file from write_file",
    );

    // 8. Test OpenAI-compatible proxy server (/v1/chat/completions)
    proxyServer = await startOpenAiProxyServer(engine, 0);
    const proxyAddr = proxyServer.address();
    const proxyPort =
      typeof proxyAddr === "object" && proxyAddr ? proxyAddr.port : 4141;
    const proxyRes = await fetch(
      `http://127.0.0.1:${proxyPort}/v1/chat/completions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "Qamar2",
          messages: [{ role: "user", content: "Ping via OpenAI proxy" }],
        }),
      },
    );
    const proxyJson = (await proxyRes.json()) as any;
    assert(
      proxyRes.ok &&
        proxyJson?.choices?.[0]?.message?.content?.includes("TakykAI"),
      "Local OpenAI-compatible proxy (/v1/chat/completions) bridged request to TakykAI SSE stream",
    );

    // 9. Test OpenCode-style TuiComposer (@file mention expansion and workspace file scanner)
    const testDocPath = path.join(tempDir, "sample_context.txt");
    fs.writeFileSync(testDocPath, "HELLO_FROM_ATTACHED_FILE", "utf-8");
    const composer = new TuiComposer({
      workspaceRoot: tempDir,
      getMode: () => "default",
      setMode: () => {},
      getModel: () => "Takyk",
      getChatId: () => null,
      getTokens: () => ({ used: 100, total: 32768 }),
      isLoggedIn: () => true,
      commands: [],
    });
    const wsFiles = composer.getWorkspaceFiles(true);
    assert(
      wsFiles.includes("sample_context.txt"),
      "TuiComposer workspace file scanner found project files",
    );
    const expansion = composer.expandFileMentions("Посмотри файл @sample_context.txt");
    assert(
      expansion.attached.length === 1 &&
        expansion.attached[0].file === "sample_context.txt" &&
        expansion.expandedText.includes("HELLO_FROM_ATTACHED_FILE"),
      "TuiComposer @file mention expanded and attached file content into context",
    );

    console.log(
      ansi.brightGreen(
        "\n  ✔ ВСЕ ТЕСТЫ ПРОЙДЕНЫ УСПЕШНО! Харнесс полностью совместим с протоколом https://takykai.com.tm/api/v1/\n",
      ),
    );
  } finally {
    if (proxyServer) proxyServer.close();
    mockServer.close();
    if (prevHome !== undefined) process.env.TAKYK_HOME = prevHome;
    else delete process.env.TAKYK_HOME;
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors on Windows
    }
  }
}
