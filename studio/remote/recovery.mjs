import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { price, isGrok } from './parameters.js';

export const languages = (plan) => (plan.mode === 'sync' ? ['zh', 'en'] : plan.mode === 'dub' ? ['zh'] : []);
export const rawPath = (film, lang) => path.join(film, 'raw', lang + '.mp4');
export const checksum = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// Scope a checkpoint to one immutable approval. Never silently replace a lost file with a paid job.
export function continuation(item, film) {
  if (
    !item.confirmed ||
    item.confirmed.revision !== item.plan?.revision ||
    item.state !== 'failed' ||
    !['puff', 'cards'].includes(item.kind)
  )
    return;
  const result = { reuse: [], fetch: [], create: [], blocked: [], credits: 0 };
  for (const lang of languages(item.plan)) {
    const checkpoint = item.parts?.[lang];
    if (checkpoint?.hash && fs.existsSync(rawPath(film, lang))) result.reuse.push(lang);
    else if (checkpoint?.restore) result.fetch.push(lang);
    else if (checkpoint?.uncertain || (!checkpoint && item.receipts?.some((r) => r.lang === lang)))
      result.blocked.push(lang);
    else result.create.push(lang);
  }
  result.credits = result.create.length * price(item.params);
  if (isGrok(item.params)) result.grokRuns = result.create.length;
  return result;
}

// MiniMax filenames encode text, language and voice. Reuse only verified cache entries within this work.
export function copyVoices(source, target) {
  const from = path.join(source, 'voices');
  if (!fs.existsSync(from)) return;
  const to = path.join(target, 'voices');
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.isFile() && /^[a-f0-9]{24}\.mp3$/.test(entry.name))
      fs.copyFileSync(path.join(from, entry.name), path.join(to, entry.name));
  }
}
