# Native child context (unreleased API)

`pi-subagents/native-child-context` exports `getNativeChildContext(pi)`,
`NATIVE_CHILD_CONTEXT_QUERY`, `NativeChildContext`, `NativeChildContextUnavailable`,
`NativeChildContextResponse` and `NativeChildContextQuery`. This source line targets
Pi >=1.2.0. An isolated supported dependency graph and independent acceptance are
still required; installed mixed graphs are not supported by this change.

```ts
import { getNativeChildContext } from "pi-subagents/native-child-context";

export default function (pi) {
  pi.on("session_start", (_event, ctx) => {
    const child = getNativeChildContext(pi); // Throws on mandatory-unavailable.
    if (!child) return; // Ordinary root, not a native factory child.
    if (child.sessionId !== ctx.sessionManager.getSessionId()) throw new Error("Foreign child context");
    // Read child.extensionBindings["your-extension/1"], not process.env.
  });
}
```

## Host ownership and runtime activation

Each native factory child owns a fresh explicit event bus and a host controller.
Its immutable launch snapshot contains optional parent/run/child identity and
normalized extension bindings. The persistent ResourceLoader receives that bus;
no parent bus or process-global registry is used. The authoritative synchronous
query listener is registered directly by the host, not through ExtensionAPI.
SDK runtime invalidation therefore does not unregister it.

Before each public loader reload, a composing loader advances `generation` and
marks context unavailable, then delegates with original method receivers. Required
extension load errors and presence are checked on every reload, before runtime
construction. Failed reload retains mandatory denial. Required extension lifecycle
errors also clear readiness through the persistent session error listener. Missing
replacement providers cannot erase the host marker after launch environment
restoration. The inline adapter only activates its captured current generation
from actual SDK `session_start` session identity. Old-generation callbacks do not
activate or clear replacement state. A second startup on the same adapter is denied;
session replacement requires a fresh factory/adapter, not recycled authority.

Final child disposal unregisters the host listener after runtime teardown. Initial
factory failure cleans it up. Shutdown without final host disposal leaves explicit
unavailable, never ordinary-root absence. Retained resumes remain subject to existing
rejection of new `extensionBindings` overrides; a new native launch has new context.

An active immutable defensive snapshot has exactly:

- `version: 1`, `kind: "native-child"`, `host: "parent" | "runner"`.
- `sessionId`: actual started SDK session UUID, never an environment/path inference.
- `lifecycleId`: fresh nonsecret UUID per adapter; not a credential.
- `generation`: host-owned nonnegative integer advanced before loader reload.
- Optional `parentSessionId`, `runId`, `childIndex`: explicit launcher identity.
- Optional `extensionBindings`: normalized launch snapshot. Descendants receive only
  their own launch bindings, never ambient inherited authority.

Before startup or after readiness loss, the host responds synchronously with
`{ version: 1, kind: "native-child-unavailable", generation }`. The query helper throws
rather than returning undefined. Configured factories can encounter this response
before inline activation and must defer their active query until startup. The native
adapter is ordered before other startup handlers. Consumers must query before each
sensitive operation, comparing actual session, lifecycle and generation with their
startup snapshot. Cached objects are not proof of liveness.

## Independently installed consumers

Consumers without Node resolution to this package can emit
`pi-subagents:native-child-context:v1` on public `pi.events` with
`{ version: 1, respond(context: unknown): void }`. Replies must arrive before emit
returns. Zero replies means ordinary absence only on non-native hosts; a native host
always responds active or mandatory-unavailable until final disposal. Reject multiple
replies (even equal), unavailable, unknown versions, malformed fields, invalid binding
JSON, foreign session identity and changed lifecycle/generation. No public provider
registration API is exported. Required consumers must separately be enforced as
required-child extensions; a marker cannot protect tools when the guard is absent.

## Trusted-host boundary and validation gate

All host, SDK, launcher and extension code is trusted. This is lifecycle routing,
not authentication, unforgeability, an OS sandbox or root-secret isolation. A hostile
same-process participant can forge replies or bypass hooks. Environment is launch
configuration transport only; copied flags, PID or binding JSON do not install a host
controller. Same-user shell access and verifier/root-key reachability are separate
operator/OS concerns. External runners have no native provider.

Fixture-only real-SDK reload tests exercise host denial and required guard load/startup
failure without model/auth initialization. They do not certify deployment, all SDK
session-replacement routes, actual bridge verifier integration, or a supported installed
graph. If failed reload leaves usable unguarded tools in a supported integration,
stop: a core host-owned lifecycle admission API is required, not telemetry-only safety.
