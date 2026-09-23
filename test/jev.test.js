import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { Hand } from '../src/engine.js';
import { jevAdvice } from '../src/agents.js';
import { ROOT, Store, loadConfig, dbPath, validateConfig } from '../src/storage.js';
import { createGameServer } from '../src/web.js';
import { Accounts } from '../src/accounts.js';
import { loadAccountConfig, saveAccountConfig, HIDDEN_KEY } from '../src/model-config.js';

const profile = { base_url: 'https://api.typesafe.ai/v1', model: 'jev-latest', api_key: 'private-jev-key', api_key_env: '', timeout_seconds: 1 };

test('Jev protocol, legal sizing, privacy, errors, web configuration and CLI help leave decisions to the player', async () => {
  let mode = 'valid', seen = [];
  const endpoint = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); seen.push({ body, url: req.url, key: req.headers.authorization });
    if (mode === 'timeout') return;
    if (mode === 'http') { res.writeHead(401); res.end('private-jev-key'); return; }
    const keys = Object.keys(body.questions.action.criteria), choice = keys.at(-1);
    const answer = { type: 'choice', choice, confidence: 0.8, probabilities: Object.fromEntries(keys.map(k => [k, k === choice ? 0.7 : k === keys[0] ? 0.3 : 0])) };
    if (mode === 'choice') answer.choice = 'raise_999999';
    if (mode === 'confidence') answer.confidence = 2;
    if (mode === 'probabilities') delete answer.probabilities[choice];
    res.end(mode === 'json' ? '{bad' : JSON.stringify({ answers: { action: answer } }));
  });
  endpoint.listen(0, '127.0.0.1'); await once(endpoint, 'listening');
  const p = { ...profile, base_url: `http://127.0.0.1:${endpoint.address().port}/v1/` };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'riverhush-jev-')), file = path.join(home, 'config.json');
  const config = loadConfig(file), store = new Store(dbPath(config, file));
  let web;
  try {
    const h = new Hand(), before = h.dump();
    const result = await jevAdvice(h, p);
    assert.equal(result.action, 'raise'); assert.equal(result.amount, h.legal().raise_max);
    assert.equal(result.alternatives.length, Object.keys(seen[0].body.questions.action.criteria).length);
    assert.deepEqual(result.alternatives[0], { action: 'raise', amount: h.legal().raise_max, probability: 0.7 });
    assert.equal(result.alternatives[1].probability, 0.3);
    assert.ok(result.alternatives.some(option => option.probability === 0));
    assert.equal(result.confidence, 0.8); assert.deepEqual(h.dump(), before);
    assert.equal(seen[0].url, '/v1/systemone'); assert.equal(seen[0].key, 'Bearer private-jev-key');
    assert.equal(seen[0].body.model, 'jev-latest');
    assert.deepEqual(JSON.parse(seen[0].body.state), h.view(0));
    assert.ok(!JSON.stringify(seen[0].body).includes('private-jev-key'));
    for (const id of Object.keys(seen[0].body.questions.action.criteria)) {
      const [action, amount] = id.split('_'); h.validate(action, amount ? Number(amount) : null);
    }
    for (mode of ['choice', 'confidence', 'probabilities', 'json', 'timeout']) {
      await assert.rejects(jevAdvice(h, p), /模型超时、连接或响应校验失败/);
      assert.deepEqual(h.dump(), before);
    }
    mode = 'http'; await assert.rejects(jevAdvice(h, p), /HTTP 401/);
    const calls = seen.length;
    await assert.rejects(jevAdvice(h, null), /配置 Jev/);
    await assert.rejects(jevAdvice(h, { ...p, api_key: '' }), /未配置 API Key/);
    await assert.rejects(jevAdvice(h, p, true), /模型超时/); // Account transport rejects loopback.
    assert.equal(seen.length, calls);
    mode = 'valid';
    const short = new Hand({ stack: 3 });
    await jevAdvice(short, p);
    assert.equal(Object.keys(seen.at(-1).body.questions.action.criteria).filter(k => k.startsWith('raise_')).length, 1);
    h.act({ action: 'call' });
    await assert.rejects(jevAdvice(h, p), /你的行动回合/);

    web = createGameServer(store, file); web.listen(0, '127.0.0.1'); await once(web, 'listening');
    const base = `http://127.0.0.1:${web.address().port}`;
    const bootstrap = await (await fetch(base + '/api/bootstrap')).json();
    const save = async c => (await fetch(base + '/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Poker-Token': bootstrap.token }, body: JSON.stringify(c) })).json();
    let saved = await save({ ...bootstrap.config, jev: p });
    assert.equal(saved.config.jev.api_key, HIDDEN_KEY);
    saved = await save(saved.config); assert.equal(saved.ok, true);
    assert.equal(loadConfig(file).jev.api_key, p.api_key);
    const run = async input => {
      const child = spawn(process.execPath, [path.join(ROOT, 'bin/riverhush.js'), '--home', home, '--hands', '1', ...(store.all().length ? ['--resume'] : [])], { signal: AbortSignal.timeout(10000) });
      let output = ''; child.stdout.on('data', c => output += c); child.stderr.on('data', c => output += c); child.stdin.end(input);
      assert.equal((await once(child, 'close'))[0], 0, output); return output;
    };
    const n = seen.length, output = await run(' HELP \nhelp\nq\n');
    assert.equal(seen.length, n + 2); assert.match(output, /Jev 建议：raise/); assert.match(output, /80.0%（不是胜率）/);
    assert.match(output, /候选动作概率/);
    assert.match(output, /  raise \d+ · 70.0%/);
    assert.match(output, / · 30.0%/); assert.match(output, / · 0.0%/);
    saved.config.language = 'en'; await save(saved.config);
    const english = await run('help\nq\n');
    assert.match(english, /Candidate action probabilities/);
    assert.match(english, /  raise \d+ · 70.0%/);
    saved.config.language = 'zh'; await save(saved.config);
    assert.equal(store.all()[0].hand.actions.length, 0);
    assert.ok(!JSON.stringify(store.all()).includes(p.api_key));
    mode = 'http'; assert.match(await run('help\nq\n'), /Jev 建议不可用：模型接口 HTTP 401/);
    assert.equal(store.all()[0].hand.actions.length, 0);
    saved.config.jev.api_key = ''; await save(saved.config);
    assert.match(await run('help\nq\n'), /未配置 API Key/);
    saved.config.jev = null; await save(saved.config);
    assert.match(await run('help\nq\n'), /配置 Jev/);
    const old = { ...config }; delete old.jev; assert.equal(validateConfig(old).jev, null);
    for (const bad of [{ timeout_seconds: 0 }, { api_key: 'bad\nkey' }, { base_url: 'http://remote.example' }, { extra: true }]) {
      assert.throws(() => validateConfig({ ...config, jev: { ...p, ...bad } }));
    }
  } finally {
    if (web) { web.closeAllConnections(); await new Promise(resolve => web.close(resolve)); }
    endpoint.closeAllConnections(); await new Promise(resolve => endpoint.close(resolve));
    store.close(); fs.rmSync(home, { recursive: true, force: true });
  }
});

