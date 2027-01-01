import { state, item, toast, $, page, modal, h, action } from './ui.js';
import { isGrok } from './parameters.js';
import { readShots, readEditorChanges } from './editor.js';
import { clearEdits } from './editor-tools.js';
import { reviewNotesBody } from './review.js';

function bindForms({ render, api, update }) {
  document.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.submitting) return;
    const f = e.target,
      op = f.dataset.op,
      fd = new FormData(f),
      v = Object.fromEntries(fd),
      i = item();
    const b = { op, id: f.dataset.id || i?.id, ...v };
    if (op === 'create') {
      if (state.mode === 'image' && isGrok(state.settings.image)) {
        const { count, ratio } = state.settings.image;
        if (!confirm('确认用 Grok 生成 ' + count + ' 张 ' + ratio + ' 图片？不占 Flow 免费张数。')) return;
        b.grokRuns = 1;
      }
      const [ref, index] = state.frame.split(':');
      Object.assign(b, {
        op: state.mode === 'image' ? 'image' : 'draft',
        mode: state.mode,
        params: state.settings[state.mode],
        notes: [
          state.mode === 'puff' && state.opsSeed
            ? '创作参考，保留原创，避免重复已有情节。' + state.opsSeed.notes
            : '',
          state.refNotes.trim(),
        ]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, 1500),
        voice: state.voice,
        upload: state.upload,
        frame: ref !== 'puff' && !state.upload ? ref : '',
        index: Number(index || 0),
        character: ref === 'puff',
      });
    }
    if (op === 'record') {
      b.at = Date.parse(v.at + ':00+08:00');
      b.count = Number(v.count);
      if (!confirm('补录 ' + v.at + ' 出图 ' + b.count + ' 张 ' + b.size + '？')) return;
    }
    if (op === 'grant' || op === 'invite') {
      b.groups = fd.getAll('groups');
      b.disabled = v.disabled === 'yes';
    }
    if (op === 'inspect') {
      b.op = e.submitter?.value === 'saveStory' ? 'saveStory' : 'inspect';
      b.changes = { title: v.title, copy: v.copy, titleEn: v.titleEn, copyEn: v.copyEn, shots: readShots(f) };
      b.revision = i.plan.revision;
    }
    if (op === 'make') {
      if (!v.checkStory) return toast('请先核对画面、台词、时长和用量');
      const r = i.review;
      b.revision = i.plan.revision;
      b.credits = r.credits;
      b.ticket = r.ticket;
      b.confirm = true;
      if (r.grokRuns) {
        if (
          !confirm(
            '确认使用 Grok 网页订阅生成视频？预计提交 ' +
              r.grokRuns +
              ' 次，不消耗 Flow 点数。' +
              (i.plan.mode === 'dub' ? '另计配音用量。' : ''),
          )
        )
          return;
        b.grokRuns = r.grokRuns;
      }
      if (
        r.credits &&
        !confirm(
          '确认向 Flow 提交 ' +
            r.count +
            ' 条视频？最多消耗 ' +
            r.credits +
            ' 点。' +
            (i.plan.mode === 'dub' ? '另计配音用量。' : ''),
        )
      )
        return;
    }
    if (op === 'resume') {
      const r = i.recovery;
      if (
        !r ||
        !confirm(
          '继续这版分镜？' +
            (r.grokRuns
              ? '使用 Grok 网页 ' + r.grokRuns + ' 次。'
              : '最多消耗 ' + r.credits + ' 个 Flow 点数。') +
            (i.plan.mode === 'dub' ? '缺少的录音会使用配音额度。' : ''),
        )
      )
        return;
      Object.assign(b, {
        resume: r,
        credits: r.credits,
        grokRuns: r.grokRuns,
        revision: i.plan.revision,
        confirm: true,
      });
    }
    if (op === 'annotate') {
      b.mode = 'add';
      b.time = Number(v.time || 0);
      b.track = v.track || 'zh';
      b.tags = Array.from(f.querySelectorAll('.note-tags .selected'), (el) => el.dataset.tag).filter(Boolean);
      b.note = String(v.note || '').trim();
      if (!b.tags.length && !b.note) return toast('请选择问题标签或填写说明');
    }
    if (op === 'reviseFromReview') {
      b.aiRevise = v.aiRevise === 'yes';
    }
    if (op === 'reviseStory') {
      b.revision = i.plan.revision;
      b.instruction = String(v.instruction || '').trim();
      if (!b.instruction) return toast('请填写修改意见');
      const changes = readEditorChanges();
      if (changes) b.changes = changes;
    }
    if (op === 'approve') {
      b.heard = fd.getAll('heard');
      b.pick = Number(v.pick);
      b.confirm = true;
    }
    if (op === 'publish') {
      [b.group, b.platform] = v.target.split(':');
      const option = f.elements.target.selectedOptions[0];
      b.name = option.dataset.name;
      b.binding = option.dataset.binding;
      b.kids = v.kids === 'yes';
      if (
        !confirm(
          '确认公开发布到 ' + (b.platform === 'yt' ? 'YouTube' : '抖音') + '「' + option.textContent + '」？',
        )
      )
        return;
      b.confirm = true;
    }
    state.submitting = true;
    const button = e.submitter || f.querySelector('button:not([type=button])'),
      caption = button.textContent;
    button.disabled = true;
    button.textContent =
      b.op === 'draft'
        ? '正在创作分镜…'
        : b.op === 'reviseStory'
          ? 'AI 导演正在修改…'
          : b.op === 'reviseFromReview' && b.aiRevise
            ? 'AI 导演正在按标注修改…'
            : '处理中…';
    try {
      const r = await api(op === 'login' ? 'login' : 'action', b);
      if (['saveStory', 'inspect', 'reviseStory'].includes(b.op)) clearEdits(state.data.me, i);
      if (b.op === 'saveStory') toast('草稿已保存到作品库');
      if (b.op === 'annotate') {
        if (i && r.annotations) i.annotations = r.annotations;
        const composer = $('#note-composer');
        if (composer) composer.hidden = true;
        const countEl = $('#note-count');
        if (countEl && i) countEl.textContent = '审片标注（' + (i.annotations?.length || 0) + '）';
        const bodyEl = $('#review-notes-body');
        if (bodyEl && i) bodyEl.innerHTML = reviewNotesBody(i);
        toast('已保存审片标注');
        return;
      }
      if (b.op === 'reviseStory') toast('AI 导演已更新分镜，可随时点「撤回上版」');
      if (b.op === 'reviseFromReview')
        toast(r.warning || (r.aiRevised ? '已按标注生成修改版分镜' : '已新建修改版草稿'));
      if (['inspect', 'make'].includes(b.op)) window.scrollTo(0, 0);
      if (r.id && !['annotate', 'reviseStory', 'saveStory'].includes(b.op)) {
        state.opsSeed = null;
        state.refNotes = '';
        state.topic = state.frame = state.upload = '';
        location.hash = r.id;
      }
      if (op === 'login' && !page()) location.hash = '';
      await update(true);
      if (r.code) {
        modal.innerHTML =
          '<div class="stack"><h2>成员登录码</h2><p>请私下保存并转交本人。关闭后无法再次查看。</p><input aria-label="登录码" readonly value="' +
          h(r.code) +
          '">' +
          action('close', '已保存', 'primary') +
          '</div>';
        modal.showModal();
      } else if (['group', 'grant', 'record'].includes(op)) toast('已保存');
    } catch (e) {
      toast(e.message);
    } finally {
      state.submitting = false;
      button.disabled = false;
      button.textContent = caption;
    }
  });
}

export { bindForms };
