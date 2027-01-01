import { createHmac, timingSafeEqual } from 'node:crypto';

export const isPin = (code) => /^[0-9]{4}$/.test(code);

// Keep the installation key separate from studio.json. Never expose a PIN verifier in /data.
export function pinVerifier(code, secret) {
  if (!isPin(code) || secret?.length !== 32) throw new Error('登录码或本机密钥无效');
  return createHmac('sha256', secret)
    .update('studio-pin-v1:' + code)
    .digest('hex');
}

export function checkPin(db, code, secret, ip, now = Date.now()) {
  const windowMs = 15 * 60 * 1000;
  const source = createHmac('sha256', secret)
    .update('source:' + ip)
    .digest('hex');
  const recent = (db.pinFailures || []).filter((attempt) => attempt.at > now - windowMs);
  // Shared ceiling also covers attempts spread across multiple addresses.
  const sameSource = recent.filter((attempt) => attempt.source === source);
  const limited = recent.length >= 12 ? recent : sameSource.length >= 5 ? sameSource : null;
  if (limited) return { retry: Math.ceil((limited[0].at + windowMs - now) / 1000) };
  const candidate = Buffer.from(pinVerifier(code, secret), 'hex');
  const matches = db.users.filter((user) => {
    if (user.disabled || !/^[a-f0-9]{64}$/.test(user.pin || '')) return false;
    return timingSafeEqual(candidate, Buffer.from(user.pin, 'hex'));
  });
  db.pinFailures = recent;
  if (matches.length === 1) return { user: matches[0] };
  db.pinFailures.push({ source, at: now });
  return {};
}
