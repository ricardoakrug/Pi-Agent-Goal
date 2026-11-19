# Widen the Pi peer range to the 1.x line

## Problem

package.json peerDependencies pin @earendil-works/pi-coding-agent and pi-tui to >=0.85.0 <0.86.0, but the operator runs Pi 1.5.2; widen the range and the dev dependencies so the declared support matches the runtime.

## Done when

No test names this yet: a version-range edit has no behavior red; smoke runs prove it

+++ Agent packet

```krug
id: L-9eabc519
status: resolved (2026-11-19, change c-7d60b9ddb2ea5bed7692984e-goal-auto-continue)
track: C
logged: 2026-11-19
origin: c-7d60b9ddb2ea5bed7692984e-goal-auto-continue
source: auto
why: package.json peerDependencies pin @earendil-works/pi-coding-agent and pi-tui to >=0.85.0 <0.86.0, but the operator runs Pi 1.5.2; widen the range and the dev dependencies so the declared support matches the runtime.
context: package.json, tests/smoke-pi.mjs, tests/package-smoke.mjs
no_proof: a version-range edit has no behavior red; smoke runs prove it
fixed: 2026-11-19 · Resolves trailer
mint_route: stamp=C inferred=B conf=0.00
```

+++
