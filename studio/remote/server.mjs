import { createAuth } from './auth.mjs';
import {
  db,
  pinSecret,
  digest,
  key,
  persist,
  text,
  ROOT,
  origin,
  fail,
  requireIt,
  HOME,
  find,
  dir,
  outFile,
} from './store.mjs';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { refresh, next } from './queue.mjs';
import { view } from './summary.mjs';
import { action } from './actions.mjs';
import { guidePayload } from './prompt-guide.js';
import { read } from '../creator/plan.mjs';
import { workLink, homepage } from './accounts.mjs';
import { gzipSync } from 'node:zlib';
import { preview } from './previews.mjs';
import { previewSource, warm } from './assets.mjs';
import { sendFile } from '../../core/render/serve.mjs';

const { login, sessionFor } = createAuth({ db, pinSecret, digest, key, persist, json, text });
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
const publicAssets = new Map();
for (const name of [
  'ui.js',
  'home.js',
  'editor.js',
  'review.js',
  'admin.js',
  'clicks.js',
  'interactions.js',
  'forms.js',
  'front.js',
  'download.js',
  'editor-tools.js',
  'ops.js',
  'guide.js',
  'prompt-guide.js',
  'review-helpers.js',
  'front.css',
  'parameters.js',
  'ui.css',
  'sample.jpg',
  'studio.webmanifest',
  'studio-icon.png',
]) {
  const file = path.join(ROOT, name === 'ui.css' ? 'studio/creator' : 'studio/remote', name);
  const body = fs.readFileSync(file);
  const contentType = {
    js: 'text/javascript',
    css: 'text/css',
    jpg: 'image/jpeg',
    png: 'image/png',
    webmanifest: 'application/manifest+json',
  }[name.split('.').pop()];
  publicAssets.set('/' + name, { body, contentType, etag: '"' + digest(body) + '"' });
}
const version = digest(Buffer.concat([...publicAssets.values()].map((a) => a.body))).slice(0, 16);
const versioned = (s) =>
  s.replace(/([\w-]+\.[\w]+)(?=['"])/g, (name) =>
    publicAssets.has('/' + name) ? name + '?v=' + version : name,
  );
for (const [url, asset] of publicAssets) {
  if (!url.endsWith('.js')) continue;
  asset.body = Buffer.from(versioned(asset.body.toString()));
  asset.etag = '"' + digest(asset.body) + '"';
}
const html = versioned(fs.readFileSync(path.join(ROOT, 'studio/remote/index.html'), 'utf8'));
function sendBytes(req, res, { body, contentType, etag }, cache) {
  res.setHeader('Cache-Control', cache);
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  try {
    const p = new URL(req.url, 'http://localhost').pathname;
    const reading = req.method === 'GET' || req.method === 'HEAD';
    if (reading && publicAssets.has(p)) {
      return sendBytes(
        req,
        res,
        publicAssets.get(p),
        req.url === p + '?v=' + version
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=0, must-revalidate',
      );
    }
    let b = {};
    if (req.method === 'POST') {
      if (
        req.headers.origin !== origin ||
        req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json'
      )
        return json(res, 403, { error: '请从工作台操作' });
      const maxBody = p === '/action' && sessionFor(req) ? 5600000 : 60000;
      let s = '';
      req.setEncoding('utf8');
      for await (const c of req) {
        s += c;
        if (s.length > maxBody) fail('内容过长');
      }
      b = JSON.parse(s);
    }
    if (p === '/login' && req.method === 'POST') return login(req, res, b);
    const session = sessionFor(req);
    const user = db.users.find((u) => u.id === session?.id && !u.disabled);
    if (reading && p === '/') {
      if (user) refresh();
      // Bootstrap under the same session and no-store policy as /data to save a full HTTP round trip.
      const initial = JSON.stringify(user ? view(user) : null).replaceAll('<', '\\u003c');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Vary: 'Cookie' });
      res.end(
        req.method === 'HEAD'
          ? undefined
          : html.replace(
              '<!--initial-->',
              () => '<script type="application/json" id="initial">' + initial + '</script>',
            ),
      );
      return;
    }
    if (!user) return json(res, 401, { error: '需要登录' });
    if (p === '/logout' && req.method === 'POST') {
      res.setHeader('Set-Cookie', 'vm=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0');
      db.sessions = db.sessions.filter((s) => s !== session);
      persist();
      return json(res, 200, {});
    }
    if (p === '/data') {
      refresh();
      return json(res, 200, view(user));
    }
    if (p === '/action' && req.method === 'POST') return json(res, 200, await action(user, b));
    if (reading && p === '/guide') return json(res, 200, guidePayload());
    if (reading && p === '/ops') {
      if (!user.groups.includes('puff')) return json(res, 403, { error: '未分配泡芙账号' });
      const part = new URL(req.url, 'http://localhost').searchParams.get('part');
      const sections = ['posts', 'teardowns', 'reviews', 'rules', 'changes', 'accounts'];
      requireIt(sections.includes(part), '栏目不存在');
      const source = read(path.join(HOME, 'puff-ops.json'));
      const counts = Object.fromEntries(sections.map((k) => [k, source[k].length]));
      const local = db.tasks
        .filter(
          (t) => t.action === 'post' && t.group === 'puff' && (user.id === 'admin' || t.actor === user.id),
        )
        .map((t) => ({
          title: db.items.find((i) => i.id === t.item)?.title,
          platform: t.platform === 'dy' ? '抖音' : 'YouTube',
          status: t.receipt ? '已有回执' : t.step,
          work: workLink(t.platform, t.receipt),
          home: t.account.home,
        }))
        .reverse();
      const group = db.groups.find((g) => g.id === 'puff');
      const homes = group
        ? ['dy', 'yt']
            .filter((k) => group[k] && homepage(group, k))
            .map((k) => ({
              name: group[k],
              platform: k === 'dy' ? '抖音' : 'YouTube',
              home: homepage(group, k),
            }))
        : [];
      const data = {
        homes,
        counts,
        syncedAt: source.syncedAt,
        rows: source[part],
        local: part === 'posts' ? local : [],
      };
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'gzip',
          Vary: 'Cookie, Accept-Encoding',
        });
        res.end(gzipSync(JSON.stringify(data)));
        return;
      }
      return json(res, 200, data);
    }
    const asset = p.match(/^\/preview\/([a-z0-9-]+)\/(image|result[0-3]|cover)\/(mini|thumb|view)\.webp$/);
    if (reading && asset) {
      const item = find(user, asset[1]);
      const file = await preview(previewSource(item, asset[2], asset[3]), asset[3]);
      const body = await fs.promises.readFile(file);
      res.setHeader('Vary', 'Cookie');
      return sendBytes(
        req,
        res,
        { body, contentType: 'image/webp', etag: '"' + digest(body) + '"' },
        'private, max-age=3600, must-revalidate',
      );
    }
    const m = p.match(/^\/media\/([a-z0-9-]+)\/(image|result[0-3]|zh|en|cover|zhSheet|enSheet)$/);
    if (m) {
      const item = find(user, m[1]);
      const download = new URL(req.url, 'http://localhost').searchParams.get('download') === '1';
      if (m[2].startsWith('result')) {
        const i = Number(m[2].slice('result'.length));
        requireIt(item.completed && ['clip', 'image'].includes(item.kind) && item.outputs[i]);
        const ext = item.outputs[i].format;
        res.setHeader(
          'Content-Disposition',
          (download ? 'attachment' : 'inline') + '; filename="' + item.id + '-' + i + '.' + ext + '"',
        );
        return sendFile(req, res, dir(item), path.basename(outFile(item, i)));
      }
      const media = {
        image: item.id + '.jpg',
        zh: 'out/' + item.id + '.mp4',
        en: 'out/' + item.id + '-en.mp4',
        cover: 'out/cover-3x4.jpg',
        zhSheet: 'out/zh-sheet.jpg',
        enSheet: 'out/en-sheet.jpg',
      };
      if (download) {
        const filename = item.id + '-' + m[2] + path.extname(media[m[2]]);
        res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
      }
      return sendFile(req, res, dir(item), media[m[2]]);
    }
    json(res, 404, { error: '未找到' });
  } catch (e) {
    const msg = e.message.startsWith('UI ')
      ? e.message.slice(3)
      : /^[\u4e00-\u9fa5]/.test(e.message)
        ? e.message.slice(0, 130)
        : '操作失败，请稍后再试';
    json(res, 400, { error: msg });
  }
});
server.listen(Number(process.env.STUDIO_PUBLIC_PORT || 19440), '127.0.0.1', () => {
  void (async () => {
    for (const i of db.items.slice(0, 12).reverse()) await warm(i);
  })();
  console.log('创作台已就绪', server.address().port);
  next();
});