test('web account Jev configuration persists, masks and preserves keys and reaches CLI --user', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'riverhush-jev-account-')), accounts = new Accounts(home);
  let server, store;
  try {
    const { user } = await accounts.authenticate({ username: 'jevuser', password: 'correct horse battery staple' }, true, 'test');
    const file = path.join(home, 'users', user.id, 'config.json'), config = loadAccountConfig(file);
    store = new Store(dbPath(config, file)); server = createGameServer(store, file, { accountMode: true });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`, boot = await (await fetch(base + '/api/bootstrap')).json();
    const save = async c => (await fetch(base + '/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Poker-Token': boot.token }, body: JSON.stringify(c) })).json();
    let saved = await save({ ...boot.config, jev: profile });
    assert.equal(saved.config.jev.api_key, HIDDEN_KEY);
    saved = await save(saved.config); assert.equal(saved.ok, true);
    assert.equal(loadAccountConfig(file).jev.api_key, profile.api_key);
    assert.throws(() => saveAccountConfig(file, { ...saved.config, jev: { ...profile, api_key_env: 'SERVER_SECRET' } }), /表单/);
    saved.config.jev.api_key = ''; saved = await save(saved.config);
    assert.equal(loadAccountConfig(file).jev.api_key, '');
    const child = spawn(process.execPath, [path.join(ROOT, 'bin/riverhush.js'), '--home', home, '--user', 'jevuser', '--hands', '1'], { signal: AbortSignal.timeout(10000) });
    let output = ''; child.stdout.on('data', c => output += c); child.stderr.on('data', c => output += c); child.stdin.end('help\nq\n');
    assert.equal((await once(child, 'close'))[0], 0, output);
    assert.match(output, /Jev 建议不可用：未配置 API Key/);
    assert.equal(store.all()[0].hand.actions.length, 0);
    saved.config.jev = null; assert.equal((await save(saved.config)).config.jev, null);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    store?.close(); accounts.close(); fs.rmSync(home, { recursive: true, force: true });
  }
});
