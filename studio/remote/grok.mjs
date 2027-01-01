import { isGrok } from './parameters.js';
const day = (at) => Math.floor((at + 28800000) / 86400000);

export function grokStatus(db, now = Date.now()) {
  const today = db.items.reduce(
    (n, item) =>
      n +
      (item.kind !== 'image' && isGrok(item.params)
        ? (item.receipts || []).filter((r) => day(r.at) === day(now)).length
        : 0),
    0,
  );
  const pending = db.tasks.filter(
    (t) => t.action !== 'image' && isGrok(t.params) && ['waiting', 'running'].includes(t.state),
  ).length;
  return { ...db.grokUsage, dirty: !!db.grokDirty, today, pending };
}

export function checkGrokApproval(enabled, params, count, request) {
  if (!isGrok(params)) return;
  if (!enabled) throw Error('UI Grok 暂未绑定，请联系管理员');
  if (request.grokRuns !== count) throw Error('UI 请重新确认 Grok 提交次数');
}
