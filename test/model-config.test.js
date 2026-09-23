import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { Accounts } from '../src/accounts.js';
import { DEFAULT_CONFIG, saveConfig } from '../src/storage.js';
import { loadAccountConfig, saveAccountConfig, resolveModels, validateModelConfig, migrateModelConfig } from '../src/model-config.js';
import { listModels } from '../src/agents.js';
import { publicConfig } from '../src/web.js';
import { seatProfile } from '../src/strategies.js';

test('central user config migration is durable, idempotent, private and validates references', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'riverhush-models-')), accounts = new Accounts(home);
  try {
    const { user } = await accounts.authenticate({ username: 'legacy', password: 'correct horse battery staple' }, true, 'test');
    const file = path.join(home, 'users', user.id, 'config.json');
    const legacy = structuredClone(DEFAULT_CONFIG);
    delete legacy.opponents.local;
    legacy.opponents.llm.api_key = 'old-key';
    legacy.opponents.second = { ...legacy.opponents.llm, model: 'second-model', name: 'Second' };
    legacy.default_opponent = 'llm'; legacy.player_types = ['human', 'llm', 'second'];
    saveConfig(file, legacy);
    const original = fs.readFileSync(file, 'utf8');
    let config = loadAccountConfig(file);
    const id = config.opponents.llm.provider_id;
    assert.equal(Object.keys(config.providers).length, 1);
    assert.deepEqual(config.providers[id].models, ['your-model-name', 'second-model']);
    assert.equal(config.opponents.second.provider_id, id);
    assert.equal(config.opponents.llm.api_key, undefined);
    assert.equal(config.opponents.llm.base_url, undefined);
    assert.equal(resolveModels(config).opponents.llm.api_key, 'old-key');
    assert.equal(seatProfile({ opponent: 'llm', provider: 'openai-compatible', model: 'original-model', strategy: 'Original' }, resolveModels(config).opponents, 1).model, 'original-model');
    assert.deepEqual(loadAccountConfig(file), config);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    const input = publicConfig(config); input.providers[id].name = 'Updated';
    config = saveAccountConfig(file, input);
    assert.equal(config.providers[id].api_key, 'old-key');
    input.providers[id].api_key = 'new-key'; saveAccountConfig(file, input);
    assert.equal(loadAccountConfig(file).providers[id].api_key, 'new-key');
    input.providers[id].api_key = ''; saveAccountConfig(file, input);
    assert.equal(loadAccountConfig(file).providers[id].api_key, '');
    delete input.providers[id].api_key; saveAccountConfig(file, input);
    assert.equal(loadAccountConfig(file).providers[id].api_key, undefined);
    // Once migrated, legacy file contents are no longer a configuration source.
    fs.writeFileSync(file, 'invalid legacy backup');
    assert.equal(loadAccountConfig(file).providers[id].name, 'Updated');
    for (const change of [
      c => delete c.providers[id], c => c.providers[id].models = [],
      c => c.providers[id].models.push(c.providers[id].models[0]),
      c => c.providers[id].api_key = 'bad\nkey', c => c.providers[id].base_url = 'http://remote.example',
      c => c.opponents.llm.api_key_env = 'SERVER_KEY', c => c.default_opponent = 'missing',
    ]) {
      const invalid = structuredClone(input); change(invalid);
      assert.throws(() => saveAccountConfig(file, invalid));
      assert.deepEqual(loadAccountConfig(file), input);
    }
    const another = await accounts.authenticate({ username: 'fresh', password: 'correct horse battery staple' }, true, 'test');
    const freshFile = path.join(home, 'users', another.user.id, 'config.json');
    const fresh = loadAccountConfig(freshFile);
    assert.deepEqual(fresh.providers, {}); assert.deepEqual(Object.keys(fresh.opponents), ['practice']);
    fresh.providers.other = { name: 'Other', base_url: 'https://other.example', models: [], api_key: '••••••••' };
    assert.throws(() => saveAccountConfig(freshFile, fresh), /密钥/);
    assert.equal(accounts.db.prepare('SELECT COUNT(*) AS n FROM user_configs').get().n, 2);
    assert.throws(() => loadAccountConfig(path.join(home, 'users', 'missing', 'config.json')), /账号不存在/);
  } finally { accounts.close(); fs.rmSync(home, { recursive: true }); }
});

test('failed legacy migration preserves source and leaves no partial row', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'riverhush-migration-')), accounts = new Accounts(home);
  try {
    const { user } = await accounts.authenticate({ username: 'broken', password: 'correct horse battery staple' }, true, 'test');
    const file = path.join(home, 'users', user.id, 'config.json');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{broken');
    assert.throws(() => loadAccountConfig(file));
    assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
    assert.equal(accounts.db.prepare('SELECT COUNT(*) AS n FROM user_configs').get().n, 0);
    saveConfig(file, structuredClone(DEFAULT_CONFIG));
    assert.ok(loadAccountConfig(file).providers);
    const differentKeys = structuredClone(DEFAULT_CONFIG);
    differentKeys.opponents.local.base_url = differentKeys.opponents.llm.base_url;
    differentKeys.opponents.local.api_key = 'different-key';
    assert.equal(Object.keys(migrateModelConfig(differentKeys).providers).length, 2);
    const emptyProvider = loadAccountConfig(file);
    emptyProvider.providers.empty = { name: 'No auth', base_url: 'https://example.com/v1', models: [] };
    assert.equal(validateModelConfig(emptyProvider), emptyProvider);
  } finally { accounts.close(); fs.rmSync(home, { recursive: true }); }
});

