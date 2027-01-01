import { state, toast, item, modal, $, line, types, page, examples } from './ui.js';
import { insertShotTerm, clearEdits, logoutEdits } from './editor-tools.js';
import { modifyShots, readShots, readEditorChanges, isEditorDirty } from './editor.js';
import { downloadMedia } from './download.js';
import { normalized } from './parameters.js';
import { reviewNotesBody } from './review.js';
import { renderTrackHint } from './home.js';

function bindClicks({ render, api, update, toggleReviewExpand, openNoteComposer }) {
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || state.submitting) return;
    const a = b.dataset.act;
    if (a === 'resetVideo') {
      state.settings[state.mode] = {};
      render();
      return;
    }
    if (a === 'addTerm') return insertShotTerm(b, toast);
    if (['up', 'down', 'add', 'drop', 'average'].includes(a)) return modifyShots(b, a);
    if (a === 'downloadMedia') {
      const current = item();
      if (!current?.completed) return;
      document.querySelectorAll('video[data-player]').forEach((video) => video.pause());
      return downloadMedia(modal, '/media/' + current.id + '/' + b.dataset.asset, b.textContent);
    }
    if (a === 'exportStory') {
      const i = item(),
        p = i.plan,
        f = $('#shots')?.closest('form'),
        shots = f ? readShots(f) : p.shots;
      const title = f ? f.elements.title.value : p.title;
      let t = 0;
      const lines = shots.map((s, k) => {
        const start = t;
        t += s.duration;
        return [
          k + 1 + ' · ' + start.toFixed(1) + '–' + t.toFixed(1) + ' 秒',
          s.camera,
          s.visual,
          s.sound,
          s.speaker,
          s.zh,
          s.en ? s.en + ' (' + s.enDuration + 's)' : '',
        ]
          .filter(Boolean)
          .join('\n');
      });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(
        new Blob(['\uFEFF' + [title, line(i.params), ...lines].join('\n\n')], {
          type: 'text/plain;charset=utf-8',
        }),
      );
      link.download = '分镜-' + i.id + '.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      return;
    }
    if (a === 'editStory' || a === 'testFrame') {
      const i = item();
      if (a === 'testFrame' && !confirm('试生成 1 张 1K 图片？占用免费张数，不扣视频积分。')) return;
      state.submitting = true;
      b.disabled = true;
      try {
        await api('action', {
          op: a,
          id: i.id,
          revision: i.plan.revision,
          ticket: i.review.ticket,
          confirm: true,
        });
        await update(true);
        window.scrollTo(0, 0);
      } catch (err) {
        toast(err.message);
      } finally {
        state.submitting = false;
        b.disabled = false;
      }
      return;
    }
    if (Object.hasOwn(types, a)) {
      state.mode = a;
      if (state.mode === 'cards' || state.mode === 'puff') state.frame = state.upload = '';
      render();
    }
    if (a === 'unseed') {
      state.opsSeed = null;
      render();
    }
    if (a === 'unframe') {
      state.frame = state.upload = '';
      render();
    }
    if (a === 'adjust') {
      state.upload = '';
      const i = item();
      state.mode = 'image';
      state.frame = i.id + ':' + b.dataset.index;
      state.settings.image = normalized('image', { ...i.params });
      state.topic = '';
      state.focusTopic = true;
      if (page()) location.hash = '';
      else render();
    }
    if (a === 'switchCards') {
      const raw = state.topic.trim();
      state.mode = 'cards';
      state.frame = state.upload = '';
      let trimmed = false;
      if (raw.length > 200) {
        const merged = state.refNotes ? raw + '\n\n' + state.refNotes : raw;
        if (merged.length > 1500) trimmed = true;
        state.refNotes = merged.slice(0, 1500);
        state.topic = raw.slice(0, 198).trim();
      }
      render();
      toast(
        trimmed
          ? '已切到「知识口播」· 0 点（参考素材已保留前 1500 字）'
          : '已切到「知识口播」· 本地渲染 0 点数',
      );
      return;
    }
    if (a === 'toggleExpand') {
      toggleReviewExpand();
      return;
    }
    if (a === 'markTime') {
      openNoteComposer(b.dataset.player || '');
      return;
    }
    if (a === 'cancelNote') {
      const composer = $('#note-composer');
      if (composer) composer.hidden = true;
      return;
    }
    if (a === 'toggleTag') {
      b.classList.toggle('selected');
      return;
    }
    if (a === 'seekNote') {
      const track = b.dataset.track || '';
      const t = Number(b.dataset.time || 0);
      const video =
        document.querySelector('.review-panel video[data-player="' + track + '"]') ||
        document.querySelector('.review-panel video');
      if (video) {
        video.currentTime = t;
        video.pause();
        state.lastReviewTrack = video.dataset.player || track;
        video.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    if (a === 'delNote') {
      const i = item();
      state.submitting = true;
      b.disabled = true;
      try {
        const res = await api('action', {
          op: 'annotate',
          id: i.id,
          mode: 'delete',
          noteId: b.dataset.noteId,
        });
        i.annotations = res.annotations || [];
        const countEl = $('#note-count');
        if (countEl) countEl.textContent = '审片标注（' + i.annotations.length + '）';
        const bodyEl = $('#review-notes-body');
        if (bodyEl) bodyEl.innerHTML = reviewNotesBody(i);
        toast('已删除标注');
      } catch (err) {
        toast(err.message);
      } finally {
        state.submitting = false;
        b.disabled = false;
      }
      return;
    }
    if (a === 'reviseByNotes' || a === 'undoStory') {
      const i = item();
      const changes = readEditorChanges();
      if (
        a === 'undoStory' &&
        isEditorDirty(i.plan, changes) &&
        !confirm('当前表单有未保存的手动修改，确定撤回到上一版分镜吗？')
      )
        return;
      state.submitting = true;
      b.disabled = true;
      const prevText = b.textContent;
      b.textContent = a === 'undoStory' ? '正在撤回…' : 'AI 导演正在按标注修改…';
      try {
        await api(
          'action',
          a === 'undoStory'
            ? { op: 'undoStory', id: i.id, revision: i.plan.revision }
            : {
                op: 'reviseStory',
                id: i.id,
                revision: i.plan.revision,
                instruction: '',
                useNotes: true,
                ...(changes ? { changes } : {}),
              },
        );
        clearEdits(state.data.me, i);
        await update(true);
        toast(a === 'undoStory' ? '已撤回上一版分镜' : 'AI 导演已按标注更新分镜，可随时撤回');
      } catch (err) {
        toast(err.message);
      } finally {
        state.submitting = false;
        b.disabled = false;
        b.textContent = prevText;
      }
      return;
    }
    if (a === 'sample') {
      state.topic = examples[state.mode];
      $('#topic').value = state.topic;
      const slot = $('#track-hint');
      if (slot) slot.innerHTML = renderTrackHint();
      $('#topic').focus();
    }
    if (a === 'reuse' || a === 'again') {
      state.upload = '';
      const i = item();
      state.mode = a === 'reuse' ? 'clip' : i.kind;
      state.frame = a === 'reuse' ? i.id + ':' + b.dataset.index : '';
      if (a === 'again') state.settings[state.mode] = { ...i.params };
      else
        state.settings.clip = {
          ...state.settings.clip,
          source: '帧',
          ratio: i.outputs[b.dataset.index].width > i.outputs[b.dataset.index].height ? '16:9' : '9:16',
        };
      state.topic = a === 'again' ? i.plan?.topic || i.title : '';
      location.hash = '';
    }
    if (a === 'archive') {
      try {
        const i = item();
        await api('action', { op: 'archive', id: i.id, archived: !i.archived });
        location.hash = 'library';
        await update(true);
        toast(i.archived ? '已恢复' : '已归档，原文件仍保留');
      } catch (err) {
        toast(err.message);
      }
    }
    if (a === 'refresh' || a === 'logout') {
      b.disabled = true;
      try {
        if (a !== 'logout') {
          await api('action', { op: a });
          await update(true);
          toast('已同步');
        } else {
          await api('logout', {});
          logoutEdits();
          state.opsSeed = null;
          state.refNotes = '';
          state.reviewExpanded = false;
          state.data = null;
          state.topic = state.frame = state.upload = '';
          state.settings = {};
          state.mode = 'image';
          location.hash = '';
          render();
        }
      } catch (e) {
        toast(e.message);
      } finally {
        b.disabled = false;
      }
    }
    if (a === 'close') {
      modal.close();
      modal.innerHTML = '';
    }
  });
}

export { bindClicks };
