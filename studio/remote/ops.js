const tabs = {
  posts: '发布记录',
  teardowns: '对标拆解',
  reviews: '复盘',
  rules: '制作规则',
  changes: '规则变更',
  accounts: '账号快照',
};
const fields = {
  plays: '播放',
  likes: '点赞',
  comments: '评论',
  shares: '分享',
  favorites: '收藏',
  finish_rate: '完播率',
  bounce_2s: '2 秒跳出',
  followers_gained: '涨粉',
  retention: '留存',
  swipe_away: '划走',
};
const paragraphs = {
  hook_0_2s: '前两秒',
  punchlines: '笑点',
  pacing: '节奏',
  voice: '声音',
  subs: '字幕',
  cover_title: '封面与标题',
  vs_puff: '与泡芙对比',
  lessons: '可借鉴的做法',
  actionable: '下期建议',
  conclusion: '结论',
  best: '表现较好',
  worst: '值得调整',
  suggestions: '改进建议',
  adopted: '已采纳',
  body: '详细记录',
  reason: '原因',
  overview_note: '数据说明',
};
const plain = (v) =>
  Array.isArray(v)
    ? v.map(plain).join('\n')
    : typeof v === 'object' && v
      ? Object.values(v).map(plain).join(' · ')
      : String(v ?? '');
