import { state, check, field, h } from './ui.js';
import { accountLinks } from './review.js';

function admin() {
  const groups = (u) =>
    state.data.groups.map((g) => check('groups', g.label, g.id, u?.groups.includes(g.id))).join('');
  return `<h1>账号管理</h1><div class="stage"><section class="stack">
 <form class="panel stack" data-op="invite"><h2>添加成员</h2>${field('名字', 'name', '', false, 'required')}<div class="flex">${groups()}</div><small>选中可发布的账号组，成员仅能查看自己的作品。登录码只显示一次。</small><button class="primary">生成登录码</button></form>
 ${state.data.users
   .filter((u) => u.id !== 'admin')
   .map(
     (u) =>
       `<form class="panel stack" data-op="grant" data-id="${u.id}"><h2>${h(u.name)}</h2><div class="flex">${groups(u)}${check('disabled', '停用成员', 'yes', u.disabled)}</div><button>保存权限</button></form>`,
   )
   .join('')}
 <form class="panel stack" data-op="record"><h2>补录站外生图</h2><small>仅填写最近 24 小时经核实的 Nano Banana 3 成功张数。工作台出图自动记录，无需重复填写。</small>
 <div class="fields"><label class="field">分辨率<select name="size"><option>2K</option><option>1K</option></select></label>
 ${field('张数', 'count', '1', false, 'type="number" min="1" max="600" required')}</div>
 ${field('出图时间（北京时间）', 'at', '', false, 'type="datetime-local" required')}<button>补录用量</button></form>
 <section class="panel stack"><h2>任务记录</h2>${state.data.tasks.map((t) => '<small>' + h(state.data.users.find((u) => u.id === t.actor)?.name) + ' · ' + h(t.action) + ' · ' + h(t.step) + '</small>').join('')}</section></section>
 <aside class="stack">${state.data.groups
   .map(
     (
       g,
     ) => `<form class="panel stack" data-op="group" data-id="${g.id}"><h2>${h(g.label)} · ${g.profile ? '发布账号' : '待绑定'}</h2>
 ${Object.entries({
   label: '分组名称',
   profile: '浏览器资料名称',
   dy: '抖音昵称',
   dyHome: '抖音主页完整链接',
   yt: 'YouTube 频道名称',
   channel: 'YouTube 频道 ID',
 })
   .map(([k, v]) => field(v, k, g[k]))
   .join(
     '',
   )}<small>YouTube 主页由频道 ID 自动生成。抖音请粘贴作者主页地址。</small><button>保存绑定</button>${accountLinks(g)}</form>`,
   )
   .join('')}</aside></div>`;
}

export { admin };
