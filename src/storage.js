import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { lanAddress } from './model-network.js';
import { validatePlayerTypes } from './strategies.js';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const DEFAULT_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max = 4000) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
export function validateConfig(c) {
  if (object(c) && !Object.hasOwn(c, 'jev')) c.jev = null;
  if (object(c) && !Object.hasOwn(c, 'language')) c.language = 'zh';
  if (object(c) && !['zh', 'en'].includes(c.language)) throw Error('language 必须为 zh 或 en / language must be zh or en');
  if (object(c) && !Object.hasOwn(c, 'player_types')) c.player_types = ['human'];
  if (object(c) && !Object.hasOwn(c, 'players')) c.players = 2;
  if (!object(c) || Object.keys(c).sort().join() !== Object.keys(DEFAULT_CONFIG).sort().join()) throw Error('配置字段须与 config.example.json 一致');
  for (const [key, min, max] of [['players', 2, 9], ['stack_bb', 2, 1000], ['small_blind', 1, 10000], ['big_blind', 2, 20000]]) {
    if (!Number.isSafeInteger(c[key]) || c[key] < min || c[key] > max) throw Error(`${key} 必须为 ${min}–${max} 的整数`);
  }
  if (c.small_blind >= c.big_blind) throw Error('小盲必须小于大盲');
  if (!text(c.database)) throw Error('database 不能为空');
  if (!object(c.opponents) || Object.keys(c.opponents).length < 1 || Object.keys(c.opponents).length > 20) throw Error('请配置 1–20 个对手');
  validatePlayerTypes(c.player_types, c.opponents);
  if (typeof c.default_opponent !== 'string' || !Object.hasOwn(c.opponents, c.default_opponent)) throw Error('默认对手不存在');
  const profiles = Object.entries(c.opponents);
  if (c.jev !== null) {
    if (!object(c.jev) || Object.keys(c.jev).some(k => !['base_url', 'model', 'api_key', 'api_key_env', 'timeout_seconds'].includes(k))) throw Error('Jev 配置字段无效');
    profiles.push(['jev', { ...c.jev, name: 'Jev', provider: 'openai-compatible', strategy: 'CLI advice', parameters: {} }]);
  }
  for (const [id, p] of profiles) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id) || !object(p)) throw Error('对手标识仅支持字母、数字、横线和下划线');
    if (!['baseline', 'openai-compatible'].includes(p.provider)) throw Error('provider 必须是 baseline 或 openai-compatible');
    const fields = ['name', 'provider', 'strategy'];
    if (p.provider !== 'baseline') fields.push('base_url', 'model', 'api_key_env', 'timeout_seconds', 'parameters');
    if (fields.some(k => !Object.hasOwn(p, k)) || Object.keys(p).some(k => !fields.includes(k) && k !== 'api_key')) {
      throw Error('对手配置字段不完整或含未知字段');
    }
    if (!text(p.name) || !text(p.strategy)) throw Error('name 和 strategy 须为 1–4000 字文本');
    if ('api_key' in p && (typeof p.api_key !== 'string' || p.api_key.length > 4000 || /[\r\n]/.test(p.api_key))) throw Error('api_key 须为不含换行的文本，最多 4000 字');
    if (p.provider === 'baseline') continue;
    let url;
    try { url = new URL(p.base_url); } catch { throw Error('base_url 不是合法 URL'); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      (url.protocol === 'http:' && !lanAddress(url.hostname) && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
      throw Error('base_url 须为 HTTPS 地址，本机或内网 IP 模型可用 HTTP；不得在 URL 中包含密钥');
    }
    if (!text(p.model) || typeof p.api_key_env !== 'string' || (p.api_key_env && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(p.api_key_env))) throw Error('model 或 api_key_env 无效');
    if (!Number.isInteger(p.timeout_seconds) || p.timeout_seconds < 1 || p.timeout_seconds > 120) throw Error('超时须为 1–120 秒');
    const params = p.parameters;
    if (!object(params) || Object.keys(params).some(k => !['temperature', 'max_tokens', 'max_completion_tokens', 'reasoning_effort', 'thinking', 'response_format'].includes(k))) throw Error('parameters 含未知字段');
    for (const key of ['max_tokens', 'max_completion_tokens']) if (Object.hasOwn(params, key) && (!Number.isInteger(params[key]) || params[key] < 1 || params[key] > 16000)) throw Error(`${key} 须为 1–16000 的整数`);
    if ('max_tokens' in params && 'max_completion_tokens' in params) throw Error('两种 token 上限只能选一种');
    if ('temperature' in params && (typeof params.temperature !== 'number' || !Number.isFinite(params.temperature) || params.temperature < 0 || params.temperature > 2)) throw Error('temperature 须为 0–2 的数字');
    if ('reasoning_effort' in params && !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(params.reasoning_effort)) throw Error('reasoning_effort 无效');
    for (const [key, allowed] of [['thinking', ['enabled', 'disabled']], ['response_format', ['text', 'json_object']]]) {
      if (key in params && (!object(params[key]) || Object.keys(params[key]).join() !== 'type' || !allowed.includes(params[key].type))) throw Error(`${key} 格式无效`);
    }
  }
  return c;
}
export function saveConfig(file, config) {
  validateConfig(config); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(config, null, 2) + '\n'); fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}
