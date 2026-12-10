// Loader composition properties: `childContextResourceLoader` (LDR-1..LDR-3 in ../SPEC.md).
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { ResourceLoader } from "@earendil-works/pi-coding-agent";
import { childContextResourceLoader } from "../../../src/runs/shared/native-child-context.ts";

const numRuns = Number(process.env.FC_NUM_RUNS ?? 1000);

class FakeLoader {
	calls: string[];
	failWith: unknown;
	marker = Symbol("receiver");
	constructor(calls: string[], failWith: unknown) { this.calls = calls; this.failWith = failWith; }
	async reload(...args: unknown[]) {
		this.calls.push(`reload:${JSON.stringify(args)}`);
		if (this.failWith !== undefined) throw this.failWith;
	}
	getExtensions() { return this.marker; }
	value = 42;
}

test("LDR-1/LDR-2: reload runs beginReload, the delegate, then validate; a rejection skips validate", async () => {
	await fc.assert(fc.asyncProperty(
		fc.boolean(), fc.array(fc.jsonValue(), { maxLength: 3 }), fc.option(fc.string(), { nil: undefined }), fc.boolean(),
		async (withController, args, failure, validateThrows) => {
			const calls: string[] = [];
			const delegate = new FakeLoader(calls, failure === undefined ? undefined : new Error(failure));
			const controller = withController ? { beginReload: () => { calls.push("beginReload"); } } : undefined;
			const loader = childContextResourceLoader(delegate as unknown as ResourceLoader, controller, () => {
				calls.push("validate");
				if (validateThrows) throw new Error("validate");
			});
			let error: unknown;
			try { await (loader.reload as (...a: unknown[]) => Promise<void>)(...args); } catch (e) { error = e; }
			const expected = [...(withController ? ["beginReload"] : []), `reload:${JSON.stringify(args)}`];
			if (failure !== undefined) {
				assert.deepEqual(calls, expected);
				assert.equal(error, delegate.failWith, "the delegate's rejection passes through unchanged");
			} else {
				assert.deepEqual(calls, [...expected, "validate"]);
				if (validateThrows) assert.match(String(error), /validate/);
				else assert.equal(error, undefined);
			}
		}), { numRuns });
});

test("LDR-3: every other member comes from the delegate, with methods bound to it", () => {
	const delegate = new FakeLoader([], undefined);
	const loader = childContextResourceLoader(delegate as unknown as ResourceLoader, undefined, () => {});
	const getExtensions = (loader as unknown as FakeLoader).getExtensions;
	assert.equal(getExtensions(), delegate.marker, "detached call still runs on the delegate");
	assert.equal((loader as unknown as FakeLoader).value, 42);
});
