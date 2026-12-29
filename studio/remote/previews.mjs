// Original files stay private and unchanged. Derivatives are disposable, independent of Studio's DB.
import sharp from 'sharp';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
const run = promisify(execFile);
const pending = new Map();
// Bounded, in-memory placeholders let the latest works paint with the authenticated HTML.
const small = new Map();
export const tiny = (source) => small.get(source);

const sizes = { thumb: [448, 69], view: [1024, 80], mini: [128, 65] };

async function encode(source, variant, dest) {
  const [edge, quality] = sizes[variant];
  const input = source.endsWith('.mp4')
    ? (
        await run(
          'ffmpeg',
          [
            '-nostdin',
            '-v',
            'error',
            '-i',
            source,
            '-frames:v',
            '1',
            '-vf',
            'scale=448:-2',
            '-f',
            'image2pipe',
            '-vcodec',
            'mjpeg',
            '-',
          ],
          { encoding: 'buffer', timeout: 15000, maxBuffer: 3000000 },
        )
      ).stdout
    : source;
  const resize =
    variant === 'thumb'
      ? { width: edge, height: 246, fit: 'cover', position: 'centre' }
      : { width: edge, height: edge, fit: 'inside', withoutEnlargement: true };
  const tmp = dest + '.' + randomUUID();
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    await sharp(input).rotate().resize(resize).webp({ quality, effort: 3 }).toFile(tmp);
    await fs.rename(tmp, dest);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
export async function preview(source, variant) {
  if (!Object.hasOwn(sizes, variant)) throw Error('Unknown variant');
  const stat = await fs.stat(source);
  const dest = path.join(path.dirname(source), '.preview', path.basename(source) + '.' + variant + '.webp');
  const cached = await fs.stat(dest).catch(() => null);
  if (!cached || cached.mtimeMs < stat.mtimeMs) {
    if (!pending.has(dest))
      pending.set(
        dest,
        encode(source, variant, dest).finally(() => pending.delete(dest)),
      );
    await pending.get(dest);
  }
  if (variant === 'view' && !small.has(source)) {
    const bytes = await sharp(dest)
      .resize({ width: 64, height: 64, fit: 'inside' })
      .webp({ quality: 32 })
      .toBuffer();
    small.set(source, bytes.toString('base64'));
    if (small.size > 48) small.delete(small.keys().next().value);
  }
  return dest;
}
