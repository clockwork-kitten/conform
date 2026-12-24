import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type {
  CompatibilityBundle, EngineResult, ExceptionLedger, Policy, PolicyLock, RepositoryPolicy,
} from "@clockwork-kitten/crux/types";
import { canonical, hash, json, offline, requireMatch, validate } from "./common.js";
import { resolveBundle, validateBundle, verifyInstallation, verifyPolicyPackage } from "./installation.js";

const metadata = ".conform";
const lockFile = "lock.json";
const profileId = "static";
const declaredShape = "typescript-package";
const repositoryPath = ".conform/policy.jsonc";
const exceptionsPath = ".conform/exceptions.json";
const require = createRequire(import.meta.url);

function inputDirectory(root: string) {
  const directory = join(root, metadata);
  if (existsSync(directory)) requireMatch(lstatSync(directory).isDirectory(), "redirected metadata");
  return directory;
}

type Resolution = {
  inputs: PolicyLock["effectivePolicyInputs"];
  effectivePolicy: {
    policy: Policy;
    profile: Policy["profiles"][number];
    repositoryPolicy?: RepositoryPolicy;
    exceptions?: ExceptionLedger;
    effectivePolicyHash: string;
  };
};

export function policyInputs(root: string): Resolution {
  inputDirectory(root);
  const policy: Policy = json(require.resolve("@clockwork-kitten/crux/policy/existing-behavior"));
  validate("policy", policy);
  const profile = policy.profiles.find(item => item.profileId === profileId);
  requireMatch(profile, "missing profile");
  const inputs: PolicyLock["effectivePolicyInputs"] = [
    { inputId: "policy/existing-behavior.json", kind: "base-policy", contentHash: hash(policy) },
  ];
  let repositoryPolicy: RepositoryPolicy | undefined;
  let exceptions: ExceptionLedger | undefined;
  if (existsSync(join(root, repositoryPath))) {
    const value: unknown = json(join(root, repositoryPath), true);
    validate<RepositoryPolicy>("repository-policy", value);
    requireMatch(value.profileId === profileId && value.repositoryShape === declaredShape, "profile or shape");
    repositoryPolicy = value;
    inputs.push({ inputId: repositoryPath, kind: "repository-policy", contentHash: hash(value) });
  }
  if (existsSync(join(root, exceptionsPath))) {
    const value: unknown = json(join(root, exceptionsPath), true);
    validate<ExceptionLedger>("exception", value);
    exceptions = value;
    inputs.push({ inputId: exceptionsPath, kind: "exception-ledger", contentHash: hash(value) });
  }
  inputs.sort((a, b) => a.inputId < b.inputId ? -1 : 1);
  const optional = {
    ...(repositoryPolicy && { repositoryPolicy }),
    ...(exceptions && { exceptions }),
  };
  const effectivePolicyHash = hash(repositoryPolicy || exceptions ? { effectivePolicy: policy, ...optional } : policy);
  return { inputs, effectivePolicy: { policy, profile, ...optional, effectivePolicyHash } };
}

export async function resolveEffectivePolicy(root: string) {
  const resolved = offline(() => {
    verifyPolicyPackage();
    return policyInputs(root);
  });
  const { hashEffectivePolicy } = await import("@clockwork-kitten/canon");
  const { effectivePolicyHash, ...content } = resolved.effectivePolicy;
  requireMatch(hashEffectivePolicy(content) === effectivePolicyHash, "engine effective-policy hash disagreement");
  return resolved;
}

export function assembleLock(bundle: CompatibilityBundle, environment: PolicyLock["environment"],
  { inputs, effectivePolicy }: ReturnType<typeof policyInputs>): PolicyLock {
  validateBundle(bundle);
  const { bundleId, components, capabilities, schemaMajors, schemaVersion } = bundle;
  const lock: PolicyLock = {
    schemaVersion, bundleId, components, capabilities, schemaMajors, environment,
    policyPackage: components.crux.package,
    repository: { profile: profileId, declaredShape },
    effectivePolicyInputs: inputs,
    effectivePolicyHash: effectivePolicy.effectivePolicyHash,
  };
  validate("lock", lock);
  return lock;
}

export function reconcile(actual: PolicyLock, expected: PolicyLock) {
  validate("lock", actual);
  requireMatch(canonical(actual) === canonical(expected), "lock mismatch");
}

export function verifyPartial(result: EngineResult, lock: PolicyLock) {
  requireMatch(result.bundleId === lock.bundleId &&
    canonical(result.policyPackage) === canonical(lock.policyPackage) &&
    result.effectivePolicyHash === lock.effectivePolicyHash, "engine policy mismatch");
}

export async function snapshot(root: string, expected?: EngineResult["environment"]) {
  const environment = verifyInstallation(root, expected);
  const bundle = resolveBundle();
  const resolution = await resolveEffectivePolicy(root);
  const canon = await import("@clockwork-kitten/canon");
  const crucible = await import("@clockwork-kitten/crucible");
  for (const manifest of [canon.getManifest(), crucible.getManifest()]) {
    const component = bundle.components[manifest.engine];
    requireMatch(manifest.manifestHash === component.manifestHash &&
      manifest.package.version === component.package.version &&
      manifest.package.name === component.package.name, "engine manifest mismatch");
  }
  return { lock: assembleLock(bundle, environment, resolution), effectivePolicy: resolution.effectivePolicy };
}

export function committedLock(root: string): PolicyLock {
  const actual = offline(() => json(join(inputDirectory(root), lockFile), false, true));
  validate<PolicyLock>("lock", actual);
  return actual;
}

/** Reconcile the committed lock against the current offline installation and policy. */
export async function readLock(root: string): Promise<PolicyLock> {
  const actual = committedLock(root);
  reconcile(actual, (await snapshot(root)).lock);
  return actual;
}

export function persist(root: string, lock: PolicyLock) {
  validate("lock", lock);
  const directory = inputDirectory(root);
  mkdirSync(directory, { recursive: true });
  const temp = join(directory, `${lockFile}.${randomUUID()}`);
  writeFileSync(temp, canonical(lock) + "\n", { flag: "wx" });
  try {
    renameSync(temp, join(directory, lockFile));
  } finally {
    rmSync(temp, { force: true });
  }
}

export async function writeLock(root: string): Promise<PolicyLock> {
  const { lock } = await snapshot(root);
  offline(() => persist(root, lock));
  return lock;
}
