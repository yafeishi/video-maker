// Standalone Safari may navigate the only window to an MP4 and leave no Back button.
// Keep the editor mounted. File sharing needs a fresh tap after the fetch finishes.
export function downloadMedia(dialog, path, label) {
  const url = path + '?download=1';
  const native = window.webkit?.messageHandlers?.signedOut;
  const mobile = navigator.standalone || matchMedia('(display-mode: standalone), (pointer: coarse)').matches;

  function attachment() {
    const link = document.createElement('a');
    link.href = url;
    link.download = '';
    if (!native) {
      link.target = '_blank';
      link.rel = 'noopener';
    }
    document.body.append(link);
    link.click();
    link.remove();
  }
  if (native || !mobile) return attachment();
  if (dialog.open) return;

  dialog.innerHTML = `<section class="stack">
    <div class="spread"><h2></h2><button type="button" class="quiet" autofocus>返回作品</button></div>
    <p role="status"></p>
    <button type="button" class="primary" disabled>正在准备…</button>
  </section>`;
  const status = dialog.querySelector('p');
  const save = dialog.querySelector('.primary');
  const controller = new AbortController();
  dialog.querySelector('h2').textContent = label;
  dialog.querySelector('.quiet').onclick = () => dialog.close();
  const close = () => dialog.close();
  window.addEventListener('hashchange', close);
  dialog.addEventListener(
    'close',
    () => {
      controller.abort();
      window.removeEventListener('hashchange', close);
      save.onclick = null;
      if (dialog.contains(save)) dialog.replaceChildren();
    },
    { once: true },
  );
  dialog.showModal();

  function fallback(message) {
    status.textContent = message;
    save.disabled = false;
    save.textContent = '下载到文件';
    save.onclick = attachment;
  }
  async function prepare() {
    status.textContent = '正在读取原件，点“返回作品”可取消。';
    save.disabled = true;
    save.textContent = '正在准备…';
    if (!navigator.share || !navigator.canShare) return fallback('请使用浏览器下载，完成后返回作品。');
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (response.status === 401) {
        status.textContent = '登录已过期，请返回作品重新登录。';
        save.hidden = true;
        return;
      }
      if (!response.ok) throw Error();
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      if (!blob.size || !/^(video|image)\//.test(blob.type)) throw Error();
      const name = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1];
      const file = new File([blob], name || (blob.type.startsWith('video/') ? 'video.mp4' : 'image.jpg'), {
        type: blob.type,
      });
      const share = { files: [file] };
      if (!navigator.canShare(share)) return fallback('此设备不支持分享该文件，可直接下载。');
      status.textContent = '在系统菜单中选择保存到相册或“存储到文件”。';
      save.textContent = '保存或分享';
      save.disabled = false;
      save.onclick = async () => {
        save.disabled = true;
        try {
          await navigator.share(share);
          if (!controller.signal.aborted) dialog.close();
        } catch (error) {
          if (controller.signal.aborted) return;
          if (error.name === 'AbortError') dialog.close();
          else fallback('未能打开系统分享菜单，可直接下载。');
        }
      };
    } catch {
      if (controller.signal.aborted) return;
      status.textContent = '原件读取失败，请检查网络后重试。';
      save.disabled = false;
      save.textContent = '重试';
      save.onclick = prepare;
    }
  }
  return prepare();
}
