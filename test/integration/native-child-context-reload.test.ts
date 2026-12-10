import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ModelRuntime, ResourceLoader } from "@earendil-works/pi-coding-agent";
import { getNativeChildContext } from "../../src/api/native-child-context.ts";
import { childContextResourceLoader, nativeChildContextExtension } from "../../src/runs/shared/native-child-context.ts";

// Explicit diagnostic selection, not a supported mixed-graph compatibility claim.
const sdk: typeof import("@earendil-works/pi-coding-agent") = await import(process.env.PI_SUBAGENTS_NATIVE_SDK ?? "@earendil-works/pi-coding-agent");
const config = { depth: 1, fanoutChild: false, fast: false, waitTool: { enabled: false }, parentSessionId: "fixture-parent", runId: "fixture-run", childIndex: 0 };

test("real SDK reload retains host denial and required guard admission without model/auth access", async () => {
 const root = mkdtempSync(join(tmpdir(), "native-reload-"));
 mkdirSync(join(root, "agent"));
 const eventBus = sdk.createEventBus();
 const controller = nativeChildContextExtension(config, "parent", { "fixture/1": { required: true } }, eventBus);
 let mode: "active" | "missing-provider" | "factory-error" | "startup-error" | "no-startup" | "missing-guard" | "guard-factory-error" | "guard-startup-error" = "active";
 let sideEffects = 0;
 const errors: string[] = [];
 const observations: Array<ReturnType<typeof getNativeChildContext>> = [];
 const delegate = new sdk.DefaultResourceLoader({
  cwd: root, agentDir: join(root, "agent"), settingsManager: sdk.SettingsManager.inMemory(), eventBus,
  noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
  extensionsOverride: result => mode === "missing-guard" ? { ...result, extensions: result.extensions.filter(extension => !extension.path.includes("mandatory-guard")) } : result,
  extensionFactories: [
   { name: controller.name, factory(pi) {
    if (mode === "factory-error") throw new Error("fixture provider factory failed");
    if (mode === "missing-provider" || mode === "no-startup") return;
    if (mode === "startup-error") { pi.on("session_start", () => { throw new Error("fixture provider startup failed"); }); return; }
    controller.factory(pi);
   } },
   { name: "fixture:mandatory-guard", factory(pi) {
    if (mode === "guard-factory-error") throw new Error("fixture required guard factory failed");
    let expected: ReturnType<typeof getNativeChildContext>;
    let ready = false;
    pi.on("session_start", () => {
     if (mode === "guard-startup-error") throw new Error("fixture required guard startup failed");
     expected = getNativeChildContext(pi); ready = true; observations.push(expected);
    });
    pi.on("session_shutdown", () => { ready = false; });
    pi.on("tool_call", (_event, ctx) => {
     // Uses actual SDK context identity; a stale runner must deny, not bypass hooks.
     const id = ctx.sessionManager.getSessionId();
     try {
      const current = getNativeChildContext(pi);
      if (!ready || !current || current.sessionId !== id || current.lifecycleId !== expected?.lifecycleId) return { block: true, reason: "fixture mandatory guard unavailable" };
     } catch { return { block: true, reason: "fixture mandatory context unavailable" }; }
    });
   } },
   { name: "fixture:tools", factory(pi) {
    const parameters = { type: "object", properties: {}, required: [] } as never;
    pi.registerTool({ name: "fixture_effect", label: "fixture", description: "fixture-only side effect", parameters,
     async execute() { sideEffects++; return { content: [{ type: "text", text: "fixture" }], details: {} }; } });
   } },
  ],
 });
 const loader = childContextResourceLoader(delegate, controller, () => {
  const result = delegate.getExtensions();
  if (result.errors.some(error => error.path.includes("mandatory-guard")) || !result.extensions.some(extension => extension.path.includes("mandatory-guard"))) throw new Error("Required child extension failed to load");
 });
 // No fallback to real ModelRuntime/auth configuration is possible.
 const model = { id: "fixture", name: "Fixture", provider: "fixture", api: "openai-completions", baseUrl: "http://invalid.invalid", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 4096, maxTokens: 32 };
 const modelRuntime = new Proxy({}, { get(_target, key) {
  if (key === "getModel") return () => model;
  if (key === "getAvailableSnapshot" || key === "getModels") return () => [model];
  throw new Error(`Unexpected model/auth access: ${String(key)}`);
 } }) as ModelRuntime;
 let session: Awaited<ReturnType<typeof sdk.createAgentSession>>["session"] | undefined;
 try {
  await loader.reload();
  ({ session } = await sdk.createAgentSession({ cwd: root, agentDir: join(root, "agent"), resourceLoader: loader, settingsManager: sdk.SettingsManager.inMemory(), sessionManager: sdk.SessionManager.inMemory(root), modelRuntime, model: model as never, noTools: "builtin" }));
  await session.bindExtensions({ mode: "print", onError(error) { errors.push(`${error.extensionPath}:${error.error}`); if (error.extensionPath.includes("mandatory-guard")) controller.unavailable(); } });
  const active = getNativeChildContext({ events: eventBus })!;
  assert.equal(active.sessionId, session.sessionId);
  const execute = async () => {
   const effect = session!.agent.state.tools.find(tool => tool.name === "fixture_effect")!;
   session!.agent.state.messages = [{ role: "assistant", content: [{ type: "toolCall", id: "fixture-effect-call", name: "fixture_effect", arguments: {} }], api: "openai-completions", provider: "fixture", model: "fixture", stopReason: "toolUse", timestamp: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } }];
   const gate = await session!.extensionRunner?.emitToolCall({ type: "tool_call", toolCallId: "fixture-effect-call", toolName: "fixture_effect", input: {} });
   if (gate?.block) return { isError: true, content: [{ type: "text", text: gate.reason ?? "blocked" }], details: {} };
   return effect.execute("fixture-effect-call", {}, new AbortController().signal);
  };
  const first = await execute(); assert.equal(Boolean(first.isError), false, JSON.stringify(first)); assert.equal(sideEffects, 1);
  for (const next of ["missing-provider", "factory-error", "startup-error", "no-startup", "guard-startup-error", "missing-guard", "guard-factory-error"] as const) {
   mode = next;
   const before: number = sideEffects;
   if (mode === "missing-guard" || mode === "guard-factory-error") await assert.rejects(() => session!.reload(), /Required child extension/);
   else await session.reload();
   assert.throws(() => getNativeChildContext({ events: eventBus }), /mandatory but unavailable/);
   // A rejection or blocked tool result is acceptable; execution is not.
   await execute().catch(() => undefined);
   assert.equal(sideEffects, before, `tool side effect after ${mode}`);
  }
  mode = "active";
  await session.reload();
  const replacement = getNativeChildContext({ events: eventBus })!;
  assert.notEqual(replacement.lifecycleId, active.lifecycleId);
  assert.ok(replacement.generation > active.generation);
  assert.equal(replacement.sessionId, active.sessionId);
  await execute(); assert.equal(sideEffects, 2);
  assert.ok(errors.some(error => error.includes("startup failed")));
  assert.ok(observations.length >= 2);
 } finally {
  session?.dispose(); controller.dispose(); rmSync(root, { recursive: true, force: true });
 }
});

test("public ResourceLoader composition preserves receivers and invalidates before failed reload", async () => {
 const events = sdk.createEventBus();
 const controller = nativeChildContextExtension(config, "runner", undefined, events);
 const delegate = { getSkills() { assert.equal(this, delegate); return { skills: [], diagnostics: [] }; }, async reload() { assert.equal(this, delegate); assert.throws(() => getNativeChildContext({ events }), /mandatory but unavailable/); throw new Error("fixture reload failure"); } } as unknown as ResourceLoader;
 const loader = childContextResourceLoader(delegate, controller, () => assert.fail("validate after failure"));
 try { loader.getSkills(); await assert.rejects(() => loader.reload(), /fixture reload failure/); } finally { controller.dispose(); }
});
