export function validShotCount(shots, seconds) {
  return Array.isArray(shots) && shots.length >= 2 && shots.length <= Math.min(16, seconds * 2);
}
export function normalizeDurations(shots, seconds, field = 'duration') {
  const valid = shots.every((s) => {
    const d = Number(s[field]);
    return Number.isFinite(d) && d >= 0.5 && d <= seconds && Math.abs(d * 10 - Math.round(d * 10)) <= 0.001;
  });
  if (valid) {
    const total = shots.reduce((a, s) => a + Number(s[field]), 0);
    if (Math.abs(total - seconds) <= 0.001) {
      shots.forEach((s) => {
        s[field] = Math.round(Number(s[field]) * 10) / 10;
      });
      return;
    }
  }
  const weights = shots.map((s) => (Number(s[field]) > 0 ? Number(s[field]) : 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  let cursor = 0,
    prev = 0;
  shots.forEach((s, i) => {
    cursor += weights[i];
    const end = Math.round(((seconds * 10 - 5 * weights.length) * cursor) / sum);
    s[field] = (end - prev + 5) / 10;
    prev = end;
  });
}
