import test from "node:test";
import assert from "node:assert/strict";
import { boundState } from "../src/state-limits.js";

test("bounds task, activity, and chat history while retaining newest entries", () => {
  const state = {
    tasks: Array.from({ length: 105 }, (_, i) => ({ id: String(i) })),
    activity: Array.from({ length: 205 }, (_, i) => ({ text: String(i) })),
    chat: Array.from({ length: 85 }, (_, i) => ({ text: String(i) }))
  };
  const removed = boundState(state);
  assert.equal(state.tasks.length, 100);
  assert.equal(state.tasks[0].id, "0");
  assert.equal(removed.length, 5);
  assert.equal(removed[0].id, "100");
  assert.equal(state.activity.length, 200);
  assert.equal(state.activity[0].text, "0");
  assert.equal(state.chat.length, 80);
  assert.equal(state.chat[0].text, "5");
});

test("normalizes missing history collections", () => {
  const state = {};
  assert.deepEqual(boundState(state), []);
  assert.deepEqual(state.tasks, []);
  assert.deepEqual(state.activity, []);
  assert.deepEqual(state.chat, []);
});
