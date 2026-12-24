import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import manifest from "../package.json" with { type: "json" };
import lock from "../package-lock.json" with { type: "json" };

const pins = {
  "@clockwork-kitten/canon": "0.2.0-alpha.1",
  "@clockwork-kitten/crucible": "0.1.0-alpha.1",
  "@clockwork-kitten/crux": "0.1.0-alpha.3",
};

test("exact registry dependencies, one installation per component", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(manifest.dependencies)
    .filter(([name]) => name.startsWith("@clockwork-kitten/"))), pins);
  for (const [name, version] of Object.entries(pins)) {
    const path = `node_modules/${name}`;
    assert.deepEqual(
      Object.keys(lock.packages).filter((key) => key.endsWith(path)),
      [path],
    );
    const entry = lock.packages[path];
    assert.equal(entry.version, version);
    assert.ok(
      entry.resolved.startsWith(`https://registry.npmjs.org/${name}/-/`),
    );
    assert.match(entry.integrity, /^sha512-/);
  }
  execFileSync("npm", ["ls", ...Object.keys(pins), "--all"]);
});

function installConsumer(cwd, pack) {
  // Freeze transitive versions without giving the consumer a link to this checkout.
  const resolved = `file:${pack.filename}`;
  const consumer = { private: true, dependencies: { [pack.name]: resolved } };
  const packages = {
    ...lock.packages,
    "": consumer,
    [`node_modules/${pack.name}`]: {
      version: pack.version,
      resolved,
      integrity: pack.integrity,
      dependencies: manifest.dependencies,
      bin: manifest.bin,
    },
  };
  writeFileSync(join(cwd, "package.json"), JSON.stringify(consumer));
  writeFileSync(
    join(cwd, "package-lock.json"),
    JSON.stringify({
      lockfileVersion: lock.lockfileVersion,
      packages,
    }),
  );
  execFileSync(
    "npm",
    ["ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund"],
    { cwd },
  );
  execFileSync("npm", ["ls", "--all"], { cwd });
}

test("isolated packed ESM, types, owner results and installed command surface", (t) => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "conform-consumer-")));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const [pack] = JSON.parse(
    execFileSync("npm", [
      "pack",
      "--ignore-scripts",
      "--json",
      "--pack-destination",
      cwd,
    ]),
  );
  assert.deepEqual(pack.files.map((file) => file.path).sort(), [
    "README.md",
    "bundles/t0.json",
    "dist/cli.d.ts",
    "dist/cli.js",
    "dist/common.d.ts",
    "dist/common.js",
    "dist/index.d.ts",
    "dist/index.js",
    "dist/installation.d.ts",
    "dist/installation.js",
    "dist/lock.d.ts",
    "dist/lock.js",
    "package.json",
  ]);
  installConsumer(cwd, pack);
  for (const file of ["consumer.mjs", "consumer.mts"]) {
    copyFileSync(`test/${file}`, join(cwd, file));
  }
  execFileSync(
    resolve("node_modules/.bin/tsc"),
    [
      "--strict",
      "--noEmit",
      "--module",
      "NodeNext",
      "--target",
      "ES2023",
      "consumer.mts",
    ],
    { cwd, stdio: "inherit" },
  );
  execFileSync(process.execPath, ["--permission", "--allow-fs-read=*", `--allow-fs-write=${cwd}`, "consumer.mjs"], { cwd, stdio: "inherit" });

  const cli = (args) =>
    spawnSync(join(cwd, "node_modules/.bin/conform"), args.split(" "), {
      cwd,
      encoding: "utf8",
    });
  const help = cli("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /lock resolution/);
  const resolution = cli("lock");
  assert.equal(resolution.status, 1);
  assert.deepEqual(JSON.parse(resolution.stderr), {
    classification: "fail",
    completionState: "compatibility-failure",
    reason: "npm package source",
  });
  for (const args of [
    "check --profile static --base abc1234 --format json",
    "fix --profile named",
    "sync",
    "compare --previous last.json",
    "baseline create",
    "baseline migrate",
    "baseline shrink",
    "exceptions report --as-of 2026-01-01",
  ]) {
    const result = cli(args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /not-implemented/);
  }
  for (const args of [
    "lint",
    "check --legacy",
    "sync --mode compatibility",
    "baseline reset",
    "check --profile legacy --base abc1234 --format json",
    "fix --profile x --profile y",
  ]) {
    const result = cli(args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Migrate/);
  }
});
