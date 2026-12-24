import assert from "node:assert/strict";
import test from "node:test";
import { diagnose } from "../scripts/ci-supersession.mjs";

const main = "refs/heads/main";
const head = "a".repeat(40);

function run(number, overrides = {}) {
  return {
    id: 1000 + number,
    run_number: number,
    run_attempt: 1,
    repository: { full_name: "clockwork-kitten/conform" },
    workflow_id: 465836224,
    path: ".github/workflows/check.yml",
    event: "pull_request",
    pull_requests: [{ number: 7 }],
    head_branch: "main",
    head_sha: number === 3 ? head : "b".repeat(40),
    status: "queued",
    referenced_workflows: [],
    ...overrides,
  };
}

function snapshot(runs, target = "7", finalHead = head, count = runs.length) {
  let listed = false;
  return diagnose(target, (path, ...flags) => {
    const sha = listed ? finalHead : head;
    if (path === "git/ref/heads/main") return { object: { sha } };
    if (path === "pulls/7") return { state: "open", head: { sha } };
    const event = target === main ? "push" : "pull_request";
    assert.equal(
      path,
      `actions/workflows/465836224/runs?event=${event}&per_page=100`,
    );
    assert.deepEqual(flags, ["--paginate", "--slurp"]);
    listed = true;
    return [runs.slice(0, 1), runs.slice(1)].map((workflow_runs) => ({
      total_count: count,
      workflow_runs,
    }));
  });
}

for (const [target, event] of [
  ["7", "pull_request"],
  [main, "push"],
]) {
  test(`${event}: rapid updates ordered independently of delivery`, () => {
    const report = snapshot(
      [
        run(2, { event, status: "in_progress" }),
        run(3, { event }),
        run(1, { event, status: "pending" }),
        run(4, {
          event,
          path: undefined,
          head_branch: "other",
          pull_requests: [{ number: 8 }],
        }),
      ],
      target,
    );
    assert.equal(report.latest, 1003);
    assert.deepEqual(report.stale, [1002, 1001]);
    assert.equal(report.cancellation, "withheld");
  });

  test(`${event}: incomplete newer identity blocks an otherwise stale report`, () => {
    for (const change of [
      { path: undefined },
      { path: " " },
      { repository: null },
      { repository: {} },
      { workflow_id: undefined },
      { workflow_id: "465836224" },
      { event: null },
      { head_branch: [], pull_requests: [null] },
    ]) {
      const report = snapshot(
        [run(1, { event }), run(3, { event }), run(4, { event, ...change })],
        target,
      );
      assert.equal(report.latest, undefined);
      assert.deepEqual(report.stale, []);
      assert.equal(report.cancellation, "withheld");
    }
  });
}

test("other scopes, protected callers, approvals and completed work are excluded", () => {
  for (const change of [
    { event: "push" },
    { event: "workflow_dispatch" },
    { event: "workflow_call" },
    { event: "release", head_sha: head },
    { path: ".github/workflows/release.yml" },
    { referenced_workflows: [{ path: "verify-public.yml" }] },
    { repository: { full_name: "other/conform" } },
    { workflow_id: 1 },
    { status: "waiting" },
    { status: "completed" },
    { head_sha: head },
  ]) {
    const report = snapshot([run(1, change), run(3)]);
    assert.equal(report.latest, 1003);
    assert.deepEqual(report.stale, []);
  }
  assert.throws(() => diagnose("refs/tags/main"), /Expected/);
});

test("old retries cannot displace pending or running work; latest retry refuses", () => {
  for (const run_attempt of [2, 3, 4]) {
    for (const status of ["pending", "in_progress"]) {
      const report = snapshot([run(3, { status }), run(1, { run_attempt })]);
      assert.equal(report.latest, 1003);
      assert.deepEqual(report.stale, []);
    }
    assert.equal(snapshot([run(1), run(3, { run_attempt })]).latest, undefined);
  }
});

test("delayed old head, changed head and uncertain inventories refuse", () => {
  for (const report of [
    snapshot([run(1), run(3), run(4)]),
    snapshot([run(1), run(3)], "7", "c".repeat(40)),
    snapshot([run(1), run(3)], "7", head, 3),
    snapshot([run(1), run(3), run(4, { pull_requests: [] })]),
    snapshot([run(1), run(3), run(4, { run_number: 3 })]),
    snapshot([run(1), run(3), run(4, { id: 1003 })]),
  ]) {
    assert.equal(report.latest, undefined);
    assert.deepEqual(report.stale, []);
    assert.equal(report.cancellation, "withheld");
  }
});