export function loadConfig(file) {
  if (!fs.existsSync(file)) saveConfig(file, structuredClone(DEFAULT_CONFIG));
  let config;
  try { config = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw Error('无法读取配置 JSON，请检查 config.json'); }
  return validateConfig(config);
}
export const dbPath = (config, configFile) => path.resolve(path.dirname(configFile), config.database);
export function profileFor(config, key, configFile) {
  if (!Object.hasOwn(config.opponents, key)) throw Error(`未知对手：${key}`);
  const profile = { ...config.opponents[key] };
  return profile;
}

export class Store {
  constructor(file) {
    this.path = file; fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA busy_timeout=10000; CREATE TABLE IF NOT EXISTS hands (id TEXT PRIMARY KEY, created TEXT NOT NULL, record TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', bookmarked INTEGER NOT NULL DEFAULT 0)");
  }
  save(record) {
    this.db.prepare('INSERT INTO hands(id,created,record) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record')
      .run(record.hand.id, record.hand.created, JSON.stringify(record));
  }
  unpack(row) {
    if (!row) throw Error('手牌不存在');
    return { ...JSON.parse(row.record), note: row.note, bookmarked: Boolean(row.bookmarked) };
  }
  get(id) { if (typeof id !== 'string') throw Error('手牌编号无效'); return this.unpack(this.db.prepare('SELECT * FROM hands WHERE id=?').get(id)); }
  all() {
    // ponytail: local history scan; add indexed pagination when history exceeds ~10k hands.
    return this.db.prepare('SELECT * FROM hands ORDER BY created DESC').all().map(row => this.unpack(row));
  }
  discard(id) {
    const record = this.get(id);
    if (record.hand.done || record.demo) throw Error('只能放弃未完成的真实对局');
    this.db.prepare('DELETE FROM hands WHERE id=?').run(id);
  }
  annotate(id, note, bookmarked) {
    if (typeof id !== 'string' || typeof note !== 'string' || note.length > 10000 || typeof bookmarked !== 'boolean') throw Error('笔记最多 10000 字，收藏必须为布尔值');
    if (!this.db.prepare('UPDATE hands SET note=?, bookmarked=? WHERE id=?').run(note, Number(bookmarked), id).changes) throw Error('手牌不存在');
  }
  close() { this.db.close(); }
}

export function migrate(sourceDir, homeDir) {
  const sourceFile = path.resolve(sourceDir, 'config.json'), targetFile = path.join(homeDir, 'config.json');
  if (!fs.existsSync(sourceFile)) throw Error('迁移目录中没有 config.json');
  if (path.resolve(sourceDir) === path.resolve(homeDir)) throw Error('迁移目录不能与数据目录相同');
  const source = loadConfig(sourceFile);
  if (!fs.existsSync(targetFile)) {
    const next = structuredClone(source); next.database = 'data/poker.sqlite3';
    saveConfig(targetFile, next);
  }
  const store = new Store(dbPath(loadConfig(targetFile), targetFile));
  const fromPath = dbPath(source, sourceFile);
  let from, count = 0;
  try {
    if (fs.existsSync(fromPath)) {
      from = new DatabaseSync(fromPath, { readOnly: true });
      store.db.exec('BEGIN IMMEDIATE');
      try {
        const insert = store.db.prepare('INSERT OR IGNORE INTO hands(id,created,record,note,bookmarked) VALUES (?,?,?,?,?)');
        for (const row of from.prepare('SELECT * FROM hands').all()) count += Number(insert.run(row.id, row.created, row.record, row.note, row.bookmarked).changes);
        store.db.exec('COMMIT');
      } catch (e) { store.db.exec('ROLLBACK'); throw e; }
    }
  } finally { from?.close(); store.close(); }
  return count;
}

export function acquireLock(file) {
  if (fs.existsSync(file)) {
    let pid;
    try { pid = JSON.parse(fs.readFileSync(file, 'utf8')).pid; } catch { throw Error(`已有启动中的进程，请稍后重试：${file}`); }
    let alive = true;
    if (!Number.isInteger(pid) || pid < 1) throw Error('锁文件无效，请检查 ' + file);
    try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') alive = false; }
    if (alive) throw Error('已有进程正在使用此牌库，请先退出另一场对局或网页服务');
    fs.unlinkSync(file);
  }
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 });
  return () => { if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).pid === process.pid) fs.unlinkSync(file); };
}
