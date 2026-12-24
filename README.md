# Conform

`@clockwork-kitten/conform` is a compiled Node ESM orchestrator. This
prerelease verifies installation and policy inputs but **has no supported
integrated bundle**. It does not produce an aggregate repository verdict.
Do not use it as an adopter CI gate.

## Offline resolution

Read the exact candidate `conform-t0-candidate.1` as JSON at
`@clockwork-kitten/conform/bundles/t0`. The envelope contains `bundle`
and `installed` (per-package content hashes). It is intentionally **not**
a valid Crux bundle yet:

- Conform `2.0.0-alpha.0` lacks a published registry SHA-512 SRI. The
  slot is null. Neither an adopter lockfile nor a local pack digest is a
  trusted catalog pin. Embedding a tarball's own digest inside that same
  tarball requires a release-contract decision.
- With Crux `0.1.0-alpha.3` and `static`, Canon `0.2.0-alpha.1` hashes
  policy **and profile** (`a733a45288b6cf115dc247f76c82a6d2edeb57d74a4bf97ca05915c14d90963c`).
  Crucible `0.1.0-alpha.1` hashes the policy directly
  (`e6de75811d2ab5ddf97715de722ac6445fb73197e6a7de3e43e1a56766d1b220`).
  The engines also bind `repository-config` to different payloads
  (documentation configuration vs glossary additions). Conform never
  issues separate hashes, guesses a config translation or patches an engine.

Until those contracts agree, resolution fails closed and **no usable lock
is written**. The package root exposes:

- `resolveBundle(id?)`: exact shipped metadata only; no ranges, discovery,
  network, caller-supplied bundles or fallback.
- `verifyInstallation(root, environment?)`: compare the observed Node
  runtime and single-package project against the candidate. Examine one
  npm v3 `package-lock.json` or text v1 `bun.lock` as evidence only.
  Require registry tarballs and exact SRI, check installed package names,
  versions, public Crux resolution, and content hashes for the components
  and pinned direct tools. Content hashes cover sorted file names and
  SHA-256 byte digests recursively, excluding `node_modules`; for Conform
  they cover `dist` plus a separate manifest hash. Reject nested or aliased
  Crux, linked packages, patch/override declarations, alternate locks and
  project registry config. Only a flat component layout is considered.
- `await resolveEffectivePolicy(root)`: validate Crux's `existing-behavior`
  policy, static TypeScript package profile, optional `.conform/policy.jsonc`
  (repository policy including severity overrides) and optional
  `.conform/exceptions.json` ledger. Hash parsed inputs with RFC 8785 and
  SHA-256; sort input records by logical ID. Baselines, results and derived
  context are not policy inputs. Reject differing engine hash contracts.
- `await readLock(root)` verifies strict `.conform/lock.json` against a
  fresh snapshot. Only `await writeLock(root)` or `conform lock` may
  replace it, atomically and only after verification. Commit reviewed locks,
  never hand-edit them. Resolution failures use `ResolutionError` with
  `completionState` `unsupported` or `compatibility-failure`; the lock CLI
  exits 1 with a minimal `fail` diagnostic on stderr, without echoing
  input contents. This is not an aggregate result.

## API boundary

Import `run` and `checkRepositoryContracts` from `@clockwork-kitten/conform`.
`run(options: RunOptions): Promise<RunPartials>` takes a caller-prepared
static snapshot:

- `lock` is an explicit Crux `PolicyLock`; `effectivePolicy` contains the
  resolved policy, profile, effective hash and any baseline, exceptions and
  repository policy. No unlocked fallback.
- `environment`, `repository`, `scope` and `runId` describe the same snapshot
  for both engines. `documentation` supplies Canon's repository root, paths
  and lint settings; `code` supplies Crucible's classified files and observed
  engine integrity. See [the consumer fixture](test/consumer.mjs) for the shape.
- `checkRepositoryContracts` checks the presence of the explicit inputs and
  agreement of the declared hash and profile. It returns `status: "not-implemented"`
  for the reserved layout, presence and wiring checks. This is not lock or
  installation verification.
- `run` first reconciles installation, lock and policy from
  `documentation.repositoryRoot`. Only after all gates agree can it call
  Canon's `checkDocumentation` and Crucible's `checkCode` via
  their public roots. It returns `{ contracts, canon, crucible }` with both
  partials unchanged, including failed classifications, findings, fingerprints
  and dispositions. Partial bundle, policy package or hash disagreement
  rejects the run. Engine exceptions propagate. No rules or suppression
  semantics are implemented here.

## Clean break

`conform --help` lists the command surface:

```text
conform check --profile static|executing|full --base <sha> --format json|human|agent|github
conform fix --profile <named>
conform sync
conform compare --previous <result>
conform lock
conform baseline create|migrate|shrink
conform exceptions report --as-of YYYY-MM-DD
```

Apart from help and lock, reserved operations exit 2 with `not-implemented` and
perform no work. Unknown or legacy inputs exit 2 with migration guidance.
There are no command, rule-ID or suppression aliases or compatibility modes.
Keep existing adopters pinned until a supported bundle is available; then
replace old scripts explicitly and migrate rule and suppression records using
the Crux disposition ledger. Do not redirect old checks to this scaffold.

## Reproduce

Use Node 24 or 26 on Linux or macOS with npm. Bun runtime, Windows and
workspaces are unsupported. Bun lock evidence has synthetic parser tests
only. These are prerelease checks, not release matrix certification.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm ls @clockwork-kitten/crux
npm run fixture
npm run check
```

The ecosystem pins are `@clockwork-kitten/canon@0.2.0-alpha.1`,
`@clockwork-kitten/crucible@0.1.0-alpha.1` and one
`@clockwork-kitten/crux@0.1.0-alpha.3`. `package-lock.json` pins registry
artifacts and integrity for reproducibility; it is not a policy lock.

Regenerate the catalog only from a clean frozen install and clean build
directory; review its diff before committing. The check type-checks,
compiles, verifies dependencies, packs the distribution
and installs the tarball offline in a temporary consumer using the frozen
transitive graph and npm cache from `npm ci`. It verifies ESM, declarations,
the installed bin and shared Crux resolution. The packed consumer runs
under Node permissions without network access. `lock-structure-fixture.1`
exercises schema validation and writer mechanics only. `packed-v1`
(revision `a` repeated 40 times, fixture bundle `packed-negative-v1`)
probes both public owners independently with the local tarball digest,
no repository configuration and Canon's `resolveMarkdownlintConfig({})`
defaults. Only the effective policy digest changes between rows:

| Input hash | Canon (completion, classification, findings) | Crucible |
| --- | --- | --- |
| Canon | complete, pass, 0 | compatibility-failure, fail, 0 |
| Crucible | compatibility-failure, fail, 0 | complete, pass, 12 |

Each owner accepts only its own digest, even without repository configuration.
Passing raw `{}` instead of the resolved defaults is a separate negative
control: Canon reports `locked-check-configuration-mismatch` with its own
digest. Neither owner probe is an integrated verdict. The candidate yields
`compatibility-failure` before orchestration.
