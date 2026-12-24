# Conform

`@clockwork-kitten/conform` is an independent, compiled Node ESM scaffold.
It **does not produce a repository verdict**. There is no supported bundle,
lock resolver, contract rule set, aggregate `ConformResult`, renderer or writer
in this prerelease. Do not use it as an adopter CI gate.

## API boundary

Import `run` and `checkRepositoryContracts` from `@clockwork-kitten/conform`.
`run(options: RunOptions): Promise<RunPartials>` takes a caller-prepared
static snapshot:

- `lock` is an explicit Crux `PolicyLock`; `effectivePolicy` contains the
  resolved policy, profile, effective hash and any baseline, exceptions and
  repository policy. No discovery, unlocked fallback or policy resolution.
- `environment`, `repository`, `scope` and `runId` describe the same snapshot
  for both engines. `documentation` supplies Canon's repository root, paths
  and lint settings; `code` supplies Crucible's classified files and observed
  engine integrity. See [the consumer fixture](test/consumer.mjs) for the shape.
- `checkRepositoryContracts` checks the presence of the explicit inputs and
  agreement of the declared hash and profile. It returns `status: "not-implemented"`
  for the reserved layout, presence and wiring checks. This is not lock or
  installation verification.
- `run` calls Canon's `checkDocumentation` and Crucible's `checkCode` via
  their public roots. It returns `{ contracts, canon, crucible }` with both
  partials unchanged, including failed classifications, findings, fingerprints
  and dispositions. Engine exceptions propagate. No rules or suppression
  semantics are implemented here.

## Clean break

`conform --help` lists the reserved forms:

```text
conform check --profile static|executing|full --base <sha> --format json|human|agent|github
conform fix --profile <named>
conform sync
conform compare --previous <result>
conform lock
conform baseline create|migrate|shrink
conform exceptions report --as-of YYYY-MM-DD
```

Only help succeeds. Reserved operations exit 2 with `not-implemented` and
perform no work. Unknown or legacy inputs exit 2 with migration guidance.
There are no command, rule-ID or suppression aliases or compatibility modes.
Keep existing adopters pinned until a supported bundle is available; then
replace old scripts explicitly and migrate rule and suppression records using
the Crux disposition ledger. Do not redirect old checks to this scaffold.

## Reproduce

Use Node 24 or 26 on Linux or macOS with npm. No Bun runtime, Windows or
workspace support is claimed. These are scaffold checks, not bundle certification.

CI runs the Linux versions in parallel. The single `check (macos-latest)` job
runs Node 24 then 26 in separate checkouts with independent npm caches. After
both checkouts succeed, a Node 24 failure does not suppress Node 26. Both
version checks must succeed; inspect the named steps for individual results.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm ls @clockwork-kitten/crux
npm run check
```

The runtime dependencies are exactly `@clockwork-kitten/canon@0.2.0-alpha.1`,
`@clockwork-kitten/crucible@0.1.0-alpha.1` and one
`@clockwork-kitten/crux@0.1.0-alpha.3`. `package-lock.json` pins registry
artifacts and integrity for reproducibility; it is not a policy lock.

The check type-checks, compiles, verifies dependencies, packs the distribution
and installs the tarball offline in a temporary consumer using the frozen
transitive graph and npm cache from `npm ci`. It verifies ESM, declarations,
the installed bin, shared Crux resolution and whole-result parity against
direct engine calls. Fixture `scaffold-v1` (revision `a` repeated 40 times)
uses the synthetic bundle ID `scaffold-negative-v1` and deliberately invalid
input digest. Expected `(completion, classification, findings)`:
Canon `(integrity-failure, fail, 1)`; Crucible `(compatibility-failure, fail, 0)`.
These are negative test expectations, not a compatibility claim.

## Inspect stale CI (report only)

From a trusted checkout with authenticated `gh`, run
`node scripts/ci-supersession.mjs refs/heads/main` or pass an open PR number
instead. This local tool uses GET only. It compares the head before and after
reading Conform scaffold runs and orders them by workflow run number, not
delivery time. A newer run with incomplete identity blocks the report unless
another field proves it belongs to a different scope.
Push matching relies on `check.yml` accepting only main branch
pushes, never tags. Revisit that assumption if triggers or callers change.

`stale` lists active first-attempt run IDs on older, different revisions in
that scope. Retries are never candidates. Check `reason`: a refusal or API
error is not a clean bill of health. No snapshot can atomically protect newer
pending or running work, so there is no cancellation or concurrency group.
No runner savings are claimed. On discrepancies, retain run links and escalate
to maintainers; stop using or revert the diagnostic without changing CI gates.
