export const ACTIVE_TASK_STATUSES = new Set(["planning", "in_progress", "review"]);
export const TASK_LEASE_MS = 45 * 60 * 1000;

/**
 * Return an active task if its progress lease is still valid. Stale active
 * tasks are re-queued so a Durable Object alarm can retry them after a crash.
 * Model inference is at-least-once: an interrupted call may be repeated.
 */
export function recoverInterruptedTasks(state, now = Date.now(), leaseMs = TASK_LEASE_MS) {
  let activeTask = null;
  const recovered = [];
  for (const task of state.tasks || []) {
    if (!ACTIVE_TASK_STATUSES.has(task.status)) continue;
    const progressAt = Date.parse(task.lastProgressAt || task.createdAt || "");
    const age = Number.isFinite(progressAt) ? now - progressAt : leaseMs;
    if (age >= 0 && age < leaseMs) {
      activeTask = task;
      continue;
    }
    task.status = "queued";
    task.recoveryCount = (task.recoveryCount || 0) + 1;
    task.lastRecoveredAt = new Date(now).toISOString();
    recovered.push(task.id);
  }
  return { activeTask, recovered };
}
