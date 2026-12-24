import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const repository = "clockwork-kitten/conform";
const workflow = 465836224;
const sha = /^[0-9a-f]{40}$/;
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const text = (value) =>
  typeof value === "string" && value.trim() === value && value.length > 0;

function scopeOf(run, event, target) {
  const pr =
    Array.isArray(run.pull_requests) && run.pull_requests.length === 1
      ? run.pull_requests[0]?.number
      : undefined;
  const fields = [
    [run.repository?.full_name, repository, text],
    [run.workflow_id, workflow, positive],
    [run.path, ".github/workflows/check.yml", text],
    [run.event, event, text],
    // check.yml admits only branch pushes to main, never tags.
    event === "push"
      ? [run.head_branch, "main", text]
      : [pr, Number(target), positive],
  ];
  let scope = "matching";
  for (const [value, expected, valid] of fields) {
    if (!valid(value)) scope = "unknown";
    else if (value !== expected) return "other";
  }
  return scope;
}

function get(path, ...flags) {
  return JSON.parse(
    execFileSync(
      "gh",
      ["api", "--method", "GET", `repos/${repository}/${path}`, ...flags],
      {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      },
    ),
  );
}

/** Report older first attempts; this snapshot is never authority to cancel. */
export function diagnose(target, read = get) {
  const push = target === "refs/heads/main";
  if (!push && (!/^[1-9]\d*$/.test(target) || !positive(Number(target)))) {
    throw new Error("Expected an open PR number or refs/heads/main");
  }
  const event = push ? "push" : "pull_request";
  function currentHead() {
    if (push) return read("git/ref/heads/main").object.sha;
    const pr = read(`pulls/${target}`);
    if (pr.state !== "open") throw new Error("Expected an open PR");
    return pr.head.sha;
  }

  const head = currentHead();
  const report = { event, target, head, cancellation: "withheld", stale: [] };
  const pages = read(
    `actions/workflows/${workflow}/runs?event=${event}&per_page=100`,
    "--paginate",
    "--slurp",
  );
  const runs = pages.flatMap((page) => page.workflow_runs);
  if (
    !pages.length ||
    pages.some((page) => page.total_count !== runs.length) ||
    runs.some((run) => !positive(run.id) || !positive(run.run_number)) ||
    new Set(runs.map((run) => run.id)).size !== runs.length ||
    new Set(runs.map((run) => run.run_number)).size !== runs.length
  ) {
    return { ...report, reason: "incomplete or ambiguous run inventory" };
  }

  const scoped = runs.map((run) => ({
    run,
    scope: scopeOf(run, event, target),
  }));
  const [latest, ...older] = scoped
    .filter(({ scope }) => scope === "matching")
    .map(({ run }) => run)
    .sort((a, b) => b.run_number - a.run_number);
  if (
    !latest ||
    !sha.test(head) ||
    latest.head_sha !== head ||
    currentHead() !== head ||
    latest.run_attempt !== 1 ||
    latest.referenced_workflows?.length !== 0 ||
    scoped.some(
      ({ run, scope }) =>
        run.run_number > latest.run_number && scope === "unknown",
    )
  ) {
    return {
      ...report,
      reason: "unverified head, run identity, caller or attempt",
    };
  }

  const stale = older
    .filter(
      (run) =>
        run.run_attempt === 1 &&
        run.referenced_workflows?.length === 0 &&
        ["queued", "pending", "in_progress"].includes(run.status) &&
        sha.test(run.head_sha) &&
        run.head_sha !== head,
    )
    .map((run) => run.id);
  return { ...report, latest: latest.id, stale, reason: "read-only snapshot" };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.stdout.write(`${JSON.stringify(diagnose(process.argv[2]))}\n`);
}
