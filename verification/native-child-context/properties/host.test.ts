// Host properties: the real `nativeChildContextExtension` refines the Lean model in
// ../lean/NativeChildContext/Host.lean (NCC-1..NCC-10 in ../SPEC.md).
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { nativeChildContextExtension } from "../../../src/runs/shared/native-child-context.ts";
import { NATIVE_CHILD_CONTEXT_QUERY } from "../../../src/api/native-child-context.ts";
import type { ChildRuntimeConfig } from "../../../src/runs/shared/child-runtime-config.ts";

const numRuns = Number(process.env.FC_NUM_RUNS ?? 1000);

// TypeScript port of `step` and `query` from Host.lean. Keep it line-for-line with the Lean model.
interface Ctx { gen: number; sessionId: string; lifecycleId: number }
interface Adapter { gen: number; started: boolean; ctx: Ctx | undefined }
interface ModelState { gen: number; disposed: boolean; active: Ctx | undefined; adapters: Adapter[] }
type ModelResponse = { kind: "active"; ctx: Ctx } | { kind: "unavailable"; gen: number } | undefined;

function modelQuery(s: ModelState): ModelResponse {
	if (s.disposed) return undefined;
	return s.active ? { kind: "active", ctx: s.active } : { kind: "unavailable", gen: s.gen };
}

type Command =
	| { type: "beginReload" }
	| { type: "unavailable" }
	| { type: "dispose" }
	| { type: "factory" }
	| { type: "sessionStart"; adapter: number; sessionId: string }
	| { type: "sessionShutdown"; adapter: number }
	| { type: "query" };

function modelStep(s: ModelState, c: Command): void {
	switch (c.type) {
		case "beginReload": s.gen += 1; s.active = undefined; return;
		case "unavailable": s.active = undefined; return;
		case "dispose": s.disposed = true; s.active = undefined; return;
		case "factory": s.adapters.push({ gen: s.gen, started: false, ctx: undefined }); return;
		case "sessionStart": {
			const ad = s.adapters[c.adapter];
			if (!ad || s.disposed || ad.gen !== s.gen) return;
			if (ad.started) { s.active = undefined; return; }
			const ctx = { gen: s.gen, sessionId: c.sessionId, lifecycleId: c.adapter };
			ad.started = true; ad.ctx = ctx; s.active = ctx;
			return;
		}
		case "sessionShutdown": {
			const ad = s.adapters[c.adapter];
			if (ad && ad.gen === s.gen && s.active === ad.ctx) s.active = undefined;
			return;
		}
		case "query": return;
	}
}

function bus() {
	const handlers = new Map<string, Set<(data: unknown) => void>>();
	return {
		emit(name: string, data: unknown) { for (const fn of handlers.get(name) ?? []) fn(data); },
		on(name: string, fn: (data: unknown) => void) {
			if (!handlers.has(name)) handlers.set(name, new Set());
			handlers.get(name)!.add(fn);
			return () => { handlers.get(name)!.delete(fn); };
		},
	};
}

const config = { depth: 1, fanoutChild: false, fast: false, waitTool: { enabled: false } } as unknown as ChildRuntimeConfig;

