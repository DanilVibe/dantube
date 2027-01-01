export function boundState(state) {
  state.tasks = Array.isArray(state.tasks) ? state.tasks : [];
  state.activity = Array.isArray(state.activity) ? state.activity.slice(0, 200) : [];
  state.chat = Array.isArray(state.chat) ? state.chat.slice(-80) : [];
  const removedTasks = state.tasks.slice(100);
  state.tasks = state.tasks.slice(0, 100);
  return removedTasks;
}
