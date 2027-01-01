import { state, $, item, modal, toast, h } from './ui.js';
import { shotAtTime, trackLabel, formatTimestamp } from './review-helpers.js';
import { track, readEditorChanges } from './editor.js';
import { autosave } from './editor-tools.js';
import { renderTrackHint } from './home.js';
import { publicLink } from './review.js';

function bindInteractions({ render }) {
  function toggleReviewExpand(next) {
    state.reviewExpanded = typeof next === 'boolean' ? next : !state.reviewExpanded;
    const stage = $('.stage');
    if (stage) stage.classList.toggle('review-expanded', state.reviewExpanded);
    const btn = $('[data-act="toggleExpand"]');
    if (btn) btn.textContent = state.reviewExpanded ? '退出放大 (Esc)' : '放大审片 (F)';
  }
  function openNoteComposer(trackKey) {
    const i = item();
    if (!i || !i.completed || i.kind === 'image') return;
    const videos = Array.from(document.querySelectorAll('.review-panel video[data-player]'));
    if (!videos.length) return;
    const lastVid = state.lastReviewTrack
      ? videos.find((v) => v.dataset.player === state.lastReviewTrack)
      : null;
    const video =
      (trackKey && videos.find((v) => v.dataset.player === trackKey)) ||
      (lastVid && !lastVid.paused ? lastVid : null) ||
      videos.find((v) => !v.paused) ||
      lastVid ||
      videos[0];
    video.pause();
    const track = video.dataset.player || 'zh';
    const lang = video.dataset.lang || (track === 'en' ? 'en' : 'zh');
    state.lastReviewTrack = track;
    const t = Math.round((video.currentTime || 0) * 10) / 10;
    const matched = shotAtTime(i.plan?.shots, t, lang, i.cues);
    const composer = $('#note-composer');
    if (!composer) return;
    composer.hidden = false;
    composer.elements.time.value = String(t);
    composer.elements.track.value = track;
    composer.elements.note.value = '';
    composer.querySelectorAll('.note-tags .selected').forEach((el) => el.classList.remove('selected'));
    const badge = $('#note-badge');
    if (badge) {
      badge.textContent =
        '[' + trackLabel(track) + ' · ' + formatTimestamp(t) + (matched ? ' · ' + matched.label : '') + ']';
    }
    composer.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    composer.elements.note.focus();
  }
  document.addEventListener(
    'play',
    (e) => {
      if (e.target?.matches?.('video[data-player]')) {
        state.lastReviewTrack = e.target.dataset.player;
        document.querySelectorAll('.review-panel video[data-player]').forEach((v) => {
          if (v !== e.target && !v.paused) v.pause();
        });
      }
    },
    true,
  );
  document.addEventListener('keydown', (e) => {
    if (modal.open || state.submitting || e.metaKey || e.ctrlKey || e.altKey) return;
    const active = document.activeElement;
    if (active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)) {
      if (e.key === 'Escape' && active.closest('#note-composer')) {
        $('#note-composer').hidden = true;
        active.blur();
      }
      return;
    }
    const i = item();
    if (!i || i.kind === 'image' || !i.completed || i.pending || i.state === 'draft') return;
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      toggleReviewExpand();
    } else if (e.key === 'Escape' && state.reviewExpanded) {
      e.preventDefault();
      toggleReviewExpand(false);
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      openNoteComposer('');
    }
  });
  document.addEventListener('input', (e) => {
    if (e.target.closest('#shots')) track(e.target.closest('form'));
    if (e.target.closest('form[data-op="inspect"]')) autosave(state.data.me, item(), readEditorChanges());
    if (e.target.id === 'topic') {
      state.topic = e.target.value;
      const slot = $('#track-hint');
      if (slot) slot.innerHTML = renderTrackHint();
    }
    if (e.target.id === 'refNotes') state.refNotes = e.target.value;
  });
  document.addEventListener('change', async (e) => {
    const el = e.target,
      k = el.dataset.key;
    if (k) {
      state.settings[state.mode][k] = ['count', 'seconds'].includes(k) ? Number(el.value) : el.value;
      render();
    }
    if (el.id === 'frame') {
      state.frame = el.value;
      state.upload = '';
      render();
    }
    if (el.id === 'voice') {
      state.voice = el.value;
      render();
    }
    if (el.id === 'upload' && el.files[0]) {
      try {
        const img = await createImageBitmap(el.files[0]);
        const canvas = document.createElement('canvas'),
          factor = Math.min(1, 2560 / Math.max(img.width, img.height));
        canvas.width = Math.round(img.width * factor);
        canvas.height = Math.round(img.height * factor);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        img.close();
        const bytes = canvas.toDataURL('image/jpeg', 0.93).split(',')[1];
        if (!bytes || bytes.length > 5500000) throw Error();
        state.upload = bytes;
        state.frame = 'upload';
        render();
        toast('已选择图片，提交创意时上传');
      } catch {
        toast('图片无法读取或过大，请换一张图片');
      }
    }
    if (el.name === 'target') {
      const yt = el.value.endsWith(':yt'),
        p = item().plan,
        en = yt && p.puff;
      $('#preview').innerHTML = el.value
        ? `<div class="stack">${publicLink(el.selectedOptions[0].dataset.home, '打开账号主页')}<b>${h(en ? p.titleEn : p.title)}</b><p>${h(en ? p.copyEn : p.copy)}</p>${yt ? '<label class="field">是否专为儿童制作<select name="kids" required><option value="">请选择</option><option value="yes">是</option><option value="no">否</option></select></label>' : ''}</div>`
        : '';
    }
  });
  return { toggleReviewExpand, openNoteComposer };
}

export { bindInteractions };
