// 高级制作台中的分镜占位。实际原片在创作页逐版预览。
const plan = await (await fetch('creator.json')).json();
document.body.style =
  'background:#16191d;color:#fff;display:grid;place-items:center;margin:0;height:100vh;font:42px system-ui';
const scene = document.createElement('div');
scene.style = 'width:66%;line-height:1.7;white-space:pre-wrap';
document.body.append(scene);
let t = 0;
window.SHOTS = plan.shots.map((s, i) => ({ ...s, id: '分镜 ' + (i + 1), t0: t, t1: (t += s.duration) }));
window.CUES = window.SHOTS.map((s) => ({ ...s, text: s.zh }));
window.DUR = t;
window.render = (time) => {
  const s = window.SHOTS.find((s) => time < s.t1) || window.SHOTS.at(-1);
  scene.textContent = s.id + '  /  画面说明\n' + s.visual + '\n\n' + s.speaker + '  ·  ' + s.zh + '\n' + s.en;
};
window.render(0);
window.READY = true;
