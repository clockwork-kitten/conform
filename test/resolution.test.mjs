import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getManifest as canon, hashEffectivePolicy } from "@clockwork-kitten/canon";
import { getManifest as crucible } from "@clockwork-kitten/crucible";
import data from "../bundles/t0.json" with { type: "json" };
import { canonical, hash, treeHash } from "../dist/common.js";
import { validateBundle } from "../dist/installation.js";
import { assembleLock, committedLock, persist, policyInputs, reconcile, verifyPartial } from "../dist/lock.js";
import { readLock, resolveEffectivePolicy, writeLock } from "../dist/index.js";
import npm from "../package-lock.json" with { type: "json" };

const environment = {
  nodeMajor: 24,
  operatingSystem: "linux",
  packageManagerLock: "package-lock.json",
  verdictRuntime: "node",
};

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "resolution-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // Structural tests only. No fixture bundle can be supplied to the public resolver.
  const bundle = structuredClone(data.bundle);
  bundle.bundleId = "lock-structure-fixture.1";
  bundle.components.conform.package.integrity =
    `sha512-${createHash("sha512").update(bundle.bundleId).digest("base64")}`;
  const lock = assembleLock(bundle, environment, policyInputs(root));
  return { root, lock, path: join(root, ".conform/lock.json") };
}

test("offline candidate matches frozen tools, public manifests and installed bytes", () => {
  const { components, capabilities } = data.bundle;
  assert.equal(components.conform.package.integrity, null);
  assert.equal(data.installed[components.conform.package.name], treeHash("dist"));
  assert.equal(components.conform.manifestHash, hash(JSON.parse(readFileSync("package.json", "utf8"))));
  assert.equal(components.canon.manifestHash, canon().manifestHash);
  assert.equal(components.crucible.manifestHash, crucible().manifestHash);
  assert.deepEqual(capabilities, [...new Set([...canon().capabilities, ...crucible().capabilities])].sort());
  for (const { package: pkg } of [components.crux, components.canon, components.crucible, ...components.tools]) {
    const path = `node_modules/${pkg.name}`;
    assert.equal(pkg.version, npm.packages[path].version);
    assert.equal(pkg.integrity, npm.packages[path].integrity);
    assert.equal(data.installed[pkg.name], treeHash(path));
  }
});

test("reject malformed bundle registry metadata, duplicates and capability drift", t => {
  const { lock } = fixture(t);
  const bundle = structuredClone(data.bundle);
  bundle.components = lock.components;
  validateBundle(bundle);
  for (const mutate of [
    b => b.components.crux.package.registryUrl = "https://example.org/",
    b => b.components.canon.package.integrity = "sha512-invalid",
    b => b.components.tools.push({...b.components.tools[0], componentId: "alias"}),
    b => b.capabilities.pop(),
  ]) {
    const changed = structuredClone(bundle);
    mutate(changed);
    assert.throws(() => validateBundle(changed), /compatibility-failure/);
  }
});

test("AC3: published static hash contracts disagree; no usable lock", async t => {
  const { root, lock } = fixture(t);
  const { policy, profile } = policyInputs(root).effectivePolicy;
  assert.equal(lock.effectivePolicyHash, "e6de75811d2ab5ddf97715de722ac6445fb73197e6a7de3e43e1a56766d1b220");
  assert.equal(hashEffectivePolicy({policy, profile}), "a733a45288b6cf115dc247f76c82a6d2edeb57d74a4bf97ca05915c14d90963c");
  await assert.rejects(resolveEffectivePolicy(root), /hash disagreement/);
});

test("AC3: normalized JSONC inputs bind overrides and ledger, not context or baseline", t => {
  const { root, lock } = fixture(t);
  mkdirSync(join(root, ".conform"));
  const write = (file, value) => writeFileSync(join(root, ".conform", file), value);
  for (const file of ["baseline.json", "context.json", "result.json"]) write(file, "{}");
  assert.equal(policyInputs(root).effectivePolicy.effectivePolicyHash, lock.effectivePolicyHash);
  const repository = {
    schemaVersion: "1.0.0", profileId: "static", repositoryShape: "typescript-package",
    severityOverrides: [{ ruleId: "crux/docs/markdown-format", owner: "canon",
      severity: "warning", rationale: "fixture", reference: "https://example.org/review" }],
  };
  write("policy.jsonc", `// comment\n${JSON.stringify(repository)}`);
  write("exceptions.json", JSON.stringify({schemaVersion: "1.0.0", ledgerId: "fixture", entries: []}));
  const resolved = policyInputs(root);
  assert.deepEqual(resolved.inputs.map(input => input.kind), ["exception-ledger", "repository-policy", "base-policy"]);
  write("policy.jsonc", canonical(repository));
  assert.deepEqual(policyInputs(root), resolved);
  repository.severityOverrides[0].severity = "disabled";
  write("policy.jsonc", canonical(repository));
  assert.notEqual(policyInputs(root).effectivePolicy.effectivePolicyHash, resolved.effectivePolicy.effectivePolicyHash);
  write("policy.jsonc", '{"seeded-token":true}');
  assert.throws(() => policyInputs(root), {message: "compatibility-failure: invalid repository-policy"});
});

test("AC3: reconcile entire lock and both partial identities, without changing owner data", t => {
  const { lock } = fixture(t);
  for (const mutate of [
    l => l.bundleId = "different",
    l => l.effectivePolicyHash = hash("other"),
    l => l.effectivePolicyInputs[0].contentHash = hash("other"),
    l => l.policyPackage.version = "0.1.0",
    l => l.components.canon.manifestHash = hash("other"),
    l => l.components.tools.pop(),
    l => l.schemaMajors.lock++,
    l => l.environment.nodeMajor = 26,
    l => l.extra = true,
  ]) {
    const changed = structuredClone(lock);
    mutate(changed);
    assert.throws(() => reconcile(changed, lock), /compatibility-failure/);
  }
  const { bundleId, policyPackage, effectivePolicyHash } = lock;
  const partial = Object.freeze({bundleId, policyPackage, effectivePolicyHash, findings: Object.freeze([])});
  verifyPartial(partial, lock);
  assert.throws(() => verifyPartial({...partial, effectivePolicyHash: hash("other")}, lock), /engine policy/);
  assert.throws(() => verifyPartial({...partial, policyPackage: {...policyPackage, integrity: "other"}}, lock), /engine policy/);
});

test("sole writer: canonical idempotent output, no overwrite on failed resolution", async t => {
  const { root, lock, path } = fixture(t);
  assert.throws(() => committedLock(root), /missing or invalid local evidence/);
  persist(root, lock);
  persist(root, lock);
  const text = readFileSync(path, "utf8");
  assert.equal(text, canonical(lock) + "\n");
  reconcile(committedLock(root), lock);
  await assert.rejects(writeLock(root), /unsupported/);
  assert.equal(readFileSync(path, "utf8"), text);
  writeFileSync(path, "// seeded-token\n" + text);
  await assert.rejects(readLock(root), {message: "compatibility-failure: invalid JSON input"});
});
