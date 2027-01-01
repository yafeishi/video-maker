// 渲视频：node core/render/video.mjs <film> [--fps 24] [--workers 3] [--q 'k=v'] [--out <film>/out/video.mp4]
// 每个 worker 一个独立浏览器，JPEG 截图经管道交给 ffmpeg；最后无损拼接
// 多部片并行时 workers 保持 3，单独渲染可按 CPU 核数开大
import fs from 'fs';
import os from 'os';
import path from 'path';
import { renderSegments } from './encode.mjs';
import { openFilm, closeServer } from './page.mjs';

const args = process.argv.slice(2),
  opt = (k, d) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : d;
  };
const dir = args[0];
if (!dir) {
  console.error('usage: node core/render/video.mjs <film> [--fps 24] [--workers 3]');
  process.exit(2);
}
const FPS = +opt('--fps', 24),
  WK = +opt('--workers', Math.max(1, Math.min(3, os.cpus().length - 1))),
  Q = opt('--q', '');
const outDir = path.join(dir, 'out');
fs.mkdirSync(outDir, { recursive: true });
const out = opt('--out', path.join(outDir, 'video.mp4'));

const open = () => openFilm(dir, { q: Q });
try {
  const probe = await open();
  let duration;
  try {
    duration = await probe.page.evaluate(() => window.DUR);
  } finally {
    await probe.browser.close();
  }
  const total = Math.round(duration * FPS),
    t0 = Date.now();
  let done = 0;
  console.log('render', dir, duration, 'seconds', FPS, 'fps', total, 'frames', WK, 'workers');
  await renderSegments({
    open,
    total,
    workers: WK,
    fps: FPS,
    out,
    progress() {
      if (++done % 48 === 0)
        console.log('progress', done + '/' + total, ((Date.now() - t0) / 1000).toFixed(0) + 's');
    },
  });
  console.log('done', out, total, 'frames', ((Date.now() - t0) / 1000).toFixed(0) + 's');
} finally {
  await closeServer();
}