/** Runs the commands against the real host and the model, checking every query answer. */
function runAgainstModel(commands: Command[]): void {
	const events = bus();
	const host = nativeChildContextExtension(config, "parent", undefined, events);
	const adapters: Array<{ start(id: string): void; stop(): void }> = [];
	const model: ModelState = { gen: 0, disposed: false, active: undefined, adapters: [] };
	// Model adapter index -> real lifecycleId, learned on first activation; must be unique per adapter.
	const lifecycleIds = new Map<number, string>();
	const query = () => {
		const replies: unknown[] = [];
		events.emit(NATIVE_CHILD_CONTEXT_QUERY, { version: 1, respond: (r: unknown) => { replies.push(r); } });
		return replies;
	};
	for (const command of commands) {
		modelStep(model, command);
		switch (command.type) {
			case "beginReload": host.beginReload(); break;
			case "unavailable": host.unavailable(); break;
			case "dispose": host.dispose(); break;
			case "factory": {
				const handlers = new Map<string, (...args: unknown[]) => void>();
				host.factory({ on(name: string, fn: (...args: unknown[]) => void) { handlers.set(name, fn); } } as unknown as ExtensionAPI);
				adapters.push({
					start: (id) => handlers.get("session_start")!({}, { sessionManager: { getSessionId: () => id } }),
					stop: () => handlers.get("session_shutdown")!(),
				});
				break;
			}
			case "sessionStart": adapters[command.adapter]?.start(command.sessionId); break;
			case "sessionShutdown": adapters[command.adapter]?.stop(); break;
			case "query": break;
		}
		const replies = query();
		const expected = modelQuery(model);
		if (expected === undefined) { assert.equal(replies.length, 0, "NCC-8: a disposed host must not answer"); continue; }
		assert.equal(replies.length, 1, "NCC-1: a live host answers exactly once");
		const reply = replies[0] as Record<string, unknown>;
		assert.equal(Object.isFrozen(reply), true);
		if (expected.kind === "unavailable") {
			assert.deepEqual(reply, { version: 1, kind: "native-child-unavailable", generation: expected.gen });
			continue;
		}
		assert.equal(reply.kind, "native-child");
		assert.equal(reply.version, 1);
		assert.equal(reply.host, "parent");
		assert.equal(reply.generation, expected.ctx.gen, "NCC-2: active context carries the current generation");
		assert.equal(reply.sessionId, expected.ctx.sessionId);
		const known = lifecycleIds.get(expected.ctx.lifecycleId);
		if (known === undefined) {
			assert.equal([...lifecycleIds.values()].includes(reply.lifecycleId as string), false, "lifecycleId is fresh per adapter");
			lifecycleIds.set(expected.ctx.lifecycleId, reply.lifecycleId as string);
		} else assert.equal(reply.lifecycleId, known, "NCC-9: the context belongs to the adapter that started");
	}
}

const commandArb: fc.Arbitrary<Command> = fc.oneof(
	{ weight: 2, arbitrary: fc.constant({ type: "beginReload" } as const) },
	{ weight: 1, arbitrary: fc.constant({ type: "unavailable" } as const) },
	{ weight: 1, arbitrary: fc.constant({ type: "dispose" } as const) },
	{ weight: 3, arbitrary: fc.constant({ type: "factory" } as const) },
	{ weight: 5, arbitrary: fc.record({ type: fc.constant("sessionStart" as const), adapter: fc.nat({ max: 6 }), sessionId: fc.constantFrom("s1", "s2", "s3") }) },
	{ weight: 2, arbitrary: fc.record({ type: fc.constant("sessionShutdown" as const), adapter: fc.nat({ max: 6 }) }) },
	{ weight: 1, arbitrary: fc.constant({ type: "query" } as const) },
);

test("NCC-1..10: the host answers every query as the Lean model does", () => {
	fc.assert(fc.property(fc.array(commandArb, { maxLength: 40 }), (commands) => { runAgainstModel(commands); }), { numRuns });
});

test("NCC-1a: payloads that are not a version-1 query with respond get no answer", () => {
	const events = bus();
	const host = nativeChildContextExtension(config, "runner", undefined, events);
	fc.assert(fc.property(fc.anything(), fc.anything(), (version, extra) => {
		let answered = 0;
		const respond = () => { answered += 1; };
		for (const payload of [version, { version, respond }, { version: 1, respond: extra }]) {
			const isQuery = !!payload && typeof payload === "object" && (payload as { version?: unknown }).version === 1
				&& typeof (payload as { respond?: unknown }).respond === "function";
			answered = 0;
			events.emit(NATIVE_CHILD_CONTEXT_QUERY, payload);
			if (!isQuery) assert.equal(answered, 0);
		}
	}), { numRuns });
	host.dispose();
});

test("NCC-4: after a reload, no earlier adapter can ever activate", () => {
	fc.assert(fc.property(fc.array(commandArb, { maxLength: 20 }), fc.array(fc.constantFrom("s1", "s2"), { maxLength: 5 }), (prefix, ids) => {
		const events = bus();
		const host = nativeChildContextExtension(config, "parent", undefined, events);
		const starts: Array<(id: string) => void> = [];
		for (const command of prefix) if (command.type === "factory") {
			const handlers = new Map<string, (...args: unknown[]) => void>();
			host.factory({ on(name: string, fn: (...args: unknown[]) => void) { handlers.set(name, fn); } } as unknown as ExtensionAPI);
			starts.push((id) => handlers.get("session_start")!({}, { sessionManager: { getSessionId: () => id } }));
		}
		host.beginReload();
		for (const start of starts) for (const id of ids) start(id);
		const replies: unknown[] = [];
		events.emit(NATIVE_CHILD_CONTEXT_QUERY, { version: 1, respond: (r: unknown) => { replies.push(r); } });
		assert.deepEqual(replies, [{ version: 1, kind: "native-child-unavailable", generation: 1 }]);
	}), { numRuns });
});
