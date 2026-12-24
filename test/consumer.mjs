import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { checkRepositoryContracts, run } from "@clockwork-kitten/conform";
import {
  checkDocumentation,
  getManifest as canonManifest,
  hashEffectivePolicy,
} from "@clockwork-kitten/canon";
import {
  checkCode,
  getManifest as crucibleManifest,
} from "@clockwork-kitten/crucible";
import policy from "@clockwork-kitten/crux/policy/existing-behavior" with { type: "json" };
import installation from "./package-lock.json" with { type: "json" };

const publicPolicy = "@clockwork-kitten/crux/policy/existing-behavior";
const require = createRequire(import.meta.url);
for (const name of ["canon", "crucible", "conform"]) {
  const entry = import.meta.resolve(`@clockwork-kitten/${name}`);
  assert.equal(
    createRequire(entry).resolve(publicPolicy),
    require.resolve(publicPolicy),
  );
}

const registryUrl = "https://registry.npmjs.org/";
function component(componentId, role, manifest) {
  const name = `@clockwork-kitten/${componentId}`;
  const { version, integrity } = installation.packages[`node_modules/${name}`];
  return {
    componentId,
    role,
    package: { name, version, integrity, registryUrl },
    capabilities: manifest?.capabilities ?? [],
    manifestHash: manifest?.manifestHash ?? null,
    verdictProducing: role !== "policy",
  };
}

const crux = component("crux", "policy");
const canon = component("canon", "engine", canonManifest());
const crucible = component("crucible", "engine", crucibleManifest());
const conform = component("conform", "orchestrator", {
  manifestHash: "0".repeat(64),
});
const profile = policy.profiles.find((p) => p.profileId === "static");
const effectivePolicyHash = hashEffectivePolicy({ policy, profile });
const effectivePolicy = { policy, profile, effectivePolicyHash };
const environment = {
  nodeMajor: Number(process.versions.node.split(".")[0]),
  operatingSystem: process.platform,
  packageManagerLock: "package-lock.json",
  verdictRuntime: "node",
};
// Deliberately incompatible input: not a published bundle or a verified lock.
const lock = {
  schemaVersion: "1.0.0",
  bundleId: "scaffold-negative-v1",
  components: { crux, canon, crucible, conform, tools: [] },
  capabilities: [...canon.capabilities, ...crucible.capabilities].sort(),
  policyPackage: crux.package,
  schemaMajors: { lock: 1, policy: 1, result: 1 },
  environment,
  effectivePolicyInputs: [
    {
      inputId: "policy.json",
      kind: "base-policy",
      contentHash: "0".repeat(64),
    },
  ],
  effectivePolicyHash,
  repository: {
    profile: profile.profileId,
    declaredShape: "typescript-package",
  },
};
const shared = {
  lock,
  environment,
  runId: "scaffold-v1",
  repository: { revision: "a".repeat(40) },
  scope: { kind: "repository", paths: [] },
};
const documentation = {
  files: [],
  markdownlint: {},
  repositoryRoot: import.meta.dirname,
};
const code = { files: [], engineIntegrity: crucible.package.integrity };
const options = { ...shared, effectivePolicy, documentation, code };
await assert.rejects(run({ ...options, lock: null }), /explicit lock/);
await assert.rejects(
  run({ ...options, effectivePolicy: undefined }),
  /matching effective policy/,
);
assert.throws(
  () =>
    checkRepositoryContracts({
      lock,
      effectivePolicy: { ...effectivePolicy, effectivePolicyHash: "different" },
    }),
  /matching effective policy/,
);

const result = await run(options);
assert.deepEqual(result.contracts, { status: "not-implemented" });
assert.deepEqual(
  result.canon,
  await checkDocumentation({
    ...shared,
    ...documentation,
    command: "check",
    profile: profile.profileId,
    effectivePolicy,
    engine: {
      name: "canon",
      package: canon.package.name,
      version: canon.package.version,
      integrity: canon.package.integrity,
      manifestHash: canon.manifestHash,
    },
  }),
);
assert.deepEqual(
  result.crucible,
  await checkCode({ ...shared, ...code, effectivePolicy: policy }),
);
const normalized = [result.canon, result.crucible].map((partial) => [
  partial.engine.name,
  partial.completionState,
  partial.classification,
  partial.findings.length,
]);
assert.deepEqual(normalized, [
  ["canon", "integrity-failure", "fail", 1],
  ["crucible", "compatibility-failure", "fail", 0],
]);
console.log(lock.bundleId, normalized);
