import { writeFileSync } from "node:fs";
import { getManifest as canon } from "@clockwork-kitten/canon";
import { getManifest as crucible } from "@clockwork-kitten/crucible";
import { hash, json, treeHash } from "../dist/common.js";

const { packages } = json("package-lock.json");
const self = json("package.json");
const registryUrl = "https://registry.npmjs.org/";
const installed = {};
function component(name, role, manifest) {
  const path = `node_modules/${name}`;
  const local = name === self.name;
  const { version, integrity } = local ? self : packages[path];
  installed[name] = treeHash(local ? "dist" : path);
  return {
    componentId: name.split("/").at(-1),
    role,
    package: { name, version, registryUrl, integrity: integrity ?? null },
    capabilities: manifest?.capabilities ?? [],
    verdictProducing: role !== "policy",
    manifestHash: manifest?.manifestHash ?? (role === "policy" ? null :
      hash(local ? self : json(`${path}/package.json`))),
  };
}
const tools = new Set();
for (const name of ["@clockwork-kitten/canon", "@clockwork-kitten/crucible", self.name]) {
  const deps = name === self.name ? self.dependencies : packages[`node_modules/${name}`].dependencies;
  for (const dep of Object.keys(deps)) if (!dep.startsWith("@clockwork-kitten/")) tools.add(dep);
}
const bundle = {
  schemaVersion: "1.0.0",
  bundleId: "conform-t0-candidate.1",
  schemaMajors: { policy: 1, result: 1, lock: 1 },
  resultMajorSupport: { current: 1 },
  profiles: ["static", "full"],
  environment: {
    nodeMajors: [24, 26],
    operatingSystems: ["linux", "darwin"],
    packageManagerLocks: ["package-lock.json", "bun.lock"],
    verdictRuntime: "node",
  },
  capabilities: [...new Set([...canon().capabilities, ...crucible().capabilities])].sort(),
  components: {
    crux: component("@clockwork-kitten/crux", "policy"),
    canon: component("@clockwork-kitten/canon", "engine", canon()),
    crucible: component("@clockwork-kitten/crucible", "engine", crucible()),
    conform: component(self.name, "orchestrator"),
    tools: [...tools].sort().map(name => component(name, "tool")),
  },
};
writeFileSync("bundles/t0.json", JSON.stringify({ bundle, installed }, null, 2) + "\n");
