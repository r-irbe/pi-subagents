import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ResourceLoader } from "@earendil-works/pi-coding-agent";
import { NATIVE_CHILD_CONTEXT_QUERY, type NativeChildContext, type NativeChildContextQuery } from "../../api/native-child-context.ts";
import { normalizeExtensionBindings, type ExtensionBindings } from "./extension-bindings.ts";
import type { ChildRuntimeConfig } from "./child-runtime-config.ts";

type HostEventBus = Pick<ExtensionAPI["events"], "on" | "emit">;

/** Host-owned lifetime. The bus must be fresh for this child, never the parent's bus. */
export function nativeChildContextExtension(config: ChildRuntimeConfig, host: "parent" | "runner", bindings: ExtensionBindings | undefined, eventBus: HostEventBus) {
	const extensionBindings = normalizeExtensionBindings(bindings)?.value;
	const identity = Object.freeze({
		...(config.parentSessionId ? { parentSessionId: config.parentSessionId } : {}),
		...(config.runId ? { runId: config.runId } : {}),
		...(config.childIndex !== undefined ? { childIndex: config.childIndex } : {}),
	});
	let generation = 0;
	let disposed = false;
	let activeContext: NativeChildContext | undefined;
	// Deliberately NOT pi.events.on: SDK runtime invalidation must not remove this marker.
	const unsubscribe = eventBus.on(NATIVE_CHILD_CONTEXT_QUERY, (payload: unknown) => {
		if (!payload || typeof payload !== "object") return;
		const query = payload as NativeChildContextQuery;
		if (query.version === 1 && typeof query.respond === "function") query.respond(activeContext ?? Object.freeze({ version: 1, kind: "native-child-unavailable", generation }));
	});
	return {
		name: "pi-subagents:native-child-context",
		eventBus,
		beginReload() { generation++; activeContext = undefined; },
		unavailable() { activeContext = undefined; },
		dispose() { disposed = true; activeContext = undefined; unsubscribe(); },
		assertActive(sessionId: string) {
			if (!activeContext || activeContext.sessionId !== sessionId) throw new Error("Native child context did not start for this session");
		},
		factory(pi: ExtensionAPI) {
			const adapterGeneration = generation;
			const lifecycleId = randomUUID();
			let context: NativeChildContext | undefined;
			let started = false;
			pi.on("session_start", (_event, ctx) => {
				if (disposed || adapterGeneration !== generation) return;
				// Session replacement without a new adapter is a denial, never reused authority.
				if (started) { activeContext = undefined; return; }
				started = true;
				context = Object.freeze({ version: 1, kind: "native-child", host, generation,
					sessionId: ctx.sessionManager.getSessionId(), lifecycleId, ...identity,
					...(extensionBindings !== undefined ? { extensionBindings } : {}),
				});
				activeContext = context;
			});
			pi.on("session_shutdown", () => {
				if (adapterGeneration === generation && activeContext === context) activeContext = undefined;
			});
		},
	};
}

/** Public ResourceLoader composition; methods execute on their original receiver. */
export function childContextResourceLoader(delegate: ResourceLoader, controller: Pick<ReturnType<typeof nativeChildContextExtension>, "beginReload"> | undefined, validate: () => void): ResourceLoader {
	return new Proxy(delegate, {
		get(target, key) {
			if (key === "reload") return async (...args: Parameters<ResourceLoader["reload"]>) => {
				controller?.beginReload();
				await target.reload(...args);
				validate();
			};
			const value: unknown = Reflect.get(target, key, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}
