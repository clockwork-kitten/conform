import type { EngineCheckOptions } from "@clockwork-kitten/canon";
import type { CodeOptions } from "@clockwork-kitten/crucible";
import type { EngineResult, PolicyLock } from "@clockwork-kitten/crux/types";
import { hash, requireMatch, validate } from "./common.js";
import { committedLock, reconcile, snapshot, verifyPartial } from "./lock.js";
export { ResolutionError } from "./common.js";
export { resolveBundle, verifyInstallation } from "./installation.js";
export { resolveEffectivePolicy, readLock, writeLock } from "./lock.js";

/** Caller-resolved snapshot shared by the contract boundary and both engines. */
export type PolicyContext = {
  lock: PolicyLock;
  effectivePolicy: EngineCheckOptions["effectivePolicy"];
};

/** Static run metadata and engine-specific inputs for the same repository. */
export type RunOptions = PolicyContext &
  Pick<CodeOptions, "environment" | "repository" | "runId" | "scope"> & {
    documentation: Pick<
      EngineCheckOptions,
      | "files"
      | "markdownlint"
      | "references"
      | "referenceIgnore"
      | "repositoryRoot"
      | "repositoryConfig"
      | "policySourcePath"
    >;
    code: Pick<CodeOptions, "files" | "engineIntegrity" | "repositoryGlossary">;
  };

/** A reserved contract boundary, never an empty passing engine result. */
export function checkRepositoryContracts({
  lock,
  effectivePolicy,
}: PolicyContext): { readonly status: "not-implemented" } {
  if (
    !lock ||
    !effectivePolicy?.policy ||
    !effectivePolicy.profile ||
    !lock.effectivePolicyHash ||
    lock.effectivePolicyHash !== effectivePolicy.effectivePolicyHash ||
    lock.repository.profile !== effectivePolicy.profile.profileId
  ) {
    throw new TypeError(
      "Expected an explicit lock and matching effective policy and profile",
    );
  }
  return { status: "not-implemented" };
}

/** Unmodified owner results, not an aggregate repository verdict. */
export type RunPartials = {
  contracts: ReturnType<typeof checkRepositoryContracts>;
  canon: EngineResult;
  crucible: EngineResult;
};

/** Verify one snapshot before calling either engine. No aggregate verdict yet. */
export async function run(options: RunOptions): Promise<RunPartials> {
  const contracts = checkRepositoryContracts(options);
  const {
    lock,
    effectivePolicy,
    documentation,
    code,
    environment,
    repository,
    runId,
    scope,
  } = options;
  const shared = { lock, environment, repository, runId, scope };
  const { policy, profile, baseline, exceptions, repositoryPolicy } =
    effectivePolicy;
  if (profile.profileId !== "static") {
    throw new RangeError("Only static partials are available");
  }
  const resolved = await snapshot(documentation.repositoryRoot, environment);
  const committed = committedLock(documentation.repositoryRoot);
  reconcile(committed, resolved.lock);
  reconcile(lock, committed);
  const { baseline: _, ...content } = effectivePolicy;
  requireMatch(hash(content) === hash(resolved.effectivePolicy), "effective policy mismatch");
  requireMatch(!code.repositoryGlossary && !documentation.repositoryConfig,
    "incompatible repository-config contracts");
  requireMatch(code.engineIntegrity === lock.components.crucible.package.integrity, "engine SRI mismatch");
  if (baseline) {
    validate("baseline", baseline);
    requireMatch(baseline.bundleId === lock.bundleId && baseline.effectivePolicyHash === lock.effectivePolicyHash,
      "baseline mismatch");
  }
  const { checkDocumentation } = await import("@clockwork-kitten/canon");
  const { checkCode } = await import("@clockwork-kitten/crucible");
  const { package: pkg, manifestHash } = lock.components.canon;
  const canon = await checkDocumentation({
    ...documentation,
    ...shared,
    command: "check",
    profile: profile.profileId,
    effectivePolicy,
    engine: {
      name: "canon",
      package: pkg.name,
      version: pkg.version,
      integrity: pkg.integrity,
      manifestHash,
    },
  });
  verifyPartial(canon, lock);
  const crucible = await checkCode({
    ...code,
    ...shared,
    effectivePolicy: policy,
    baseline,
    exceptions,
    repositoryPolicy,
  });
  verifyPartial(crucible, lock);
  return { contracts, canon, crucible };
}
