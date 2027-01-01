import { isGrok } from './parameters.js';

export function taskResource(task, item, grokProfile) {
  if (!item || (task.action === 'post' && !task.account?.profile)) return 'invalid';
  if (task.action === 'post') return 'profile:' + task.account.profile;
  if (task.action === 'build' && item.kind === 'cards') return 'local:render';
  return 'profile:' + (isGrok(item.params) ? grokProfile : 'paofu');
}

export function firstAvailable(db, busy, grokProfile) {
  for (const task of db.tasks) {
    if (task.state !== 'waiting') continue;
    const item = db.items.find((i) => i.id === task.item);
    const resource = taskResource(task, item, grokProfile);
    if (!busy.has(resource)) return { task, item, resource };
  }
}

// Retain receipts, recovery checkpoints and unresolved failures. Cut usage
// only at a pool boundary so a rolling 24-hour allowance never shifts.
export function compact(db, now) {
  const day = 86400000;
  db.sessions = db.sessions.filter((s) => s.until > now);
  const cutoff = db.tasks.length - 500;
  db.tasks = db.tasks.filter((t, i) => i >= cutoff || t.action === 'post' || t.state !== 'done');
  const boundary = new Map();
  // Keep the full cycle crossing the cutoff, even with continuous daily use.
  const start = now - 30 * day;
  for (const e of db.usage.filter((e) => e.at < start).sort((a, b) => a.at - b.at)) {
    if (!boundary.has(e.pool) || e.at >= boundary.get(e.pool) + day) boundary.set(e.pool, e.at);
  }
  db.usage = db.usage.filter((e) => {
    const cycle = boundary.get(e.pool);
    return e.at >= start || (cycle + day > start && e.at >= cycle);
  });
}

export function persistence(db, write, delay = 250) {
  let timer, lastCleanup;
  function persist() {
    clearTimeout(timer);
    timer = undefined;
    const now = Date.now();
    if (!lastCleanup || now - lastCleanup >= 3600000) {
      compact(db, now);
      lastCleanup = now;
    }
    write(db);
  }
  function progress() {
    timer ??= setTimeout(persist, delay).unref();
  }
  return { persist, progress };
}
