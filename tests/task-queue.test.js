import test from "node:test";
import assert from "node:assert/strict";
import { recoverInterruptedTasks, TASK_LEASE_MS } from "../src/task-queue.js";

test("keeps a recently active task leased and blocks another task", () => {
  const state = { tasks: [
    { id: "a", status: "in_progress", lastProgressAt: new Date(1_000_000).toISOString() },
    { id: "b", status: "queued" }
  ] };
  const result = recoverInterruptedTasks(state, 1_000_000 + 60_000);
  assert.equal(result.activeTask.id, "a");
  assert.deepEqual(result.recovered, []);
  assert.equal(state.tasks[1].status, "queued");
});

test("requeues a task after its progress lease expires", () => {
  const state = { tasks: [
    { id: "a", status: "review", lastProgressAt: new Date(1_000_000).toISOString() }
  ] };
  const result = recoverInterruptedTasks(state, 1_000_000 + TASK_LEASE_MS + 1);
  assert.equal(result.activeTask, null);
  assert.deepEqual(result.recovered, ["a"]);
  assert.equal(state.tasks[0].status, "queued");
  assert.equal(state.tasks[0].recoveryCount, 1);
});

test("leaves queued and terminal tasks unchanged", () => {
  const state = { tasks: [
    { id: "q", status: "queued" },
    { id: "done", status: "completed" },
    { id: "bad", status: "failed" }
  ] };
  const result = recoverInterruptedTasks(state, 9_000_000);
  assert.equal(result.activeTask, null);
  assert.deepEqual(result.recovered, []);
  assert.deepEqual(state.tasks.map(t => t.status), ["queued", "completed", "failed"]);
});

test("retries an active task with a missing or invalid progress timestamp", () => {
  const state = { tasks: [{ id: "old", status: "planning", lastProgressAt: "invalid" }] };
  const result = recoverInterruptedTasks(state, 9_000_000);
  assert.equal(result.activeTask, null);
  assert.deepEqual(result.recovered, ["old"]);
});
