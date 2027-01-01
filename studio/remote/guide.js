import { GUIDE_META, IMAGE_GUIDE, VIDEO_GUIDE, EDIT_TIPS } from './prompt-guide.js';

export function showGuide({ app, h, insert, toast }) {
  let filter = 'all';
  let query = '';
  let allOpen = true;

  const matches = (text) => !query || text.toLowerCase().includes(query.toLowerCase());

  const chip = (text) =>
    '<button type="button" class="guide-chip" data-term="' +
    h(text) +
    '" title="点击插入创意框并复制">' +
    h(text) +
    '</button>';

  function renderImageSection() {
    const sections = IMAGE_GUIDE.map((sec) => {
      const groups = sec.groups
        .map((g) => {
          const groupMatch = matches(sec.title + ' ' + sec.subtitle + ' ' + g.name + ' ' + g.desc);
          const items = groupMatch ? g.items : g.items.filter(matches);
          return items.length ? { ...g, items } : null;
        })
        .filter(Boolean);
      return groups.length ? { ...sec, groups } : null;
    }).filter(Boolean);
    if (!sections.length) return '';
    const cards = sections
      .map((sec) => {
        const groupsHtml = sec.groups
          .map(
            (g) =>
              '<details class="guide-group" ' +
              (allOpen || query ? 'open' : '') +
              '>' +
              '<summary class="guide-group-head"><strong>' +
              h(g.name) +
              '</strong><small>' +
              h(g.desc) +
              '</small></summary>' +
              '<div class="guide-chips">' +
              g.items.map(chip).join('') +
              '</div>' +
              '</details>',
          )
          .join('');
        return (
          '<details class="panel guide-card" ' +
          (allOpen || query ? 'open' : '') +
          '>' +
          '<summary><span class="guide-title">' +
          h(sec.title) +
          '</span><small>' +
          h(sec.subtitle) +
          '</small></summary>' +
          '<div class="stack guide-groups">' +
          groupsHtml +
          '</div>' +
          '</details>'
        );
      })
      .join('');
    return (
      '<section class="stack">' +
      '<div class="spread"><div><h2>' +
      h(GUIDE_META.imageSource) +
      '</h2><small>四大分支 · 点击任意词条可直接加入创意框</small></div></div>' +
      '<div class="guide-grid">' +
      cards +
      '</div>' +
      '</section>'
    );
  }

  function renderVideoSection() {
    const cards = VIDEO_GUIDE.map((sec) => {
      const secMatch = matches(sec.title + ' ' + sec.desc);
      const items = secMatch ? sec.items : sec.items.filter(matches);
      return items.length ? { ...sec, items } : null;
    }).filter(Boolean);
    if (!cards.length) return '';
    const html = cards
      .map(
        (sec) =>
          '<details class="panel guide-card" ' +
          (allOpen || query ? 'open' : '') +
          '>' +
          '<summary><strong class="guide-title">' +
          h(sec.title) +
          '</strong><small>' +
          h(sec.desc) +
          '</small></summary>' +
          '<div class="guide-chips">' +
          sec.items.map(chip).join('') +
          '</div>' +
          '</details>',
      )
      .join('');
    return (
      '<section class="stack">' +
      '<div class="spread"><div><h2>视频提示词维度</h2><small>' +
      h(GUIDE_META.videoSource) +
      '</small></div></div>' +
      '<div class="guide-grid">' +
      html +
      '</div>' +
      '</section>'
    );
  }

  function renderEditSection() {
    const cards = EDIT_TIPS.map((tip) => {
      const tipMatch = matches(tip.title + ' ' + tip.desc);
      const examples = tipMatch ? tip.examples : tip.examples.filter(matches);
      return examples.length ? { ...tip, examples } : null;
    }).filter(Boolean);
    if (!cards.length) return '';
    const html = cards
      .map(
        (tip) =>
          '<div class="panel stack guide-card">' +
          '<div><strong class="guide-title">' +
          h(tip.title) +
          '</strong><p class="hint">' +
          h(tip.desc) +
          '</p></div>' +
          '<div class="guide-chips">' +
          tip.examples.map(chip).join('') +
          '</div>' +
          '</div>',
      )
      .join('');
    return (
      '<section class="stack">' +
      '<div class="spread"><div><h2>调图怎么写更稳</h2><small>在已完成图片页点「调整图片」，一句话精准微调</small></div></div>' +
      '<div class="guide-grid">' +
      html +
      '</div>' +
      '</section>'
    );
  }

  function draw() {
    const root = app.querySelector('#guide-root');
    if (!root) return;
    const parts = [];
    if (filter === 'all' || filter === 'image') parts.push(renderImageSection());
    if (filter === 'all' || filter === 'video') parts.push(renderVideoSection());
    if (filter === 'all' || filter === 'edit') parts.push(renderEditSection());
    const content = parts.filter(Boolean).join('');
    root.innerHTML = content || '<div class="empty">没有匹配的维度或词条，换个关键词试试。</div>';
    app.querySelectorAll('[data-gfilter]').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.gfilter === filter);
    });
  }

  app.innerHTML =
    '<section class="stack" id="guide-page">' +
    '<div class="spread">' +
    '<div><h1>' +
    h(GUIDE_META.title) +
    '</h1><p class="hint">' +
    h(GUIDE_META.summary) +
    '</p></div>' +
    '<a class="btn primary" href="#">去创作台 →</a>' +
    '</div>' +
    '<div class="panel guide-toolbar">' +
    '<input type="search" id="guide-search" placeholder="搜索维度或词条，如 逆光、85mm、浅景深、缓推、比熊…" aria-label="搜索提示词手册" value="' +
    h(query) +
    '">' +
    '<div class="row guide-filters">' +
    '<button type="button" class="small selected" data-gfilter="all">全部</button>' +
    '<button type="button" class="small" data-gfilter="image">图片四维</button>' +
    '<button type="button" class="small" data-gfilter="video">视频动态</button>' +
    '<button type="button" class="small" data-gfilter="edit">调图速查</button>' +
    '<button type="button" class="quiet small" data-gtoggle="toggle">' +
    (allOpen ? '折叠全部' : '展开全部') +
    '</button>' +
    '</div>' +
    '</div>' +
    '<div id="guide-root" class="stack"></div>' +
    '</section>';

  const page = app.querySelector('#guide-page');
  page.addEventListener('input', (e) => {
    if (e.target.id === 'guide-search') {
      query = e.target.value.trim();
      draw();
    }
  });
  page.addEventListener('click', (e) => {
    const f = e.target.closest('[data-gfilter]');
    if (f) {
      filter = f.dataset.gfilter;
      draw();
      return;
    }
    const tog = e.target.closest('[data-gtoggle]');
    if (tog) {
      allOpen = !allOpen;
      tog.textContent = allOpen ? '折叠全部' : '展开全部';
      draw();
      return;
    }
    const c = e.target.closest('[data-term]');
    if (c) {
      const term = c.dataset.term;
      insert(term);
      navigator.clipboard?.writeText(term).catch(() => {});
      toast('已加入创意框并复制「' + term + '」');
    }
  });
  draw();
}
