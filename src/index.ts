import {
  checkDocumentation,
  type EngineCheckOptions,
} from "@clockwork-kitten/canon";
import { checkCode, type CodeOptions } from "@clockwork-kitten/crucible";
import type { EngineResult, PolicyLock } from "@clockwork-kitten/crux/types";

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

/** Forward one snapshot. No bundle verification, aggregation or verdict yet. */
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
  const crucible = await checkCode({
    ...code,
    ...shared,
    effectivePolicy: policy,
    baseline,
    exceptions,
    repositoryPolicy,
  });
  return { contracts, canon, crucible };
}
