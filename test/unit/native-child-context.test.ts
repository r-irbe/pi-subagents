import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createEventBus, DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";
import { nativeChildContextExtension } from "../../src/runs/shared/native-child-context.ts";
import { getNativeChildContext, NATIVE_CHILD_CONTEXT_QUERY } from "../../src/api/native-child-context.ts";
import { createDefaultChildSessionFactory, type ChildSessionLaunch, type PiCodingAgentModule } from "../../src/runs/shared/child-session.ts";

function bus() {
 const handlers = new Map<string, Set<(data: unknown) => void>>();
 return { events: { emit(name: string, data: unknown) { for (const fn of handlers.get(name) ?? []) fn(data); }, on(name: string, fn: (data: unknown) => void) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name)!.add(fn); return () => { handlers.get(name)!.delete(fn); }; } } };
}
const identity = { version: 1, kind: "native-child", host: "parent", sessionId: "fixture-child", lifecycleId: "fixture-lifecycle", generation: 1 };

test("native context query rejects malformed and multiple replies; single hostile reply is outside trust boundary", () => {
 const pi = bus();
 assert.equal(getNativeChildContext(pi), undefined);
 const remove = pi.events.on(NATIVE_CHILD_CONTEXT_QUERY, (query: any) => query.respond(identity));
 assert.equal(getNativeChildContext(pi)?.sessionId, "fixture-child"); // Not authentication against loaded code.
 const second = pi.events.on(NATIVE_CHILD_CONTEXT_QUERY, (query: any) => query.respond(identity));
 assert.throws(() => getNativeChildContext(pi), /Multiple/); second(); remove();
 for (const invalid of [{ ...identity, version: 2 }, { ...identity, lifecycleId: undefined }, { ...identity, lifecycleId: 42 }, { ...identity, host: "external" }, { ...identity, sessionId: "" }, { ...identity, childIndex: -1 }, { ...identity, extensionBindings: { bad: true } }]) {
  const off = pi.events.on(NATIVE_CHILD_CONTEXT_QUERY, (query: any) => query.respond(invalid));
  assert.throws(() => getNativeChildContext(pi)); off();
 }
});

test("host marker survives unavailable generations and late adapter callbacks", () => {
 const shared = bus();
 const config = { depth: 1, fanoutChild: false, fast: false, waitTool: { enabled: false } };
 const controller = nativeChildContextExtension(config, "parent", undefined, shared.events);
 const make = () => {
  const handlers = new Map<string, Function>();
  controller.factory({ ...shared, on(name: string, fn: Function) { handlers.set(name, fn); } } as unknown as ExtensionAPI);
  return { start(id = "same-session") { handlers.get("session_start")!({}, { sessionManager: { getSessionId: () => id } }); }, stop() { handlers.get("session_shutdown")!(); } };
 };
 assert.throws(() => getNativeChildContext(shared), /mandatory but unavailable/);
 const old = make(); old.start();
 const lifecycle = getNativeChildContext(shared)!.lifecycleId;
 old.stop(); assert.throws(() => getNativeChildContext(shared), /mandatory but unavailable/);
 controller.beginReload();
 const replacement = make(); replacement.start();
 assert.notEqual(getNativeChildContext(shared)!.lifecycleId, lifecycle);
 assert.equal(getNativeChildContext(shared)!.generation, 1);
 old.stop(); old.start("late-old-session");
 assert.equal(getNativeChildContext(shared)!.sessionId, "same-session");
 replacement.start("switch-without-new-adapter");
 assert.throws(() => getNativeChildContext(shared), /mandatory but unavailable/);
 controller.dispose(); assert.equal(getNativeChildContext(shared), undefined);
});

test("copied descendant environment alone supplies no native context", () => {
 const api = new URL("../../src/api/native-child-context.ts", import.meta.url).href;
 const result = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", `import {getNativeChildContext} from ${JSON.stringify(api)}; if(getNativeChildContext({events:{emit(){}}})!==undefined) process.exit(1);`], { env: { ...process.env, PI_SUBAGENT_CHILD: "1", PI_SUBAGENT_RUNNER_PID: String(process.pid), PI_SUBAGENT_EXTENSION_BINDINGS: '{"fixture/1":true}' }, encoding: "utf8" });
 assert.equal(result.status, 0, result.stderr);
});

