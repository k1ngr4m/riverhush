import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { DEFAULT_CONFIG, loadConfig, saveConfig, validateConfig } from './storage.js';

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const idOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(id);
export const HIDDEN_KEY = '••••••••';

export function restoreJevKey(config, previous) {
  if (config.jev?.api_key === HIDDEN_KEY) {
    if (!previous.jev?.api_key) throw Error('Jev 没有可保留的密钥');
    config.jev.api_key = previous.jev.api_key;
  }
}

export function resolveModels(config) {
  if (!config.providers) return config;
  const result = structuredClone(config);
  delete result.providers;
  for (const p of Object.values(result.opponents)) {
    if (p.provider === 'baseline') continue;
    const provider = config.providers[p.provider_id];
    if (!provider) throw Error('供应商不存在，请先保存供应商');
    delete p.provider_id;
    Object.assign(p, { base_url: provider.base_url, api_key: provider.api_key || '', api_key_env: '' });
  }
  return result;
}

export function validateModelConfig(config) {
  if (!object(config) || !object(config.providers) || !object(config.opponents)) throw Error('供应商或对手配置无效');
  if (!Object.hasOwn(config, 'jev')) config.jev = null;
  if (config.jev?.api_key_env) throw Error('账号 Jev 密钥请在表单中填写');
  if (Object.keys(config.providers).length > 100) throw Error('最多配置 100 个供应商');
  for (const [id, p] of Object.entries(config.providers)) {
    if (!idOK(id) || !object(p) || Object.keys(p).some(k => !['name', 'base_url', 'api_key', 'models'].includes(k))) throw Error('供应商配置无效');
    if (typeof p.base_url !== 'string' || ('api_key' in p && typeof p.api_key !== 'string')) throw Error('供应商地址和密钥须为文本');
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 4000) throw Error('供应商名称不能为空，最多 4000 字');
    if (!Array.isArray(p.models) || p.models.length > 1000 || p.models.some(m => typeof m !== 'string' || !m.trim() || m !== m.trim() || m.length > 4000) || new Set(p.models).size !== p.models.length) throw Error('模型 ID 必须非空且不能重复，最多 1000 个');
    // Reuse the existing connection and key validation even before a model is selected.
    const check = structuredClone(DEFAULT_CONFIG);
    check.opponents = { probe: { ...check.opponents.llm, name: p.name, base_url: p.base_url, api_key: p.api_key ?? '', api_key_env: '' } };
    check.default_opponent = 'probe';
    validateConfig(check);
  }
  for (const p of Object.values(config.opponents)) {
    if (!object(p)) throw Error('对手配置无效');
    if (p.provider === 'baseline') {
      if (Object.keys(p).some(k => !['name', 'provider', 'strategy'].includes(k))) throw Error('本地陪练配置含未知字段');
      continue;
    }
    if (Object.keys(p).some(k => !['name', 'provider', 'provider_id', 'model', 'strategy', 'timeout_seconds', 'parameters'].includes(k))) throw Error('连接信息请在供应商中配置');
    if (!idOK(p.provider_id) || !Object.hasOwn(config.providers, p.provider_id)) throw Error('供应商仍被对手引用，请先调整对手配置');
    if (!config.providers[p.provider_id].models.includes(p.model)) throw Error('模型仍被对手引用或尚未添加，请先调整对手配置');
  }
  validateConfig(resolveModels(config));
  return config;
}

export function migrateModelConfig(legacy) {
  const config = structuredClone(legacy);
  config.providers = {};
  for (const p of Object.values(config.opponents)) {
    if (p.provider === 'baseline') continue;
    const base_url = p.base_url.replace(/\/+$/, ''), api_key = p.api_key || '';
    let id = Object.keys(config.providers).find(id => config.providers[id].base_url === base_url && config.providers[id].api_key === api_key);
    if (!id) {
      id = randomUUID();
      config.providers[id] = { name: p.name, base_url, api_key, models: [] };
    }
    if (!config.providers[id].models.includes(p.model)) config.providers[id].models.push(p.model);
    p.provider_id = id;
    delete p.base_url; delete p.api_key; delete p.api_key_env;
  }
  return validateModelConfig(config);
}

function withAccount(file, fn) {
  const home = path.dirname(file), userId = path.basename(home);
  const db = new DatabaseSync(path.join(home, '..', '..', 'accounts.sqlite3'));
  try {
    db.exec(`PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS user_configs (user_id TEXT PRIMARY KEY REFERENCES users(id), config TEXT NOT NULL);`);
    if (!db.prepare('SELECT id FROM users WHERE id=?').get(userId)) throw Error('账号不存在');
    return fn(db, userId);
  } finally { db.close(); }
}

export function loadAccountConfig(file) {
  return withAccount(file, (db, userId) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT config FROM user_configs WHERE user_id=?').get(userId);
      if (row) { const config = validateModelConfig(JSON.parse(row.config)); db.exec('COMMIT'); return config; }
      if (!fs.existsSync(file)) {
        const fresh = structuredClone(DEFAULT_CONFIG);
        fresh.opponents = { practice: fresh.opponents.practice };
        saveConfig(file, fresh);
      }
      const config = migrateModelConfig(loadConfig(file));
      db.prepare('INSERT INTO user_configs(user_id,config) VALUES (?,?)').run(userId, JSON.stringify(config));
      db.exec('COMMIT'); return config;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  });
}

export function saveAccountConfig(file, input) {
  return withAccount(file, (db, userId) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const previous = JSON.parse(db.prepare('SELECT config FROM user_configs WHERE user_id=?').get(userId).config);
      const config = structuredClone(input);
      if (config.database !== previous.database) throw Error('不能通过配置接口修改数据库路径');
      for (const [id, p] of Object.entries(config.providers || {})) {
        if (p?.api_key === HIDDEN_KEY) {
          if (!previous.providers[id]?.api_key) throw Error('此供应商没有可保留的密钥');
          p.api_key = previous.providers[id].api_key;
        }
      }
      restoreJevKey(config, previous);
      validateModelConfig(config);
      db.prepare('UPDATE user_configs SET config=? WHERE user_id=?').run(JSON.stringify(config), userId);
      db.exec('COMMIT'); return config;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  });
}
