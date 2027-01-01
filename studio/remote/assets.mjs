import path from 'node:path';
import { dir, requireIt, outFile } from './store.mjs';
import { preview } from './previews.mjs';

function previewSource(item, asset, variant) {
  if (asset === 'image' && item.hasFrame && ['mini', 'view'].includes(variant))
    return path.join(dir(item), item.id + '.jpg');
  requireIt(item.completed);
  if (asset === 'cover' && item.kind !== 'clip' && item.plan?.shots && variant === 'thumb')
    return path.join(dir(item), 'out', 'cover-3x4.jpg');
  const i = Number(asset.slice('result'.length));
  requireIt(
    asset.startsWith('result') &&
      item.outputs?.[i] &&
      (item.kind === 'image' || (item.kind === 'clip' && variant === 'thumb')),
  );
  return outFile(item, i);
}
async function warm(item) {
  const jobs = [];
  if (item.hasFrame) jobs.push(['image', 'mini']);
  if (item.completed) {
    jobs.push([item.kind !== 'clip' && item.plan?.shots ? 'cover' : 'result0', 'thumb']);
    if (item.kind === 'image') item.outputs.forEach((_, i) => jobs.push(['result' + i, 'view']));
  }
  for (const [asset, variant] of jobs) {
    try {
      await preview(previewSource(item, asset, variant), variant);
    } catch {}
  }
}

export { warm, previewSource };
