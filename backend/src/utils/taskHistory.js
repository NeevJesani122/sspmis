export function createInitialHistory(text) {
  return {
    activity: [{
      icon: "🟢",
      text,
      time: new Date().toISOString()
    }],
    comments: []
  };
}

export function addActivity(history, entry) {
  const safe = history || { activity: [], comments: [] };
  safe.activity = Array.isArray(safe.activity) ? safe.activity : [];
  safe.comments = Array.isArray(safe.comments) ? safe.comments : [];
  safe.activity.push({
    ...entry,
    time: entry.time || new Date().toISOString()
  });
  return safe;
}
