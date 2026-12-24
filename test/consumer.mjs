import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import canonicalize from "canonicalize";
import { createRequire } from "node:module";
import { checkRepositoryContracts, run, resolveBundle, verifyInstallation,
  resolveEffectivePolicy, writeLock, readLock } from "@clockwork-kitten/conform";
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import catalog from "@clockwork-kitten/conform/bundles/t0" with { type: "json" };
import {
  checkDocumentation,
  getManifest as canonManifest,
  hashEffectivePolicy,
  resolveMarkdownlintConfig,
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

const components = structuredClone(catalog.bundle.components);
const { crux, canon, crucible, conform } = components;
assert.equal(canon.manifestHash, canonManifest().manifestHash);
assert.equal(crucible.manifestHash, crucibleManifest().manifestHash);
conform.package.integrity = installation.packages[`node_modules/${conform.package.name}`].integrity;
const baseHash = createHash("sha256").update(canonicalize(policy)).digest("hex");
const profile = policy.profiles.find((p) => p.profileId === "static");
const effectivePolicyHash = hashEffectivePolicy({ policy, profile });
const effectivePolicy = { policy, profile, effectivePolicyHash };
const environment = {
  nodeMajor: Number(process.versions.node.split(".")[0]),
  operatingSystem: process.platform,
  packageManagerLock: "package-lock.json",
  verdictRuntime: "node",
};
// Local pack SRI is for owner probes only, never registry evidence.
const lock = {
  schemaVersion: "1.0.0",
  bundleId: "packed-negative-v1",
  components,
  capabilities: catalog.bundle.capabilities,
  policyPackage: crux.package,
  schemaMajors: { lock: 1, policy: 1, result: 1 },
  environment,
  effectivePolicyInputs: [
    {
      inputId: "policy/existing-behavior.json",
      kind: "base-policy",
      contentHash: baseHash,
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
  runId: "packed-v1",
  repository: { revision: "a".repeat(40) },
  scope: { kind: "repository", paths: [] },
};
const documentation = {
  files: [],
  markdownlint: resolveMarkdownlintConfig({}),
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

assert.equal(process.permission.has("net"), false);
const root = import.meta.dirname;
assert.throws(() => resolveBundle(), /Conform registry SRI unavailable/);
assert.throws(() => resolveBundle("unknown"), /unknown bundle/);
await assert.rejects(resolveEffectivePolicy(root), /hash disagreement/);
await assert.rejects(run(options), /non-exact component/);
await assert.rejects(writeLock(root), /non-exact component/);
await assert.rejects(readLock(root), /compatibility-failure/);
assert.equal(existsSync(".conform"), false);
for (const change of [{nodeMajor: 25}, {operatingSystem: "win32"}, {verdictRuntime: "bun"}]) {
  await assert.rejects(run({...options, environment: {...environment, ...change}}), /unsupported/);
}
const verify = () => verifyInstallation(root);
const write = (path, data) => writeFileSync(path, JSON.stringify(data));
// A packed file: install is never trusted. Exercise the other gates before that last rejection.
const declared = { dependencies: { [conform.package.name]: conform.package.version } };
write("package.json", declared);
assert.throws(verify, /npm package source/);
for (const field of ["patchedDependencies", "overrides", "resolutions", "workspaces"]) {
  write("package.json", {...declared, [field]: {}});
  assert.throws(verify, field === "workspaces" ? /unsupported/ : /override or patch/);
}
write("package.json", declared);
write(".npmrc", "seeded-token");
assert.throws(verify, { message: "compatibility-failure: registry, patch or alternate lock configuration" });
rmSync(".npmrc");
const alias = "node_modules/aliased-crux";
mkdirSync(alias);
write(`${alias}/package.json`, {name: crux.package.name, version: crux.package.version});
assert.throws(verify, /nested or aliased/);
rmSync(alias, {recursive: true});
const nested = "node_modules/@clockwork-kitten/canon/node_modules";
mkdirSync(`${nested}/${crux.package.name}`, { recursive: true });
assert.throws(verify, /nested or aliased/);
rmSync(nested, {recursive: true});
const path = `node_modules/${crux.package.name}`;
for (const change of [{integrity: "sha512-token"}, {resolved: "file:token"}, {version: "1.0.0"}]) {
  const evidence = structuredClone(installation);
  Object.assign(evidence.packages[path], change);
  write("package-lock.json", evidence);
  assert.throws(verify, /SRI mismatch|npm package source/);
}
const duplicate = structuredClone(installation);
duplicate.packages[`node_modules/another/${path}`] = duplicate.packages[path];
write("package-lock.json", duplicate);
assert.throws(verify, /duplicate package/);
write("package-lock.json", installation);
const bun = {lockfileVersion: 1, workspaces: {"": declared}, packages: {}};
for (const {package: pkg} of [crux, canon, crucible, ...components.tools, conform]) {
  bun.packages[pkg.name] = [`${pkg.name}@${pkg.version}`, "", {}, pkg.integrity];
}
rmSync("package-lock.json");
write("bun.lock", bun);
assert.throws(verify, /Conform registry SRI unavailable/);
bun.packages[crux.package.name][1] = "file:redirected";
write("bun.lock", bun);
assert.throws(verify, /Bun package source/);
rmSync("bun.lock");
write("package-lock.json", installation);
const policyFile = require.resolve(publicPolicy);
const original = readFileSync(policyFile);
writeFileSync(policyFile, "seeded-token");
assert.throws(verify, {message: "compatibility-failure: installed content mismatch"});
writeFileSync(policyFile, original);
assert.equal(existsSync(".conform"), false);

// Probe the owners directly, never turn their partials into an integrated verdict.
async function probe(digest, markdownlint = documentation.markdownlint) {
  const snapshot = {...shared, lock: {...lock, effectivePolicyHash: digest}};
  const docs = await checkDocumentation({
    ...snapshot,
    ...documentation,
    markdownlint,
    command: "check",
    profile: profile.profileId,
    effectivePolicy: {...effectivePolicy, effectivePolicyHash: digest},
    engine: {
      name: "canon",
      package: canon.package.name,
      version: canon.package.version,
      integrity: canon.package.integrity,
      manifestHash: canon.manifestHash,
    },
  });
  const source = await checkCode({ ...snapshot, ...code, effectivePolicy: policy });
  return [docs, source];
}
function summarize(results) {
  return results.map((partial) => [
    partial.engine.name,
    partial.completionState,
    partial.classification,
    partial.findings.length,
  ]);
}
const canonProbe = await probe(effectivePolicyHash);
const crucibleProbe = await probe(baseHash);
const [invalidConfig] = await probe(effectivePolicyHash, {});
assert.equal(invalidConfig.completionState, "integrity-failure");
assert.deepEqual(invalidConfig.findings.map(finding => finding.evidence.identity), [
  "locked-check-configuration-mismatch",
]);
const withCanon = summarize(canonProbe);
const withCrucible = summarize(crucibleProbe);
assert.deepEqual(withCanon, [
  ["canon", "complete", "pass", 0],
  ["crucible", "compatibility-failure", "fail", 0],
]);
assert.deepEqual(withCrucible, [
  ["canon", "compatibility-failure", "fail", 0],
  ["crucible", "complete", "pass", 12],
]);
console.log(catalog.bundle.bundleId, "compatibility-failure", lock.bundleId, {withCanon, withCrucible});
