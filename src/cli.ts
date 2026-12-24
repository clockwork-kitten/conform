#!/usr/bin/env node
import { parseArgs } from "node:util";

const usage = `Conform — scaffold only; no operations enabled
  conform check --profile static|executing|full --base <sha> --format json|human|agent|github
  conform fix --profile <named>
  conform sync
  conform compare --previous <result>
  conform lock
  conform baseline create|migrate|shrink
  conform exceptions report --as-of YYYY-MM-DD`;

const usageError = 2;
const profiles = ["static", "executing", "full"];
const formats = ["json", "human", "agent", "github"];
const baselineActions = ["create", "migrate", "shrink"];

function recognized([command, ...args]: string[]): boolean {
  if (command === "sync" || command === "lock") return args.length === 0;
  if (command === "baseline")
    return args.length === 1 && baselineActions.includes(args[0]);
  if (command === "exceptions" && args.shift() !== "report") return false;
  const string = { type: "string" } as const;
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      profile: string,
      format: string,
      base: string,
      previous: string,
      "as-of": string,
    },
  });
  if (tokens.length !== Object.keys(values).length) return false;
  if (command === "check") {
    return (
      tokens.length === 3 &&
      profiles.includes(values.profile ?? "") &&
      formats.includes(values.format ?? "") &&
      /^[a-f0-9]{7,64}$/i.test(values.base ?? "")
    );
  }
  if (tokens.length !== 1) return false;
  switch (command) {
    case "fix":
      return Boolean(values.profile);
    case "compare":
      return Boolean(values.previous);
    case "exceptions":
      return /^\d{4}-\d{2}-\d{2}$/.test(values["as-of"] ?? "");
    default:
      return false;
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.log(usage);
} else {
  process.exitCode = usageError;
  let reserved = false;
  try {
    reserved = recognized(args);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
  console.error(
    reserved
      ? "not-implemented: scaffold only; no operation performed"
      : "Invalid command. Migrate to the new command surface (conform --help); no legacy aliases or modes.",
  );
}
