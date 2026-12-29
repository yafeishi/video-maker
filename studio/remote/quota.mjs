import { pool, labels } from './parameters.js';
// https://support.google.com/flow/answer/16729550?hl=en
const limits = {
  PRO: { '2K': 75, '1K': 150 },
  PLUS: { '2K': 75, '1K': 150 },
  ULTRA: { '2K': 300, '1K': 600 },
};
export function quota(db, now = Date.now()) {
  const day = 24 * 3600000;
  return Object.keys(labels).map((name) => {
    const history = db.usage.filter((e) => e.pool === name).sort((a, b) => a.at - b.at);
    let start = 0,
      used = 0;
    for (const event of history) {
      if (!start || event.at >= start + day) {
        start = event.at;
        used = 0;
      }
      used += event.count;
    }
    if (now >= start + day) {
      used = 0;
      start = 0;
    }
    const pending = db.tasks
      .filter(
        (t) =>
          t.action === 'image' &&
          !t.generated &&
          t.params &&
          pool(t.params) === name &&
          ['running', 'waiting'].includes(t.state),
      )
      .reduce((n, t) => n + t.params.count, 0);
    const today = history
      .filter((e) => Math.floor((e.at + 28800000) / day) === Math.floor((now + 28800000) / day))
      .reduce((n, e) => n + e.count, 0);
    const manual = history
      .filter((e) => e.manual && Math.floor((e.at + 28800000) / day) === Math.floor((now + 28800000) / day))
      .reduce((n, e) => n + e.count, 0);
    return {
      name,
      today,
      manual,
      limit: limits[db.balance?.plan]?.[name] ?? null,
      used,
      pending,
      reset: start ? start + day : null,
    };
  });
}
