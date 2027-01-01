import { isGrok } from './parameters.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
export async function verify(file, params) {
  const { stdout } = await exec(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,duration,codec_name:format=duration',
      '-of',
      'json',
      file,
    ],
    { timeout: 20000 },
  );
  const data = JSON.parse(stdout);
  const { width, height, codec_name, duration } = data.streams[0];
  const [x, y] = params.ratio.split(':').map(Number);
  if (Math.abs(((width / height) * y) / x - 1) > 0.025) throw Error('UI 返回比例不一致，已停止');
  if (params.seconds) {
    const pixels = parseInt(params.size);
    const small = Math.min(width, height);
    // Grok delivers block-aligned video. A verified 720p portrait file is 704×1280.
    const validSize = isGrok(params)
      ? Math.abs(small - pixels) <= 16 &&
        Math.abs(Math.max(width, height) - (pixels * Math.max(x, y)) / Math.min(x, y)) <= 32
      : small === pixels;
    if (
      !validSize ||
      Math.abs(Number(duration || data.format.duration) - params.seconds) > 0.25 ||
      !(Number(duration || data.format.duration) > 0)
    )
      throw Error('UI 视频分辨率或时长不匹配');
  } else {
    if (!['mjpeg', 'png', 'webp'].includes(codec_name)) throw Error('UI 未收到原图');
    if (params.size && Math.abs(Math.sqrt(width * height) / (parseInt(params.size) * 1024) - 1) > 0.21)
      throw Error('UI 图片分辨率不匹配');
  }
  return { width, height, format: params.seconds ? 'mp4' : codec_name === 'mjpeg' ? 'jpg' : codec_name };
}
