import { initialMode } from './parameters.js';

const $ = (s) => document.querySelector(s),
  app = $('#app'),
  modal = $('#modal');
const h = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const time = (n) =>
  new Date(n).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const types = { image: '生图', clip: '视频', puff: '泡芙双语', cards: '知识口播' };
const keys = {
  model: '模型',
  ratio: '画幅',
  source: '输入方式',
  size: '分辨率',
  seconds: '时长',
  thinking: '思考强度',
  count: '数量',
};
const prompts = {
  image: '描述你想看到的画面、光线和风格…',
  clip: '写下场景、镜头运动、动作和声音…',
  puff: '今天爸爸和泡芙会聊什么？',
  cards: '你想用 30 秒讲清楚什么？',
};
const examples = {
  image: '白瓷小狗坐在青苹果旁，清晨窗光，低机位，浅景深',
  clip: '一颗绿苹果沿桌面滚动，镜头缓慢跟随，在小狗鼻尖前停下。只有自然环境声。',
  puff: '爸爸问泡芙为什么把闹钟藏起来，泡芙说周一也该休息。',
  cards: '为什么手机拍风扇，叶片看起来在倒转？',
};
const action = (act, title, cls = '', attrs = '') =>
  '<button type="button" class="' + cls + '" data-act="' + act + '" ' + attrs + '>' + h(title) + '</button>';
const check = (name, label, value = 'yes', checked = false) =>
  '<label class="row"><input type="checkbox" name="' +
  name +
  '" value="' +
  h(value) +
  '" ' +
  (checked ? 'checked' : '') +
  '>' +
  h(label) +
  '</label>';
const field = (label, name, v = '', area = false, attrs = '') =>
  '<label class="field">' +
  h(label) +
  (area
    ? '<textarea name="' + name + '" ' + attrs + '>' + h(v) + '</textarea>'
    : '<input name="' + name + '" value="' + h(v) + '" ' + attrs + '>') +
  '</label>';
const fmt = (k, v) => (k === 'seconds' ? v + ' 秒' : k === 'count' ? '×' + v : v);
const line = (p) =>
  Object.entries(p || {})
    .map(([k, v]) => (k === 'thinking' ? '思考 ' + v : fmt(k, v)))
    .join(' · ');
const state = {
  opsSeed: null,
  focusTopic: false,
  refNotes: '',
  reviewExpanded: false,
  lastReviewTrack: '',
  lastUpdate: 0,
  upload: '',
  voice: 'sync',
  data: null,
  mode: initialMode(location.search),
  settings: {},
  topic: '',
  frame: '',
  timer: null,
  loading: false,
  submitting: false,
};
const page = () => location.hash.slice(1);
const item = () => state.data?.items.find((i) => i.id === page());
function toast(msg) {
  const n = $('#notice');
  n.textContent = msg;
  n.hidden = false;
  clearTimeout(state.timer);
  state.timer = setTimeout(() => (n.hidden = true), 5500);
}

export {
  state,
  h,
  action,
  time,
  page,
  types,
  prompts,
  keys,
  fmt,
  field,
  item,
  toast,
  line,
  check,
  $,
  modal,
  examples,
  app,
};