export async function showOps({ app, h, api, time, seed }) {
  let seq = 0;
  const esc = (v) => h(plain(v));
  const stamp = (el) => el.date || el.since || el.at;
  function metrics(s) {
    return (
      Object.entries(fields)
        .filter(([k]) => s?.[k] != null)
        .map(
          ([k, label]) =>
            label +
            ' ' +
            esc(s[k]) +
            (['finish_rate', 'bounce_2s'].includes(k) && typeof s[k] === 'number' ? '%' : ''),
        )
        .join(' · ') || '数据待采集'
    );
  }
  function channel(p, label) {
    if (!p) return '<div><h3>' + label + '</h3><small>暂无发布记录</small></div>';
    const snaps = [...p.snapshots].reverse(),
      latest = snaps.find((s) => s.plays != null);
    return `<div><div class="spread"><strong>${label}</strong><small>${esc(p.status || '状态待确认')}</small></div>
   <p class="hint">${esc(p.published_at)}${p.duration ? ' · ' + esc(p.duration) + ' 秒' : ''}</p>
   <p class="accent">${latest ? '播放 ' + esc(latest.plays) : '播放待采集'}</p>
   ${snaps.length ? `<details><summary>历史数据 · ${snaps.length} 次</summary>${snaps.map((s) => '<p class="hint">' + esc(s.at) + '<br>' + metrics(s) + '</p>').join('')}</details>` : ''}</div>`;
  }
  function row(k, r, i) {
    const title = r.title_zh || r.title || r.period || r.change || r.text || r.account || r.id;
    const body = Object.entries(paragraphs)
      .filter(([key]) => r[key] && plain(r[key]))
      .map(([key, label]) => '<h3>' + label + '</h3><p>' + esc(r[key]) + '</p>')
      .join('');
    const use = ['posts', 'teardowns', 'rules', 'reviews'].includes(k);
    return `<article class="panel stack">
   <div class="spread"><small>${esc(stamp(r))}${r.source_author ? ' · ' + esc(r.source_author) : ''}${r.period === 'legacy' ? ' · 早期作品' : ''}${k === 'rules' ? ' · ' + esc(r.id) : ''}</small>
   ${use ? `<button class="small" data-seed="${i}">用于创作 ↗</button>` : ''}</div>
   <h2>${esc(title)}</h2>${r.title_en ? '<small>' + esc(r.title_en) + '</small>' : ''}
   ${k === 'posts' ? '<div class="fields divider">' + channel(r.douyin, '抖音') + channel(r.youtube, 'YouTube Shorts') + '</div>' : ''}
   ${r.source_stats ? '<small>' + metrics(r.source_stats) + '</small>' : ''}
   ${r.content ? '<p>统计周期 ' + esc(r.content_period) + ' · 粉丝 ' + esc(r.followers?.total ?? '待采集') + '</p><p>' + metrics(r.content) + '</p>' : ''}
   ${body ? '<details ' + (i === 0 || k === 'changes' ? 'open' : '') + '><summary>查看详情</summary><div class="stack">' + body + '</div></details>' : ''}
   </article>`;
  }
  const root = app.querySelector('#ops');
  async function select(k) {
    const ticket = ++seq;
    root.innerHTML =
      '<div class="flex">' +
      Object.entries(tabs)
        .map(
          ([key, label]) =>
            '<button data-tab="' +
            key +
            '" class="small ' +
            (key === k ? 'primary' : '') +
            '">' +
            label +
            '</button>',
        )
        .join('') +
      '</div><div id="loaded" class="stack"><p class="running">读取运营记录</p></div>';
    root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => select(b.dataset.tab)));
    try {
      const res = await api('ops?part=' + k);
      if (ticket !== seq || !root.isConnected) return;
      const { rows, counts, syncedAt, local, homes = [] } = res;
      root.querySelector('#loaded').innerHTML = `
     <div class="spread"><p class="sub">同步于 ${time(syncedAt)} · 北京时间 · 每 5 分钟检查更新</p><button class="quiet small" id="reloadOps">刷新</button></div>
     ${Date.now() - syncedAt > 900000 ? '<p class="warn">同步延迟，当前显示最近一次成功同步的记录。</p>' : ''}
     ${['posts', 'accounts'].includes(k) ? homes.map((g) => '<a class="profile-url" href="' + esc(g.home) + '" target="_blank" rel="noopener noreferrer">' + esc(g.platform) + ' · ' + esc(g.name) + ' ↗ ' + esc(g.home) + '</a>').join('') : ''}
     <div class="ops-stats">${['posts', 'teardowns', 'reviews', 'rules'].map((key) => '<div><small>' + tabs[key] + '</small><b>' + counts[key] + '</b></div>').join('')}</div>
     ${k === 'posts' && local.length ? '<details class="panel"><summary>本工作台发布任务 · ' + local.length + '</summary>' + local.map((t) => '<p>' + esc(t.title) + ' · ' + esc(t.platform) + ' · ' + esc(t.status) + [t.work, t.home].map((url, i) => (url ? '<a target="_blank" rel="noopener noreferrer" class="profile-url" href="' + esc(url) + '">' + (i ? '账号主页' : '查看作品') + ' ↗ ' + esc(url) + '</a>' : '')).join('') + '</p>').join('') + '</details>' : ''}
     <input type="search" aria-label="筛选运营记录" placeholder="按标题、日期或关键词筛选"><div class="stack" id="rows"></div>`;
      root.querySelector('#reloadOps').onclick = () => select(k);
      const box = root.querySelector('#rows');
      function filter(q) {
        box.innerHTML =
          rows.map((r, i) => (plain(r).toLowerCase().includes(q) ? row(k, r, i) : '')).join('') ||
          '<div class="empty">未找到对应记录</div>';
      }
      root.querySelector('input').oninput = (e) => filter(e.target.value.trim().toLowerCase());
      box.onclick = (e) => {
        const button = e.target.closest('[data-seed]');
        if (!button) return;
        const r = rows[Number(button.dataset.seed)];
        const notes = plain(
          [r.title_zh, r.hook_0_2s, r.lessons, r.actionable, r.text, r.conclusion, r.suggestions].filter(
            Boolean,
          ),
        ).slice(0, 1380);
        seed({
          label: tabs[k] + ' · ' + stamp(r),
          notes,
          idea:
            k === 'rules'
              ? ''
              : k === 'posts'
                ? '围绕「' + r.title_zh + '」设计全新的父女对话和反转'
                : k === 'teardowns'
                  ? '借鉴「' + r.title.slice(0, 70) + '」的节奏，用不同场景创作泡芙父女日常'
                  : '根据复盘建议，设计新一期泡芙父女日常',
        });
      };
      filter('');
    } catch {
      if (ticket === seq && root.isConnected)
        root.querySelector('#loaded').textContent = '暂时无法读取记录，请确认泡芙账号授权及同步状态。';
    }
  }
  await select('posts');
}
