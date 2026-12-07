import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { normalizeExtensionBindings, type ExtensionBindings } from "../runs/shared/extension-bindings.ts";

export const NATIVE_CHILD_CONTEXT_QUERY = "pi-subagents:native-child-context:v1";
export interface NativeChildContext {
	readonly version: 1;
	readonly kind: "native-child";
	readonly host: "parent" | "runner";
	readonly sessionId: string;
	readonly lifecycleId: string;
	readonly generation: number;
	readonly parentSessionId?: string;
	readonly runId?: string;
	readonly childIndex?: number;
	readonly extensionBindings?: ExtensionBindings;
}
export interface NativeChildContextUnavailable {
	readonly version: 1;
	readonly kind: "native-child-unavailable";
	readonly generation: number;
}
export type NativeChildContextResponse = NativeChildContext | NativeChildContextUnavailable;
export interface NativeChildContextQuery {
	readonly version: 1;
	readonly respond: (context: unknown) => void;
}

function freeze(value: unknown): void {
	if (value && typeof value === "object") {
		for (const child of Object.values(value)) freeze(child);
		Object.freeze(value);
	}
}

/** Validate and copy a reply. This protocol assumes trusted in-process participants. */
function snapshotNativeChildContext(value: unknown): NativeChildContext {
	if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) throw new Error("Malformed native child context");
	const descriptors = Object.getOwnPropertyDescriptors(value);
	const allowed = ["version", "kind", "host", "sessionId", "lifecycleId", "generation", "parentSessionId", "runId", "childIndex", "extensionBindings"];
	if (Reflect.ownKeys(value).some(key => typeof key !== "string" || !allowed.includes(key) || !descriptors[key]?.enumerable || !("value" in descriptors[key]!))) throw new Error("Malformed native child context fields");
	const input = value as Record<string, unknown>;
	const validId = (id: unknown) => typeof id === "string" && id.length > 0 && id.length <= 4096 && !id.includes("\0");
	if (input.version !== 1 || !Number.isSafeInteger(input.generation) || (input.generation as number) < 0 || input.kind !== "native-child" || !["parent", "runner"].includes(input.host as string) || !validId(input.sessionId) || !validId(input.lifecycleId)
		|| (input.parentSessionId !== undefined && !validId(input.parentSessionId)) || (input.runId !== undefined && !validId(input.runId))
		|| (input.childIndex !== undefined && (!Number.isSafeInteger(input.childIndex) || (input.childIndex as number) < 0))) throw new Error("Malformed native child context identity");
	const bindings = normalizeExtensionBindings(input.extensionBindings);
	const snapshot = { ...input, ...(bindings === undefined ? {} : { extensionBindings: bindings.value }) } as unknown as NativeChildContext;
	freeze(snapshot);
	return snapshot;
}

/** Query in session_start or later, not a configured factory. Absent outside native lifecycle.
 * Not authentication against hostile loaded extensions; multiple responders fail closed. */
export function getNativeChildContext(pi: Pick<ExtensionAPI, "events">): NativeChildContext | undefined {
	const responses: unknown[] = [];
	pi.events.emit(NATIVE_CHILD_CONTEXT_QUERY, Object.freeze({ version: 1, respond: (context: unknown) => { responses.push(context); } } satisfies NativeChildContextQuery));
	if (responses.length === 0) return undefined;
	if (responses.length !== 1) throw new Error("Multiple native child context responders");
	const response = responses[0];
	if (response && typeof response === "object" && Object.getOwnPropertyDescriptor(response, "kind")?.value === "native-child-unavailable") throw new Error("Native child context is mandatory but unavailable");
	return snapshotNativeChildContext(response);
}
