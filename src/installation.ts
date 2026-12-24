import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CompatibilityBundle, EngineResult, PolicyLock } from "@clockwork-kitten/crux/types";
import { hash, json, offline, requireMatch, ResolutionError, treeHash, validate } from "./common.js";

type Environment = PolicyLock["environment"];
type Component = Pick<CompatibilityBundle["components"]["tools"][number], "package"> & { role: string };

const catalog: { bundle: unknown; installed: Record<string, string> } =
  json(fileURLToPath(new URL("../bundles/t0.json", import.meta.url)));
const npmLock = "package-lock.json";
const bunLock = "bun.lock";
const modules = "node_modules";
const publicPolicy = "@clockwork-kitten/crux/policy/existing-behavior";
const npmLockVersion = 3;
const bunLockVersion = 1;

export function validateBundle(candidate: unknown): CompatibilityBundle {
  validate<CompatibilityBundle>("bundle", candidate);
  const { components, capabilities, schemaMajors, resultMajorSupport, profiles } = candidate;
  const records = [components.crux, components.canon, components.crucible, components.conform, ...components.tools];
  const union = [...new Set(records.flatMap(record => record.capabilities))].sort();
  requireMatch(hash(union) === hash(capabilities), "bundle capability mismatch");
  requireMatch(records.length === new Set(records.map(record => record.package.name)).size &&
    records.length === new Set(records.map(record => record.componentId)).size, "duplicate bundle component");
  requireMatch(resultMajorSupport.current === schemaMajors.result &&
    profiles.includes("static") && profiles.includes("full"), "bundle profile or schema mismatch");
  for (const { package: pkg } of records) {
    requireMatch(pkg.registryUrl === "https://registry.npmjs.org/" &&
      /^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity), "invalid registry metadata");
  }
  return candidate;
}

export function resolveBundle(id?: string): CompatibilityBundle {
  const candidate = structuredClone(catalog.bundle) as CompatibilityBundle;
  requireMatch(id === undefined || id === candidate.bundleId, "unknown bundle");
  requireMatch(candidate.components.conform.package.integrity, "Conform registry SRI unavailable");
  return validateBundle(candidate);
}

export function verifyPolicyPackage() {
  const { crux } = (catalog.bundle as CompatibilityBundle).components;
  const policy = createRequire(import.meta.url).resolve(publicPolicy);
  const root = join(policy, "..", "..");
  requireMatch(treeHash(root) === catalog.installed[crux.package.name], "installed Crux mismatch");
}

export function checkEnvironment(environment: EngineResult["environment"]) {
  const support = (catalog.bundle as CompatibilityBundle).environment;
  if (!support.nodeMajors.some(value => value === environment.nodeMajor) ||
      !support.operatingSystems.some(value => value === environment.operatingSystem) ||
      !support.packageManagerLocks.some(value => value === environment.packageManagerLock) ||
      environment.verdictRuntime !== support.verdictRuntime) {
    throw new ResolutionError("environment", "unsupported");
  }
}

function observed(root: string): Environment {
  const lockfiles = [npmLock, bunLock] as const;
  const present = lockfiles.filter(file => existsSync(join(root, file)));
  const environment = {
    nodeMajor: Number(process.versions.node.split(".")[0]),
    operatingSystem: process.platform,
    verdictRuntime: process.versions.bun ? "bun" : process.release.name,
    packageManagerLock: present[0],
  } as Environment;
  checkEnvironment(environment);
  requireMatch(present.length === 1, "ambiguous installation");
  return environment;
}

const redirects = ["overrides", "resolutions", "patchedDependencies", "patches", "pnpm"];
function rejectRedirects(data: object) {
  requireMatch(!redirects.some(key => Object.hasOwn(data, key)), "override or patch");
}

function verifyEvidence(root: string, file: Environment["packageManagerLock"], records: Component[]) {
  const bun = file === bunLock;
  const lock = json(join(root, file), bun, true);
  rejectRedirects(lock);
  if (bun) {
    requireMatch(lock.lockfileVersion === bunLockVersion && Object.keys(lock.workspaces).join() === "", "Bun lock");
    rejectRedirects(lock.workspaces[""]);
  } else {
    requireMatch(lock.lockfileVersion === npmLockVersion, "npm lock");
    rejectRedirects(lock.packages[""]);
  }
  for (const { package: pkg, role } of records) {
    const { name, version, registryUrl, integrity } = pkg;
    const key = bun ? name : `${modules}/${name}`;
    const duplicates = Object.entries(lock.packages).some(([path, value]) =>
      path !== key && (path.endsWith(`/${key}`) ||
        (Array.isArray(value) ? value[0]?.startsWith(`${name}@`) :
          (value as {name?: string}).name === name)));
    requireMatch(role === "tool" || !duplicates, "duplicate package evidence");
    const entry = lock.packages[key];
    const tarball = `${registryUrl}${name}/-/${name.split("/").at(-1)}-${version}.tgz`;
    requireMatch(entry, "missing package evidence");
    if (bun) {
      requireMatch(Array.isArray(entry) && entry[0] === `${name}@${version}` &&
        (entry[1] === "" || entry[1] === tarball), "Bun package source");
    } else {
      requireMatch(!entry.link && !entry.inBundle && entry.version === version &&
        entry.resolved === tarball && (!entry.name || entry.name === name), "npm package source");
    }
    requireMatch(integrity, "Conform registry SRI unavailable");
    requireMatch(integrity === (bun ? entry[3] : entry.integrity), "registry SRI mismatch");
  }
}

