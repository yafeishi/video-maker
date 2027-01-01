import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadMedia } from './download.js';

function setup(t) {
  const nodes = { p: {}, h2: {}, '.primary': {}, '.quiet': {} };
  const dialog = Object.assign(new EventTarget(), {
    querySelector: (k) => nodes[k],
    contains: () => true,
    replaceChildren() {},
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    },
  });
  const links = [];
  const env = {
    window: new EventTarget(),
    navigator: { standalone: true, canShare: () => true, share: async () => {} },
    document: {
      body: { append() {} },
      createElement: () => ({
        click() {
          links.push(this);
        },
        remove() {},
      }),
    },
    fetch: async () =>
      new Response(new Blob(['video'], { type: 'video/mp4' }), {
        headers: { 'Content-Disposition': 'attachment; filename="clip.mp4"' },
      }),
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => (previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]));
  }
  return {
    start: () => downloadMedia(dialog, '/media/clip/result0', '下载视频'),
    dialog,
    links,
    back: nodes['.quiet'],
    save: nodes['.primary'],
  };
}

test('主屏幕保存成功或取消均留在原作品，不打开裸视频', async (t) => {
  const { start, dialog, save, links } = setup(t);
  for (const cancel of [true, false]) {
    let file;
    navigator.share = async (share) => {
      file = share.files[0];
      if (cancel) throw new DOMException('cancel', 'AbortError');
    };
    await start();
    assert.equal(dialog.open, true);
    await save.onclick();
    assert.equal(file.name, 'clip.mp4');
    assert.equal(file.type, 'video/mp4');
    assert.equal(dialog.open, false);
    assert.equal(links.length, 0);
  }
});

test('准备中可返回并终止传输，下载失败后可重试，切换作品时关闭', async (t) => {
  const { start, dialog, save, back } = setup(t);
  const original = fetch;
  let signal;
  globalThis.fetch = async (_, options) => {
    signal = options.signal;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  const pending = start();
  back.onclick();
  await pending;
  assert.equal(signal.aborted, true);
  assert.equal(dialog.open, false);
  globalThis.fetch = async () => new Response(null, { status: 503 });
  await start();
  assert.equal(save.textContent, '重试');
  globalThis.fetch = original;
  await save.onclick();
  assert.equal(save.textContent, '保存或分享');
  window.dispatchEvent(new Event('hashchange'));
  assert.equal(dialog.open, false);
});

test('不支持文件分享时下载附件，原生端交给 WKDownload', async (t) => {
  const { start, dialog, save, back, links } = setup(t);
  navigator.canShare = () => false;
  await start();
  save.onclick();
  assert.equal(links[0].target, '_blank');
  assert.equal(links[0].href, '/media/clip/result0?download=1');
  back.onclick();
  window.webkit = { messageHandlers: { signedOut: {} } };
  await start();
  assert.equal(dialog.open, false);
  assert.equal(links[1].target, undefined);
  assert.equal(links[1].href, links[0].href);
});
