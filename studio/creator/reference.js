// 只在浏览器内解码，发送前先展示实际抽样图。开头密采，后半段按比例取样。
export async function sample(file) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const url = URL.createObjectURL(file);
  function wait(event) {
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => end(false), 12000);
      const end = (success) => {
        clearTimeout(timer);
        video['on' + event] = video.onerror = null;
        if (success) ok();
        else fail(new Error('视频解码失败，请使用浏览器能播放的 MP4'));
      };
      video['on' + event] = () => end(true);
      video.onerror = () => end(false);
    });
  }
  try {
    const ready = wait('loadeddata');
    video.src = url;
    await ready;
    const d = video.duration;
    if (!Number.isFinite(d) || d < 1) throw new Error('请选取至少一秒的视频');
    const head = Math.min(d * 0.4, 3);
    const times = [0, head / 4, head / 2, head, ...[0.22, 0.5, 0.75, 0.97].map((v) => head + v * (d - head))];
    const scale = 340 / Math.max(video.videoWidth, video.videoHeight);
    const w = Math.round(video.videoWidth * scale),
      height = Math.round(video.videoHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w * 4;
    canvas.height = height * 2;
    const ctx = canvas.getContext('2d');
    for (const [i, t] of times.entries()) {
      // Chromium 的 loadeddata 可能早于首帧合成，第一格同样等待 seeked。
      const done = wait('seeked');
      video.currentTime = Math.max(0.001, t);
      await done;
      ctx.drawImage(video, (i % 4) * w, Math.floor(i / 4) * height, w, height);
    }
    return { image: canvas.toDataURL('image/jpeg', 0.82), times: times.map((t) => +t.toFixed(2)) };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
