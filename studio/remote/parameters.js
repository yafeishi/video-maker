export const grokModel = 'Grok Imagine';
export const pictures = ['Nano Banana 3', grokModel];
const grokRatios = ['9:16', '16:9', '1:1', '2:3', '3:2'];
export const isGrok = (params) => params?.model === grokModel;
export const movies = ['Omni 1.2 Flash', 'Veo 3.1 - Lite'];
export const ratios = [
  '9:16',
  '16:9',
  '1:1',
  '3:4',
  '4:5',
  '4:3',
  '3:2',
  '2:3',
  '21:9',
  '5:4',
  '8:1',
  '4:1',
  '1:8',
  '1:4',
];
export const counts = [1, 2, 3, 4],
  quality = ['低', '中', '高'];
export const seconds = Array.from({ length: 13 }, (_, i) => 3 + i);
export function optionsFor(kind, opts = {}) {
  if (kind === 'cards') return {};
  if (kind === 'image') {
    if (isGrok(opts)) return { model: pictures, ratio: grokRatios, count: counts };
    return {
      model: pictures,
      ratio: ratios,
      size: ['2K', '1K'],
      thinking: ['高', '中', '低'],
      count: counts,
    };
  }
  const puff = kind === 'puff',
    veo = opts.model === movies[1];
  const models = [...movies, grokModel];
  if (isGrok(opts))
    return {
      model: models,
      ratio: puff ? ['9:16'] : grokRatios,
      size: ['720p', '480p', '1080p'],
      seconds: puff ? [10, 15] : [6, 10, 15],
      count: [1],
    };
  return {
    model: models,
    ratio: puff ? ['9:16'] : ratios.slice(0, 2),
    source: puff ? ['帧'] : ['帧', '素材'],
    size: puff || veo ? ['720p'] : ['720p', '360p'],
    seconds: veo ? [8] : puff ? [10, 8, 15] : [8, ...seconds.filter((s) => s !== 8)],
    count: puff ? [1] : counts,
  };
}
export function normalized(kind, opts = {}, strict = false) {
  const choices = optionsFor(kind, opts);
  if (strict && Object.keys(opts).some((k) => !Object.hasOwn(choices, k)))
    throw new Error('UI 当前模型不支持这组参数');
  const result = {};
  for (const [k, values] of Object.entries(choices)) {
    if (strict && !values.includes(opts[k])) throw new Error('UI 生成参数无效，请刷新');
    result[k] = values.includes(opts[k]) ? opts[k] : values[0];
  }
  return result;
}
export function price(params) {
  if (!movies.includes(params.model)) return 0;
  return params.count * (params.model === movies[1] ? 10 : params.seconds * (params.size === '720p' ? 3 : 1));
}
export const pool = (p) => p.size;
export const labels = { '2K': '原生 2K', '1K': '原生 1K' };

// Native shortcuts only select the initial form. Generating still requires explicit submission.
export function initialMode(search) {
  const type = new URLSearchParams(search).get('create');
  return ['image', 'clip', 'puff', 'cards'].includes(type) ? type : 'image';
}
