import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { checkPin, isPin } from './pin.mjs';

export function clientAddress(req, header = process.env.STUDIO_CLIENT_IP_HEADER) {
  const peer = req.socket.remoteAddress;
  if (header && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)) {
    const ip = req.headers[header.toLowerCase()];
    if (typeof ip === 'string' && !ip.includes('%') && isIP(ip))
      return new URL('http://' + (isIP(ip) === 6 ? '[' + ip + ']' : ip)).hostname;
  }
  return peer;
}

// Refuse new buckets at capacity instead of evicting an active limit.
export function loginLimiter(capacity = 1000) {
  const buckets = new Map();
  return (ip, now) => {
    const cutoff = now - 60000;
    for (const [source, times] of buckets) {
      if (times.at(-1) <= cutoff) buckets.delete(source);
    }
    if (!buckets.has(ip) && buckets.size >= capacity) return false;
    const recent = (buckets.get(ip) || []).filter((at) => at > cutoff);
    if (recent.length >= 10) return false;
    buckets.set(ip, [...recent, now]);
    return true;
  };
}

function sameDigest(saved, hash) {
  return (
    typeof saved === 'string' &&
    /^[a-f0-9]{64}$/.test(saved) &&
    timingSafeEqual(Buffer.from(saved, 'hex'), Buffer.from(hash, 'hex'))
  );
}

export function createAuth({ db, pinSecret, digest, key, persist, json, text }) {
  const accept = loginLimiter();
  function sessionFor(req) {
    const token = req.headers.cookie?.match(/(?:^|;\s*)vm=([\w-]+)(?:;|$)/)?.[1];
    if (!token) return;
    const hash = digest(token),
      now = Date.now();
    return db.sessions.find((row) => row.until > now && sameDigest(row.token, hash));
  }
  function login(req, res, body) {
    const ip = clientAddress(req),
      now = Date.now();
    if (!accept(ip, now)) return json(res, 429, { error: '请一分钟后再试' });
    const code = text(body.code);
    let user;
    if (pinSecret && isPin(code)) {
      const result = checkPin(db, code, pinSecret, ip, now);
      if (result.retry) {
        res.setHeader('Retry-After', result.retry);
        return json(res, 429, {
          error: '登录码输错次数过多，请在 ' + Math.ceil(result.retry / 60) + ' 分钟后重试',
        });
      }
      user = result.user;
      if (!user) persist();
    } else {
      const hash = digest(code);
      user = db.users.find((u) => !u.disabled && !u.pin && sameDigest(u.code, hash));
    }
    if (!user) return json(res, 401, { error: '登录码无效或已停用' });
    const value = key();
    db.sessions = db.sessions.filter((s) => s.until > now);
    db.sessions.push({ id: user.id, token: digest(value), until: now + 30 * 86400000 });
    persist();
    res.setHeader(
      'Set-Cookie',
      'vm=' + value + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000',
    );
    return json(res, 200, {});
  }
  return { login, sessionFor };
}
