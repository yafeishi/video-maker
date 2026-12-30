import { IMAGE_GUIDE, VIDEO_GUIDE } from './prompt-guide.js';

const styles = IMAGE_GUIDE.find((s) => s.id === 'style').groups;
const choices = [
  ['景别', 'camera', styles.find((g) => g.name.startsWith('景别')).items],
  ['运镜', 'camera', VIDEO_GUIDE.find((g) => g.id === 'camera').items],
  ['光线', 'visual', styles.find((g) => g.name.startsWith('光源')).items],
  ['动作', 'visual', VIDEO_GUIDE.find((g) => g.id === 'motion').items],
  [
    '声音',
    'sound',
    ['自然环境声', '清晰对白', '轻微脚步声', '窗外雨声', '衣料摩擦声', '说话时环境声减弱', '安静无对白'],
  ],
];
export function shotGuide(h) {
  return (
    '<details class="shot-guide"><summary>选提示词 · 景别、运镜、光线、动作、声音</summary>' +
    choices
      .map(
        ([name, key, words]) =>
          '<details><summary>' +
          name +
          '</summary><div class="guide-chips">' +
          words
            .map(
              (word) =>
                '<button type="button" class="guide-chip" data-act="addTerm" data-field="' +
                key +
                '">' +
                h(word) +
                '</button>',
            )
            .join('') +
          '</div></details>',
      )
      .join('') +
    '</details>'
  );
}
export function insertShotTerm(button, toast) {
  const section = button.closest('[data-shot]');
  const input = button.form.elements[button.dataset.field + section.dataset.shot];
  const word = button.textContent;
  const next = [input.value.trim(), word].filter(Boolean).join('，');
  if (input.value.split('，').includes(word)) return toast('这个词已经在镜头里了');
  if (next.length > input.maxLength) return toast('字数已满，请先精简');
  input.value = next;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  toast('已加入镜头 ' + (Number(section.dataset.shot) + 1) + ' · ' + word);
}

// Local backup survives reloads in this tab. Server saves are private, revision-bound working copies.
const key = (user, i) => ['studio-draft', user.id, i.id, i.plan.revision].join(':');
const pending = new Map();
window.addEventListener('pagehide', () => {
  for (const state of pending.values()) {
    if (state.flush) {
      clearTimeout(state.timer);
      void state.flush();
    }
  }
});
function status(id, text) {
  const el = document.querySelector('#save-status');
  if (el?.dataset.item === id) el.textContent = text;
}
export function loadEdits(user, i) {
  const id = key(user, i);
  let local = pending.get(id)?.changes;
  try {
    local ??= JSON.parse(sessionStorage.getItem(id));
  } catch {}
  return local || i.workingCopy?.changes;
}
export function clearEdits(user, i) {
  const id = key(user, i);
  clearTimeout(pending.get(id)?.timer);
  pending.delete(id);
  try {
    sessionStorage.removeItem(id);
  } catch {}
}
export function logoutEdits() {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  pending.clear();
  try {
    for (const k of Object.keys(sessionStorage))
      if (k.startsWith('studio-draft:')) sessionStorage.removeItem(k);
  } catch {}
}
export function autosave(user, i, changes) {
  const id = key(user, i);
  const state = pending.get(id) || { version: i.workingCopy?.version || '' };
  state.changes = changes;
  pending.set(id, state);
  clearTimeout(state.timer);
  try {
    sessionStorage.setItem(id, JSON.stringify(changes));
    status(i.id, '本页已暂存，正在同步…');
  } catch {
    status(i.id, '正在同步…');
  }
  state.flush = save;
  state.timer = setTimeout(save, 550);
  async function save() {
    if (state.saving || pending.get(id) !== state) return;
    state.saving = true;
    const snapshot = state.changes;
    state.flush = null;
    try {
      const response = await fetch('/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: 'autosave',
          id: i.id,
          revision: i.plan.revision,
          version: state.version,
          changes: snapshot,
        }),
        keepalive: true,
      });
      const result = await response.json();
      if (pending.get(id) !== state) return;
      if (!response.ok) {
        status(i.id, result.error || '未同步，请手动保存');
        return;
      }
      state.version = result.version;
      i.workingCopy = { version: result.version, changes: snapshot };
      if (state.changes === snapshot) {
        try {
          sessionStorage.removeItem(id);
        } catch {}
        status(i.id, '已自动保存');
      }
    } catch {
      status(i.id, '未同步，请手动保存');
    } finally {
      state.saving = false;
      if (state.changes !== snapshot && pending.get(id) === state) state.timer = setTimeout(save, 50);
    }
  }
}
