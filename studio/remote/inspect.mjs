// Read the bindings without booting the HTTP service or resuming any queued tasks.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ego } from './ego.mjs';
import { homepage } from './accounts.mjs';

export async function inspect(db, grok, run = ego) {
  if (db.tasks.some((t) => ['running', 'waiting'].includes(t.state))) throw Error('请在制作队列空闲时巡检');
  const results = [];
  async function check(label, params) {
    if (!params) return results.push([label, '未绑定']);
    try {
      await run({ ...params, id: randomUUID().slice(0, 12), inspectOnly: true });
      results.push([label, '正常']);
    } catch {
      results.push([label, '请核对登录状态和页面结构']);
    }
  }
  await check('Flow', { type: 'quota', profile: 'paofu' });
  await check(
    'Grok',
    grok?.profile && grok.identity && { type: 'grokUsage', profile: grok.profile, identity: grok.identity },
  );
  for (const [index, group] of db.groups.entries()) {
    for (const type of ['dy', 'yt']) {
      const name = group[type];
      const label = '账号组 ' + (index + 1) + ' · ' + (type === 'dy' ? '抖音' : 'YouTube');
      await check(
        label,
        group.profile &&
          name &&
          homepage(group, type) && {
            type,
            profile: group.profile,
            account: { name, channel: group.channel },
          },
      );
    }
  }
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const home = process.env.STUDIO_DATA || path.join(os.homedir(), 'services/video-maker');
  const read = (file) => JSON.parse(fs.readFileSync(path.join(home, file), 'utf8'));
  try {
    const db = read('studio.json');
    const grok = fs.existsSync(path.join(home, 'grok-binding.json')) ? read('grok-binding.json') : null;
    for (const [label, status] of await inspect(db, grok)) {
      console.log(label, status);
      if (status !== '正常' && status !== '未绑定') process.exitCode = 1;
    }
  } catch {
    console.error('巡检未启动，请检查本机绑定文件并确认制作队列空闲');
    process.exitCode = 1;
  }
}