test('model discovery sends GET and bearer key, deduplicates IDs and reports errors without selecting models', async () => {
  let response = { data: [{ id: 'z' }, { id: 'a' }, { id: 'z' }] }, status = 200, seen = [];
  const server = http.createServer((req, res) => { seen.push([req.method, req.url, req.headers.authorization]); res.writeHead(status); res.end(JSON.stringify(response)); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const provider = { base_url: `http://127.0.0.1:${server.address().port}/v1/`, api_key: 'private-key', models: [] };
  try {
    assert.deepEqual(await listModels(provider, false), ['a', 'z']);
    assert.deepEqual(seen[0], ['GET', '/v1/models', 'Bearer private-key']);
    assert.deepEqual(provider.models, []);
    response = { data: [] }; assert.deepEqual(await listModels(provider, false), []);
    response = { data: [{ id: 123 }] }; await assert.rejects(listModels(provider, false), /格式无效/);
    response = { error: 'private-key' }; status = 401;
    await assert.rejects(listModels(provider, false), error => error.message === '模型接口 HTTP 401');
    await assert.rejects(listModels(provider), /公网 HTTPS/);
    provider.api_key = ''; status = 200; response = { data: [{ id: 'local' }] };
    assert.deepEqual(await listModels(provider, false), ['local']);
    assert.equal(seen.at(-1)[2], undefined);
  } finally { server.closeAllConnections(); server.close(); await once(server, 'close'); }
});

test('LAN HTTP providers validate and work for both discovery and model decisions', async t => {
  const { choose } = await import('../src/agents.js');
  const { Hand } = await import('../src/engine.js');
  const { lanAddress } = await import('../src/model-network.js');
  const config = migrateModelConfig(structuredClone(DEFAULT_CONFIG));
  const id = config.opponents.llm.provider_id;
  for (const host of ['10.1.41.51', '172.16.0.1', '172.31.255.254', '192.168.1.20']) {
    assert.equal(lanAddress(host), true);
    config.providers[id].base_url = `http://${host}:1234/v1`;
    assert.equal(validateModelConfig(config), config);
  }
  for (const host of ['10.1.41.511', '172.15.0.1', '172.32.0.1', '169.254.169.254', '8.8.8.8']) {
    assert.equal(lanAddress(host), false);
    config.providers[id].base_url = `http://${host}:1234/v1`;
    assert.throws(() => validateModelConfig(config));
  }
  config.providers[id].base_url = 'http://10.1.41.51:1234/v1';
  config.providers[id].api_key = 'lan-test-key';
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, path: req.url, key: req.headers.authorization, body: Buffer.concat(chunks).toString() });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(req.url.endsWith('/models') ? { data: [{ id: 'lan-chat' }] } : { choices: [{ message: { content: '{"action":"fold","amount":null,"reason":"test"}' } }] }));
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const originalRequest = http.request, targets = [];
  // Substitute only the transport destination; exercise real account URL checks and HTTP parsing.
  t.mock.method(http, 'request', (target, options, callback) => {
    targets.push(target.href);
    return originalRequest(new URL(target.pathname, `http://127.0.0.1:${server.address().port}`), options, callback);
  });
  try {
    assert.deepEqual(await listModels(config.providers[id]), ['lan-chat']);
    const profile = { ...resolveModels(config).opponents.llm, accountMode: true };
    const decision = await choose(new Hand(), profile);
    assert.equal(decision.source, 'llm'); assert.equal(decision.action, 'fold');
    assert.deepEqual(targets, ['http://10.1.41.51:1234/v1/models', 'http://10.1.41.51:1234/v1/chat/completions']);
    assert.deepEqual(seen.map(r => [r.method, r.path, r.key]), [['GET', '/v1/models', 'Bearer lan-test-key'], ['POST', '/v1/chat/completions', 'Bearer lan-test-key']]);
    assert.equal(JSON.parse(seen[1].body).model, profile.model);
    await assert.rejects(listModels({ base_url: 'http://169.254.169.254/v1' }));
    assert.equal(targets.length, 2);
  } finally { t.mock.restoreAll(); server.closeAllConnections(); server.close(); await once(server, 'close'); }
});


test('token limits accept provider-sized budgets and reject invalid numbers', () => {
  for (const key of ['max_tokens', 'max_completion_tokens']) {
    const config = migrateModelConfig(structuredClone(DEFAULT_CONFIG));
    for (const value of [1, 16001, 65536, 384000]) {
      config.opponents.llm.parameters = { [key]: value };
      assert.equal(validateModelConfig(config), config);
    }
    for (const value of [0, -1, 1.5, '65536', null, true, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      config.opponents.llm.parameters = { [key]: value };
      assert.throws(() => validateModelConfig(config), /须为正整数/);
    }
  }
});