test("native factory uses real SDK loader: foreground/background start, order, isolation, shutdown, env restoration", async () => {
 const root = mkdtempSync(join(tmpdir(), "native-context-test-"));
 const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
 const oldBinding = process.env.PI_SUBAGENT_EXTENSION_BINDINGS;
 const oldFleet = process.env.PI_FLEET_CAPABILITY;
 const apis: ExtensionAPI[] = [];
 const starts: unknown[] = [];
 const factories: unknown[] = [];
 let nextId = 0;
 let fail = false;
 let skipNativeStartup = false;
 mkdirSync(join(root, "agent"));
 const consumerPath = join(root, "consumer.ts");
 writeFileSync(consumerPath, `export default function(pi) {
  const query = () => { const replies = []; pi.events.emit("pi-subagents:native-child-context:v1", {version:1,respond(value){replies.push(value)}}); return replies[0]; };
  const observations = { factory: query(), start: undefined };
  pi.on("session_start", () => { observations.start = query(); });
  pi.events.on("fixture:observations", (respond) => respond(observations));
 }`);
 process.env.PI_CODING_AGENT_DIR = join(root, "agent");
 process.env.PI_SUBAGENT_EXTENSION_BINDINGS = "parent-fixture";
 process.env.PI_FLEET_CAPABILITY = "parent-pin-fixture";
 const fakePi = {
  ModelRuntime: { create: async () => ({}) }, createEventBus, SettingsManager, DefaultResourceLoader,
  SessionManager: { inMemory: () => ({}) },
  createAgentSession: async ({ resourceLoader }: { resourceLoader: DefaultResourceLoader }) => {
   if (fail) throw new Error("fixture startup failure");
   const id = `child-${++nextId}`;
   const extensions = resourceLoader.getExtensions().extensions;
   const emit = async (event: { type: string }) => { for (const extension of extensions) {
    if (skipNativeStartup && event.type === "session_start" && extension.path === "<inline:pi-subagents:native-child-context>") continue;
    for (const handler of extension.handlers.get(event.type) ?? []) await handler(event, { sessionManager: { getSessionId: () => id } });
   } };
   return { session: { agent: {}, bindExtensions: () => emit({ type: "session_start" }), extensionRunner: { hasHandlers: () => true, emit }, dispose() {}, abort: async () => {}, subscribe() {}, messages: [], sessionId: id } };
  },
 } as unknown as PiCodingAgentModule;
 const factory = createDefaultChildSessionFactory({ loadPiCodingAgent: async () => fakePi });
 const launch = (host: "parent" | "runner", marker: string): ChildSessionLaunch => ({
  cwd: root, storage: { kind: "memory" }, extensionPaths: [consumerPath], ambientExtensions: false, noSkills: true, noContextFiles: true,
  runtime: { depth: 1, fanoutChild: false, fast: false, waitTool: { enabled: false }, parentSessionId: "parent", runId: marker, childIndex: 0 },
  nativeChildContext: { host, extensionBindings: { "fixture/1": { marker } } },
  processEnv: { PI_SUBAGENT_EXTENSION_BINDINGS: marker }, restoreProcessEnv: true,
  hooks: [{ name: "consumer", factory(pi) { apis.push(pi); try { factories.push(getNativeChildContext(pi)); } catch { factories.push("unavailable"); } pi.on("session_start", () => { starts.push(getNativeChildContext(pi)); }); } }],
 });
 try {
  const [a, b] = await Promise.all([factory.create(launch("parent", "a")), factory.create(launch("runner", "b"))]);
  assert.deepEqual(factories, ["unavailable", "unavailable"]);
  const observations: any[] = [];
  for (const api of apis) api.events.emit("fixture:observations", (value: unknown) => observations.push(value));
  assert.equal(observations.length, 2);
  assert.ok(observations.every(value => value.factory?.kind === "native-child-unavailable" && value.start?.kind === "native-child"));
  assert.deepEqual(starts.map((value: any) => [value.host, value.runId]), [["parent", "a"], ["runner", "b"]]);
  assert.equal(getNativeChildContext(bus()), undefined);
  assert.equal(process.env.PI_SUBAGENT_EXTENSION_BINDINGS, "parent-fixture");
  assert.equal(process.env.PI_FLEET_CAPABILITY, "parent-pin-fixture");
  const snapshot = getNativeChildContext(apis[0]!)!;
  assert.ok(Object.isFrozen(snapshot)); assert.ok(Object.isFrozen(snapshot.extensionBindings));
  assert.throws(() => { (snapshot.extensionBindings!["fixture/1"] as any).marker = "changed"; });
  assert.equal(getNativeChildContext(apis[1]!)?.runId, "b");
  await a.dispose();
  assert.equal(getNativeChildContext(apis[0]!), undefined);
  assert.equal(getNativeChildContext(apis[1]!)?.runId, "b");
  await b.dispose();
  skipNativeStartup = true;
  await assert.rejects(() => factory.create(launch("parent", "provider-failure")), /Native child context (did not start|is mandatory but unavailable)/);
  assert.equal(process.env.PI_SUBAGENT_EXTENSION_BINDINGS, "parent-fixture");
  skipNativeStartup = false;
  fail = true;
  await assert.rejects(() => factory.create(launch("parent", "failure")), /fixture startup failure/);
  assert.equal(process.env.PI_SUBAGENT_EXTENSION_BINDINGS, "parent-fixture");
 } finally {
  await factory.dispose();
  for (const [name, value] of [["PI_CODING_AGENT_DIR", oldAgentDir], ["PI_SUBAGENT_EXTENSION_BINDINGS", oldBinding], ["PI_FLEET_CAPABILITY", oldFleet]]) { if (value === undefined) delete process.env[name!]; else process.env[name!] = value; }
  rmSync(root, { recursive: true, force: true });
 }
});
