import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

async function encode(frames, filename, fps) {
  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-xerror',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-c:v',
      'mjpeg',
      '-i',
      '-',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '14',
      '-pix_fmt',
      'yuv420p',
      filename,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );
  let stderr = '',
    failure;
  ff.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-8192);
  });
  ff.on('error', (error) => {
    failure = error;
  });
  // Register close before writing. A failed spawn or EPIPE can finish before the last frame.
  const closed = new Promise((resolve) => ff.once('close', (code, signal) => resolve({ code, signal })));
  try {
    await pipeline(frames, ff.stdin);
  } catch (error) {
    failure ??= error;
    if (error.code !== 'EPIPE' && ff.exitCode === null && ff.pid) ff.kill();
  }
  const { code, signal } = await closed;
  if (failure || code !== 0) {
    throw Error(
      ['ffmpeg', path.basename(filename), signal || code, failure?.message, stderr.trim()]
        .filter((part) => part != null)
        .join(' '),
      { cause: failure },
    );
  }
}

export async function renderSegments({ open, total, workers, fps, out, progress }) {
  if (!Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(workers) || workers < 1)
    throw Error('帧数和并行数必须是正整数');
  const tmp = fs.mkdtempSync(path.join(path.dirname(out), '.render-'));
  const per = Math.ceil(total / workers);
  const names = Array.from({ length: Math.ceil(total / per) }, (_, i) => 'seg_' + i + '.mp4');
  let failed;
  async function worker(name, index) {
    let browser;
    try {
      const film = await open();
      browser = film.browser;
      async function* frames() {
        for (let i = index * per; i < Math.min((index + 1) * per, total); i++) {
          if (failed) throw failed;
          await film.page.evaluate((t) => window.render(t), i / fps);
          yield await film.page.screenshot({ type: 'jpeg', quality: 95 });
          progress();
        }
      }
      await encode(frames(), path.join(tmp, name), fps);
      film.checkPage?.();
    } catch (error) {
      failed ??= error;
    } finally {
      try {
        await browser?.close();
      } catch (error) {
        failed ??= error;
      }
    }
  }
  try {
    await Promise.all(names.map(worker));
    if (failed) throw failed;
    const list = path.join(tmp, 'segs.txt');
    const ready = path.join(tmp, 'complete' + (path.extname(out) || '.mp4'));
    fs.writeFileSync(list, names.map((name) => "file '" + name + "'").join('\n'));
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-xerror',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      list,
      '-c',
      'copy',
      ready,
    ]);
    fs.renameSync(ready, out);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
