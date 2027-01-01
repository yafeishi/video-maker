import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve } from './serve.mjs';
import { renderSegments } from './encode.mjs';
import sharp from 'sharp';

function home(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-encode-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('分段 ffmpeg 退出非零、缺失或管道中断时清理全部 worker，保留上一版', { timeout: 15000 }, async (t) => {
  const dir = home(t),
    out = path.join(dir, 'video.mp4');
  writeFileSync(out, 'previous');
  const old = process.env.PATH;
  t.after(() => {
    process.env.PATH = old;
  });
  process.env.PATH = dir;
  let closed = 0;
  const run = () =>
    renderSegments({
      total: 8,
      workers: 2,
      fps: 24,
      out,
      progress() {},
      open: async () => ({
        browser: { close: () => closed++ },
        page: { evaluate: async () => {}, screenshot: async () => Buffer.alloc(262144) },
      }),
    });
  await assert.rejects(run, /ENOENT/);
  writeFileSync(path.join(dir, 'ffmpeg'), '#!/bin/sh\necho disk-full >&2\nexit 7\n', { mode: 0o700 });
  await assert.rejects(run, /disk-full/);
  assert.equal(closed, 4);
  assert.equal(readFileSync(out, 'utf8'), 'previous');
  assert.deepEqual(readdirSync(dir).sort(), ['ffmpeg', 'video.mp4']);
});

test('多段真实编码成功后原子替换目标，临时文件已清理', async (t) => {
  const dir = home(t),
    out = path.join(dir, 'video.mp4');
  const frame = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'blue' } })
    .jpeg()
    .toBuffer();
  let done = 0;
  await renderSegments({
    total: 4,
    workers: 2,
    fps: 2,
    out,
    progress() {
      done++;
    },
    open: async () => ({
      browser: { close() {} },
      page: { evaluate: async () => {}, screenshot: async () => frame },
    }),
  });
  assert.equal(done, 4);
  assert.deepEqual(readdirSync(dir), ['video.mp4']);
  assert.equal(readFileSync(out).toString('ascii', 4, 8), 'ftyp');
});

test('外部影片挂载仅在创建 URL 的服务实例可用', async (t) => {
  const dir = home(t),
    root = path.join(dir, 'root');
  mkdirSync(root);
  writeFileSync(path.join(dir, 'index.html'), 'outside');
  const a = await serve(root),
    b = await serve(root);
  t.after(() => {
    a.server.close();
    b.server.close();
  });
  const link = new URL(a.pageURL(dir));
  assert.equal(await (await fetch(link)).text(), 'outside');
  link.port = b.port;
  assert.equal((await fetch(link)).status, 404);
});
