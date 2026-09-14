import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const hash = value => createHash('sha256').update(value).digest('hex');
export const SESSION_SECONDS = 7 * 24 * 60 * 60;
export class Accounts {
  constructor(home) {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    const file = path.join(home, 'accounts.sqlite3');
    this.db = new DatabaseSync(file); fs.chmodSync(file, 0o600);
    this.db.exec(`PRAGMA busy_timeout=10000;
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS session_user ON sessions(user_id);`);
    this.attempts = new Map(); this.pending = 0;
  }
  async authenticate(body, register, address) {
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    const entry = this.attempts.get(address) || { count: 0, until: now + 60000 };
    if (entry.count >= 10 || this.pending >= 4 || (!this.attempts.has(address) && this.attempts.size >= 4096)) {
      throw Object.assign(Error('操作过于频繁，请一分钟后重试'), { status: 429 });
    }
    entry.count++; this.attempts.set(address, entry);
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = body.password;
    if (!/^[a-z0-9_-]{3,32}$/.test(username)) throw Error('用户名须为 3–32 位英文字母、数字、横线或下划线');
    if (typeof password !== 'string' || password.length < 12 || password.length > 128) throw Error('密码须为 12–128 个字符');
    const existing = this.db.prepare('SELECT * FROM users WHERE username=?').get(username);
    const salt = register ? randomBytes(16).toString('hex') : existing?.salt || '0'.repeat(32);
    this.pending++;
    let derived;
    try { derived = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }); }
    finally { this.pending--; }
    let user = existing;
    if (register) {
      user = { id: randomUUID(), username };
      const result = this.db.prepare('INSERT OR IGNORE INTO users VALUES (?,?,?,?)').run(user.id, username, salt, derived.toString('hex'));
      if (!result.changes) throw Object.assign(Error('用户名已被使用'), { status: 409 });
    } else if (!existing || !timingSafeEqual(derived, Buffer.from(existing.password_hash, 'hex'))) {
      throw Object.assign(Error('用户名或密码不正确'), { status: 401 });
    }
    const token = randomBytes(32).toString('hex');
    this.db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
    this.db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(hash(token), user.id, now + SESSION_SECONDS * 1000);
    return { user: { id: user.id, username }, token };
  }
  session(cookie = '') {
    const token = cookie.split(';').map(v => v.trim()).find(v => v.startsWith('riverhush_session='))?.slice(18);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    return this.db.prepare('SELECT users.id, users.username, sessions.id AS session_id FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.id=? AND expires>?').get(hash(token), Date.now()) || null;
  }
  logout(session) { if (session) this.db.prepare('DELETE FROM sessions WHERE id=?').run(session.session_id); }
  close() { this.db.close(); }
}

export function accountHome(home, username) {
  const db = new DatabaseSync(path.join(home, 'accounts.sqlite3'), { readOnly: true });
  try {
    const user = db.prepare('SELECT id FROM users WHERE username=?').get(username.trim().toLowerCase());
    if (!user) throw Error('账号不存在，请先在网页注册');
    return path.join(home, 'users', user.id);
  } finally { db.close(); }
}
