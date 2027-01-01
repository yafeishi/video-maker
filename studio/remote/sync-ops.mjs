// Run from a scheduled local process. The HTTP service cannot supply arguments or run SSH.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { write } from '../creator/plan.mjs';
process.umask(0o077);
const home = process.env.STUDIO_DATA || path.join(os.homedir(), 'services/video-maker');
const host = process.env.PUFF_OPS_SSH_HOST || 'racknerd-vps';
const remoteDir = process.env.PUFF_OPS_REMOTE_DIR || '/workspace/puff-ops';
if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(host) || !/^\/[a-zA-Z0-9_./-]+$/.test(remoteDir))
  throw Error('请检查运营同步的 SSH 别名和绝对路径');
const remote = `cd ${remoteDir} && python3 -B -c 'import json,store; print(json.dumps(store.load_all(),ensure_ascii=False))' | gzip -c`;
const { stdout } = await promisify(execFile)(
  '/usr/bin/ssh',
  ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=12', host, remote],
  { maxBuffer: 4 * 1024 * 1024, timeout: 60000, encoding: 'buffer' },
);
const { gunzipSync } = await import('node:zlib');
const src = JSON.parse(gunzipSync(stdout, { maxOutputLength: 24 * 1024 * 1024 }));
const pick = (obj, keys) =>
  Object.fromEntries(
    keys
      .split(' ')
      .filter((k) => obj?.[k] != null)
      .map((k) => [k, obj[k]]),
  );
function platform(p) {
  if (!p) return null;
  return {
    ...pick(p, 'status published_at duration'),
    snapshots: (p.snapshots || []).map((s) =>
      pick(
        s,
        'at status plays likes comments shares favorites finish_rate bounce_2s followers_gained retention swipe_away',
      ),
    ),
  };
}
const posts = src.posts.concat(src.legacy).map((p) => ({
  ...pick(p, 'id date title_zh title_en topics period'),
  douyin: platform(p.platforms?.douyin),
  youtube: platform(p.platforms?.youtube),
}));
const data = {
  syncedAt: Date.now(),
  posts,
  teardowns: src.teardowns.map((t) =>
    pick(
      t,
      'id date title source_author source_stats hook_0_2s punchlines pacing voice subs cover_title vs_puff lessons actionable',
    ),
  ),
  reviews: src.reviews.map((t) =>
    pick(t, 'id date kind period conclusion best worst suggestions adopted body'),
  ),
  rules: src.rules.items.map((t) => pick(t, 'id since text')),
  rulesDate: src.rules.updated,
  changes: src.changelog.map((t) => pick(t, 'date change reason')),
  accounts: src.account_snapshots.map((t) =>
    pick(t, 'at account overview_period overview_note content_period content followers'),
  ),
};
for (const k of ['posts', 'teardowns', 'reviews', 'rules', 'changes', 'accounts']) {
  if (!Array.isArray(data[k]) || !data[k].length) throw Error('Incomplete source ' + k);
  data[k].sort((a, b) =>
    String(b.date || b.since || b.at || '').localeCompare(a.date || a.since || a.at || ''),
  );
}
fs.mkdirSync(home, { recursive: true, mode: 0o700 });
write(path.join(home, 'puff-ops.json'), data);
console.log(new Date().toISOString(), data.posts.length, 'records', data.posts[0].date);