function scan(directory: string, names: Set<string>, top = true) {
  requireMatch(lstatSync(directory).isDirectory(), "linked modules");
  for (const item of readdirSync(directory)) {
    if (item.startsWith(".")) continue;
    const base = join(directory, item);
    requireMatch(lstatSync(base).isDirectory(), "linked package");
    const entries = item.startsWith("@") ? readdirSync(base).map(child => `${item}/${child}`) : [item];
    for (const name of entries) {
      const path = join(directory, name);
      requireMatch(lstatSync(path).isDirectory(), "linked package");
      const metadata = join(path, "package.json");
      const actual = existsSync(metadata) ? json(metadata).name : name;
      if (names.has(name) || names.has(actual)) {
        requireMatch(top && actual === name, "nested or aliased component");
      }
      const nested = join(path, modules);
      if (existsSync(nested)) scan(nested, names, false);
    }
  }
}

export function verifyGraph(root: string, environment: Environment, bundle: CompatibilityBundle,
  installed: Record<string, string>) {
  const pkg = json(join(root, "package.json"), false, true);
  if ("workspaces" in pkg) throw new ResolutionError("workspace", "unsupported");
  rejectRedirects(pkg);
  for (const path of ["patches", ".yarn/patches", ".npmrc", "bunfig.toml", "npm-shrinkwrap.json",
    "pnpm-lock.yaml", "yarn.lock", "bun.lockb"]) {
    requireMatch(!existsSync(join(root, path)), "registry, patch or alternate lock configuration");
  }
  const { crux, canon, crucible, conform, tools } = bundle.components;
  const records = [crux, canon, crucible, ...tools, conform];
  const names = new Set(records.map(record => record.package.name));
  for (const group of [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies]) {
    for (const [name, spec] of Object.entries(group ?? {})) {
      if (names.has(name)) {
        requireMatch(spec === records.find(record => record.package.name === name)?.package.version,
          "non-exact component dependency");
      }
      requireMatch(!String(spec).startsWith("patch:") && !String(spec).startsWith("npm:@clockwork-kitten/"),
        "patch or alias");
    }
  }
  const directory = join(root, modules);
  scan(directory, new Set([crux, canon, crucible, conform].map(record => record.package.name)));
  const policy = createRequire(join(root, "package.json")).resolve(publicPolicy);
  requireMatch(policy === createRequire(import.meta.url).resolve(publicPolicy), "different Crux resolution");
  requireMatch(realpathSync(join(directory, conform.package.name)) === realpathSync(join(import.meta.dirname, "..")),
    "different Conform resolution");
  for (const record of records) {
    const { name, version } = record.package;
    const path = join(directory, name);
    const metadata = join(path, "package.json");
    const actual = json(metadata);
    requireMatch(actual.name === name && actual.version === version, "installed package identity");
    const content = record === conform ? join(path, "dist") : path;
    requireMatch(lstatSync(content).isDirectory() && treeHash(content, record !== conform) === installed[name],
      "installed content mismatch");
    if (record.role === "engine" || record === conform) {
      requireMatch(createRequire(metadata).resolve(publicPolicy) === policy, "different Crux resolution");
      for (const tool of tools) {
        requireMatch(!existsSync(join(path, modules, tool.package.name)), "shadowed tool");
      }
    }
    if (record.role === "tool" || record === conform) {
      requireMatch(hash(actual) === record.manifestHash, "package manifest mismatch");
    }
  }
  verifyEvidence(root, environment.packageManagerLock, records);
}

export function verifyInstallation(root: string, expected?: EngineResult["environment"]): Environment {
  return offline(() => {
    if (expected) checkEnvironment(expected);
    const directory = realpathSync(root);
    const environment = observed(directory);
    requireMatch(!expected || hash(expected) === hash(environment), "environment mismatch");
    verifyGraph(directory, environment, catalog.bundle as CompatibilityBundle, catalog.installed);
    resolveBundle();
    return environment;
  });
}
