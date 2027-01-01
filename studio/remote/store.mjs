import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs';
import { write, read, savePlan } from '../creator/plan.mjs';
import { persistence } from './scheduling.mjs';
import { homepage } from './accounts.mjs';

process.umask(0o077);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HOME = process.env.STUDIO_DATA || path.join(os.homedir(), 'services/video-maker');
const origin = process.env.STUDIO_ORIGIN || 'https://studio.danghb.cn';
const run = promisify(execFile);
const key = () => randomBytes(24).toString('base64url');
const digest = (s) => createHash('sha256').update(s).digest('hex');
const dbFile = path.join(HOME, 'studio.json');
const files = path.join(HOME, 'films');
fs.mkdirSync(files, { recursive: true, mode: 0o700 });
const adminFile = path.join(HOME, '管理员登录码.txt');
const groups = [
  { id: 'puff', label: '泡芙', profile: 'paofu', dy: '', yt: '', channel: '' },
  { id: 'second', label: '第二组', profile: '', dy: '', yt: '', channel: '' },
];
if (!fs.existsSync(dbFile)) {
  const code = key();
  fs.writeFileSync(adminFile, code + '\n', { mode: 0o600, flag: 'wx' });
  write(dbFile, {
    users: [{ id: 'admin', name: '管理员', code: digest(code), groups: ['puff', 'second'] }],
    groups,
    items: [],
    sessions: [],
    tasks: [],
  });
}
const db = read(dbFile);
const grokFile = path.join(HOME, 'grok-binding.json');
const grokAccount = fs.existsSync(grokFile) ? read(grokFile) : null;
const grokEnabled = !!(grokAccount?.profile && /^[a-f0-9]{64}$/.test(grokAccount?.identity));
const pinSecret = db.users.some((u) => u.pin) ? fs.readFileSync(path.join(HOME, 'studio-pin.key')) : null;
db.usage ??= [];
const { persist, progress } = persistence(db, (value) => write(dbFile, value));
const safeUser = (u) => ({ id: u.id, name: u.name, groups: u.groups, disabled: u.disabled || false });
const dir = (item) => path.join(files, item.id);
const fail = (message) => {
  throw new Error('UI ' + message);
};
function requireIt(value, message = '此操作暂时不可用') {
  if (!value) fail(message);
}
function text(value, max = 200) {
  requireIt(typeof value === 'string' && value.trim().length <= max, '请检查字数');
  return value.trim();
}
const allowed = (user, item) => user.id === 'admin' || item.owner === user.id;
const find = (user, id) => {
  const item = db.items.find((row) => row.id === id);
  requireIt(item && allowed(user, item), '未找到项目');
  return item;
};
function account(user, id, platform) {
  const g = db.groups.find((x) => x.id === id);
  requireIt(
    user &&
      !user.disabled &&
      g &&
      user.groups.includes(id) &&
      ['dy', 'yt'].includes(platform) &&
      g.profile &&
      g[platform] &&
      homepage(g, platform),
    '请先由管理员分配并绑定账号',
  );
  return { profile: g.profile, name: g[platform], channel: g.channel, home: homepage(g, platform) };
}
// The version travels with the rendered option, never with a later poll's group data.
function binding(g, platform) {
  return digest(JSON.stringify([g.id, g.version, g.profile, platform, g[platform], homepage(g, platform)]));
}
function destination(dest, platform) {
  return digest(
    JSON.stringify([platform, platform === 'yt' ? dest.channel : dest.home || dest.dyHome || dest.profile]),
  );
}
const ref =
  process.env.PUFF_REFERENCE ||
  path.join(
    process.env.PUFF_REFERENCE_DIR || path.join(ROOT, '../交接/bichon-puff-character'),
    'v5.2/泡芙V5.2-坐姿顺毛.png',
  );
const mediaRun = (cmd, args, opts = {}) =>
  run(cmd, args, { timeout: 480000, cwd: ROOT, env: { ...process.env, WORKBENCH_ROOT: ROOT }, ...opts });
const outFile = (item, i = 0) => path.join(dir(item), 'result-' + i + '.' + item.outputs[i].format);
const selectedFile = (item, english = false) =>
  item.kind === 'clip'
    ? outFile(item, item.pick)
    : path.join(dir(item), 'out', item.id + (english ? '-en' : '') + '.mp4');
const activeDraft = new Set();
function savePlanWithRoot(plan, user) {
  return savePlan(ROOT, null, plan, files, user.id === 'admin' ? undefined : '');
}

export {
  dir,
  db,
  destination,
  outFile,
  grokEnabled,
  safeUser,
  allowed,
  binding,
  requireIt,
  ref,
  persist,
  grokAccount,
  digest,
  mediaRun,
  ROOT,
  fail,
  account,
  selectedFile,
  key,
  progress,
  text,
  activeDraft,
  savePlanWithRoot,
  files,
  find,
  pinSecret,
  origin,
  HOME,
};
