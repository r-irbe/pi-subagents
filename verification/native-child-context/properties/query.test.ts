// Consumer query properties: `getNativeChildContext` (QRY-1..QRY-5 in ../SPEC.md).
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { getNativeChildContext, NATIVE_CHILD_CONTEXT_QUERY } from "../../../src/api/native-child-context.ts";

const numRuns = Number(process.env.FC_NUM_RUNS ?? 1000);

/** A fake `pi.events` whose responders reply with the given values, in order. */
function responders(replies: unknown[]) {
	return {
		events: {
			emit(name: string, data: unknown) {
				if (name !== NATIVE_CHILD_CONTEXT_QUERY) return;
				for (const reply of replies) (data as { respond(r: unknown): void }).respond(reply);
			},
			on() { return () => {}; },
		},
	} as unknown as Parameters<typeof getNativeChildContext>[0];
}

const id = fc.string({ minLength: 1, maxLength: 64 }).filter((s) => !s.includes("\0"));
const bindingNamespace = fc.tuple(fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._-]{0,8}$/), fc.integer({ min: 1, max: 999 })).map(([n, v]) => `${n}/${v}`);
const bindingJson = fc.jsonValue({ maxDepth: 3 }).filter((v) => !Object.is(v, -0));
const validContext = fc.record({
	version: fc.constant(1 as const),
	kind: fc.constant("native-child" as const),
	host: fc.constantFrom("parent" as const, "runner" as const),
	sessionId: id,
	lifecycleId: id,
	generation: fc.nat(),
	parentSessionId: id,
	runId: id,
	childIndex: fc.nat(),
	extensionBindings: fc.dictionary(bindingNamespace, bindingJson, { maxKeys: 4 }),
}, { requiredKeys: ["version", "kind", "host", "sessionId", "lifecycleId", "generation"] })
	// fast-check may build null-prototype records; a reply must be a plain object (QRY-4).
	.map((ctx) => ({ ...ctx }));

/** Independent statement of a valid identity, written from SPEC.md QRY-4, not from the source. */
function validIdentity(value: unknown): boolean {
	if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return false;
	const allowed = new Set(["version", "kind", "host", "sessionId", "lifecycleId", "generation", "parentSessionId", "runId", "childIndex", "extensionBindings"]);
	for (const key of Reflect.ownKeys(value)) {
		const d = Object.getOwnPropertyDescriptor(value, key);
		if (typeof key !== "string" || !allowed.has(key) || !d?.enumerable || !("value" in d)) return false;
	}
	const v = value as Record<string, unknown>;
	const okId = (x: unknown) => typeof x === "string" && x.length > 0 && x.length <= 4096 && !x.includes("\0");
	const okNat = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0;
	return v.version === 1 && v.kind === "native-child" && (v.host === "parent" || v.host === "runner")
		&& okId(v.sessionId) && okId(v.lifecycleId) && okNat(v.generation)
		&& (v.parentSessionId === undefined || okId(v.parentSessionId))
		&& (v.runId === undefined || okId(v.runId))
		&& (v.childIndex === undefined || okNat(v.childIndex));
}

function deeplyFrozen(value: unknown): boolean {
	if (!value || typeof value !== "object") return true;
	return Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
}

test("QRY-1: no responder means ordinary absence", () => {
	assert.equal(getNativeChildContext(responders([])), undefined);
});

test("QRY-2: two or more replies always throw, even equal ones", () => {
	fc.assert(fc.property(fc.array(fc.oneof(validContext, fc.anything()), { minLength: 2, maxLength: 5 }), (replies) => {
		assert.throws(() => getNativeChildContext(responders(replies)), /Multiple native child context responders/);
	}), { numRuns });
	fc.assert(fc.property(validContext, (ctx) => {
		assert.throws(() => getNativeChildContext(responders([ctx, ctx])), /Multiple/);
	}), { numRuns });
});

test("QRY-3: an unavailable reply throws mandatory-unavailable", () => {
	fc.assert(fc.property(fc.nat(), (generation) => {
		assert.throws(() => getNativeChildContext(responders([{ version: 1, kind: "native-child-unavailable", generation }])), /mandatory but unavailable/);
	}), { numRuns });
});

test("QRY-5: a valid reply comes back as a deeply frozen, equal copy", () => {
	fc.assert(fc.property(validContext, (ctx) => {
		const result = getNativeChildContext(responders([ctx]));
		assert.notEqual(result, ctx);
		assert.deepEqual(JSON.parse(JSON.stringify(result)), JSON.parse(JSON.stringify(ctx)));
		assert.equal(deeplyFrozen(result), true);
	}), { numRuns });
});

test("QRY-4: any single reply is either rejected or a valid identity", () => {
	const reply = fc.oneof(
		fc.anything(),
		// One field of a valid context replaced by an arbitrary value, or one extra key added.
		fc.tuple(validContext, fc.constantFrom("version", "kind", "host", "sessionId", "lifecycleId", "generation", "parentSessionId", "runId", "childIndex", "extra"), fc.anything())
			.map(([ctx, key, value]) => ({ ...ctx, [key]: value })),
	);
	fc.assert(fc.property(reply, (value) => {
		let result: unknown;
		try { result = getNativeChildContext(responders([value])); } catch { return; }
		assert.equal(validIdentity(value), true, "accepted a reply that is not a valid identity");
		assert.equal(deeplyFrozen(result), true);
	}), { numRuns });
});
