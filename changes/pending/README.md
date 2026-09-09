# Pending — deferred implementation work

Local backlog of work punted while running krug-flow. **Pending/deferral items only** — decisions live
in proposals and review-thread punts live in GitHub issues (`/kreview`). `/kdefer` and `/kgrill` add entries here; `/kcluster` reads `open` entries; a proposal's
`Resolves:` line names ids and `/kclose` resolves + archives them.

## Layout

One file per entry. The filename leads with the id and can carry a readable title slug:
`changes/pending/<id>-<slug>.md` for a hand-named fragment, `changes/pending/<id>.md` for a
machine-minted one. The id is the identity; the slug is presentation, so never build a fragment's
path by hand — ask `krug pending-ls --path <id>` for it. Readers glob `*.md` (non-recursive —
`archive/` is never matched) and keep the entries whose `**Status:**` is `open`. There is no single
rollup file: the directory _is_ the index.

## IDs

All entries use content-addressed `L-<hash8>` ids — `L-` + first 8 hex of a `sha256` over normalized
text — so the same item minted from any worktree lands the same file, eliminating the sequential-counter
collision at `/kmerge` (the manual and auto schemes are domain-separated so they can't clash; an 8-hex
space is collision-_resistant_ — birthday collisions are improbable at backlog scale, not impossible):

- **Manual** entries (`/kdefer`, `/kgrill`) are derived from the change origin + task title. Mint with
  `krug pending-mint --origin <change-name> --title "<title>" --track <F|B|C>`. A producer always states
  the track (ADR-0031); omitting `--track` mints an `unstamped` park reason and leaves the classifier's
  guess in the `**Track:**` bullet. These are what proposals reference in
  `Resolves: L-a3f9c2e1`.
- **Auto-deferred** review findings (the `/kclose` review gate) hash `normalized-path + " " + normalized-issue`.
  The line number is excluded, so the same finding re-logged after the file shifts maps to the same id →
  same file → an idempotent no-op (dedup).

Legacy sequential `P<n>` fragments predate this scheme and are left as-is; `Resolves: P3` still resolves them.

## Lifecycle

```
open  ──/kclose (pending-resolve)──▶  resolved + archived
changes/pending/<id>[-<slug>].md   →  changes/pending/archive/<id>[-<slug>].md
```

`/kclose` flips `**Status:**` to `resolved (<YYYY-MM-DD>, change <name>)` and `git mv`s the fragment into
`archive/` in one step, so resolved entries leave the open backlog automatically.

## Entry format

```
### <id> — <short title>

- **Status:** open
- **Track:** <F|B|C — your judgment at deferral time; authoritative>
- **Logged:** <YYYY-MM-DD> · **Origin:** <change-name> | ad-hoc · **Source:** manual | auto
- **Why:** <one line — why it was deferred>
- **Context:** <files / area / link>
- **Proof:** → test: <pattern>    (optional, repeatable — binds this entry to a specific test at /kclose; → keeps: for an invariant)
<!-- krug-route: stamp=<X|none> inferred=<Y> conf=<n.nn> -->
```

The optional `**Proof:**` line (written by `/kdefer --test`) makes `/kclose`'s pending proof bind the
entry to that exact test (proveF-style) instead of a fuzzy keyword match. Omit it when there's no test
to name. Required when the runner emits no per-file test name (TAP). The line **repeats**: an entry
carrying one bullet per acceptance criterion binds every one of them, and closes only when they all
bind (`scripts/core/pending-parse.ts:127`).
