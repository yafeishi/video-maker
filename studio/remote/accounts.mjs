// Only canonical public links leave the server. Never use editor or signed URLs.
export function douyinHome(value) {
  if (!value) return '';
  let u;
  try {
    u = new URL(value.trim());
  } catch {}
  const match = u?.pathname.match(/^\/user\/(MS4[\w-]{10,160})\/?$/);
  if (
    !match ||
    !['https://www.douyin.com', 'https://douyin.com'].includes(u.origin) ||
    u.username ||
    u.password
  )
    throw Error('UI 请填写完整的抖音作者主页链接，如 https://www.douyin.com/user/MS4…');
  return 'https://www.douyin.com/user/' + match[1];
}
export function homepage(g, platform) {
  if (platform === 'dy') return douyinHome(g.dyHome);
  return /^UC[\w-]{22}$/.test(g.channel) ? 'https://www.youtube.com/channel/' + g.channel : '';
}
export function workLink(platform, id) {
  if (platform === 'dy' && /^\d{10,24}$/.test(id)) return 'https://www.douyin.com/video/' + id;
  if (platform === 'yt' && /^[\w-]{11}$/.test(id)) return 'https://www.youtube.com/watch?v=' + id;
  return '';
}
