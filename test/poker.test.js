import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Hand, DECK, rankHand, compare, publicRecord, recordFor, nextRecord } from '../src/engine.js';
import { choose, baseline, equity, openingMix, review } from '../src/agents.js';
import { ROOT, Store, DEFAULT_CONFIG, loadConfig, saveConfig, dbPath, migrate, acquireLock } from '../src/storage.js';
import { strategyPresets, seatStrategies, seatProfile, validatePlayerTypes } from '../src/strategies.js';
import { createServer } from '../src/web.js';

const rng = (seed = 42) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'riverhush-test-'));
const makeRecord = h => ({ hand: h.dump(), session: 'test', opponent: 'practice', opponent_name: '测试陪练',
  provider: 'baseline', model: 'baseline', strategy: '平衡', demo: false });
async function cli(args, input = '', cwd = ROOT) {
  const child = spawn(process.execPath, [path.join(ROOT, 'bin/riverhush.js'), ...args], { cwd, signal: AbortSignal.timeout(10000) });
  let stdout = '', stderr = '';
  child.stdout.on('data', c => stdout += c); child.stderr.on('data', c => stderr += c);
  child.stdin.end(input);
  const [code] = await once(child, 'close'); return { code, stdout, stderr };
}

test('best-five ranking, kickers, wheel and two triplets', () => {
  for (const [cards, rank] of [
    ['As Ks Qs Js Ts 2d 3h', [8,14]], ['As 2s 3s 4s 5s Kd Kh', [8,5]],
    ['Ah Ad Ac As Kh Qd Js', [7,14,13]], ['Ah Ad Ac Kh Kd Kc 2s', [6,14,13]],
    ['Ah Jh 8h 5h 3h 2h Ks', [5,14,11,8,5,3]], ['Ah 2d 3c 4s 5h Kd Qc', [4,5]],
    ['Ah Ad Ac Kh Qd Jc 2s', [3,14,13,12]], ['Ah Ad Kh Kd Qs Qd 2s', [2,14,13,12]],
    ['Ah Ad Kh Qd Js 9c 2s', [1,14,13,12,11]], ['Ah Jd 9h 7d 5s 3c 2s', [0,14,11,9,7,5]],
  ]) assert.deepEqual(rankHand(cards.split(' ')), rank);
  assert.equal(compare(rankHand('Ah Ad Kh Qd Js 9c 2s'.split(' ')), rankHand('Ah Ad Kh Qd Ts 9c 2s'.split(' '))), 1);
});

test('heads-up order, big blind option and atomic invalid raises', () => {
  const h = new Hand(); assert.equal(h.actor, 0);
  for (const [action, amount] of [['check', null], ['raise', 3], ['raise', 201], ['raise', true], ['raise', 4.2], ['raise', '4']]) {
    const before = h.dump(); assert.throws(() => h.act({ action, amount })); assert.deepEqual(h.dump(), before);
  }
  h.act({ action: 'call' }); assert.equal(h.actor, 1); assert.equal(h.street, 'preflop'); assert.equal(h.legal().call, 0);
  h.act({ action: 'check' }); assert.equal(h.actor, 1); assert.equal(h.street, 'flop');
  h.act({ action: 'check' }); h.act({ action: 'check' }); assert.equal(h.street, 'turn'); assert.equal(h.actor, 1);
  const r = new Hand(); r.act({ action: 'raise', amount: 6 }); assert.equal(r.legal().raise_min, 10);
  r.act({ action: 'raise', amount: 14 }); assert.equal(r.legal().raise_min, 22);
});

test('short all-ins, uncalled refund, folds and split pots', () => {
  let h = new Hand({ stack: [200, 15] });
  h.act({ action: 'raise', amount: 10 }); h.act({ action: 'raise', amount: 15 });
  assert.ok(!h.legal().actions.includes('raise')); h.act({ action: 'call' });
  assert.equal(h.done, true); assert.equal(h.result.pot, 30); assert.equal(h.stacks[0] + h.stacks[1], 215);
  h = new Hand({ stack: [200, 20] }); h.act({ action: 'raise', amount: 200 });
  const advice = baseline(h.view(h.actor), { random: rng(), samples: 5 });
  assert.match(advice.reason, /45%/); // Exclude 180 uncallable chips from the pot odds.
  h.act({ action: 'call' }); assert.deepEqual(h.result.refunds, [180, 0]); assert.equal(h.result.pot, 40);
  h = new Hand(); h.act({ action: 'fold' }); assert.deepEqual(h.result.net, [-1, 1]);
  h = new Hand(); h.act({ action: 'call' }); h.act({ action: 'check' });
  h.street = 'river'; h.board = 'As Ks Qs Js Ts'.split(' '); h.hole = [['2d','3d'],['4h','5h']];
  h.act({ action: 'check' }); h.act({ action: 'check' }); assert.deepEqual(h.result.winners, [0,1]); assert.deepEqual(h.result.net, [0,0]);
});

test('1,000 random hands terminate and conserve all chips', () => {
  const random = rng(513);
  for (let i = 0; i < 1000; i++) {
    const h = new Hand({ stack: [2 + Math.floor(random() * 199), 2 + Math.floor(random() * 199)], button: i % 2, random });
    let actions = 0;
    while (!h.done) {
      assert.equal(h.stacks[0] + h.stacks[1] + h.pot, h.starting[0] + h.starting[1]);
      assert.ok(h.stacks.every(s => s >= 0));
      const legal = h.legal(), action = legal.actions[Math.floor(random() * legal.actions.length)];
      const amount = action === 'raise' ? legal.raise_min + Math.floor(random() * (legal.raise_max - legal.raise_min + 1)) : null;
      h.act({ action, amount }); assert.ok(++actions < 80);
    }
    assert.equal(h.result.net[0] + h.result.net[1], 0);
    assert.equal(h.stacks[0] + h.stacks[1], h.starting[0] + h.starting[1]);
    assert.equal(new Set([...h.hole.flat(), ...h.board]).size, 4 + h.board.length);
  }
});

test('baseline, range weights and reproducible review use only past information', () => {
  const random = rng(9);
  assert.equal(equity(['As','Ks'], ['Qs','Js','Ts'], 20, random), 1);
  for (const a of DECK.filter(c => c[1] === 's')) for (const b of DECK.filter(c => c[1] === 'h')) {
    assert.ok(Math.abs(Object.values(openingMix([a,b])).reduce((a,b) => a + b, 0) - 1) < 0.00001);
  }
  const h = new Hand({ random });
  assert.throws(() => review(h.dump(), 0));
  while (!h.done) h.act(baseline(h.view(h.actor), { random, samples: 20 }));
  const original = review(h.dump(), 0), modified = h.dump();
  modified.hole[1] = ['As', 'Ks']; modified.board = [];
  assert.deepEqual(review(modified, 0), original);
  assert.ok(h.snapshots[0].legal.actions.includes(original.action));
});

test('persistence, legacy migration and annotations survive further actions', () => {
  const source = temp(), destination = temp(), file = path.join(source, 'config.json');
  const config = loadConfig(file), store = new Store(dbPath(config, file));
  try {
    const h = new Hand(); h.act({ action: 'call' }); const record = makeRecord(h); store.save(record);
    store.annotate(h.id, '已有复盘笔记', true);
    const restored = Hand.restore(store.get(h.id).hand); assert.deepEqual(restored.dump(), h.dump());
    restored.act({ action: 'check' }); record.hand = restored.dump(); store.save(record);
    assert.equal(store.get(h.id).note, '已有复盘笔记');
    assert.equal(migrate(source, destination), 1); assert.equal(migrate(source, destination), 0);
    const migratedFile = path.join(destination, 'config.json'), migratedConfig = loadConfig(migratedFile);
    assert.equal(Object.hasOwn(migratedConfig.opponents.llm, 'api_key_file'), false);
    const target = new Store(dbPath(migratedConfig, migratedFile));
    try { assert.equal(target.get(h.id).bookmarked, true); assert.equal(target.get(h.id).note, '已有复盘笔记'); } finally { target.close(); }
    const publicView = publicRecord(record); assert.equal(publicView.hand.deck, undefined); assert.deepEqual(publicView.hand.hole[1], ['??','??']);
    assert.equal(h.view(1).deck, undefined); assert.deepEqual(h.view(1).hole, h.hole[1]); assert.equal(h.view(1).history[0].reason, undefined);
  } finally { store.close(); fs.rmSync(source, { recursive: true }); fs.rmSync(destination, { recursive: true }); }
});

test('config validates without overwriting valid config', () => {
  const folder = temp(), file = path.join(folder, 'config.json');
  try {
    const c = loadConfig(file), original = fs.readFileSync(file, 'utf8');
    for (const change of [{ big_blind: true }, { default_opponent: 'constructor' }]) assert.throws(() => saveConfig(file, { ...c, ...change }));
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    const bad = structuredClone(c); bad.opponents.llm.base_url = 'https://example.com?key=secret'; assert.throws(() => saveConfig(file, bad));
    c.opponents.llm.api_key = 'inline-key'; saveConfig(file, c);
    assert.equal(loadConfig(file).opponents.llm.api_key, 'inline-key');
    for (const key of [123, null, 'key\r\nheader']) {
      c.opponents.llm.api_key = key; assert.throws(() => saveConfig(file, c));
    }
    assert.equal(loadConfig(file).opponents.llm.api_key, 'inline-key');
  } finally { fs.rmSync(folder, { recursive: true }); }
});

test('model protocol, privacy, invalid output and HTTP errors', async () => {
  const seen = []; let status = 200;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString()); const view = JSON.parse(body.messages[1].content); seen.push(view);
    const decision = { action: seen.length === 1 ? 'check' : 'raise', amount: 999999, reason: '简短摘要' };
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(decision) } }] }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const profile = { ...DEFAULT_CONFIG.opponents.llm, base_url: `http://127.0.0.1:${server.address().port}`, api_key_env: '' };
    const h = new Hand(); h.act({ action: 'call' }); const result = await choose(h, profile);
    assert.equal(result.source, 'llm'); assert.deepEqual(seen[0].hole, h.hole[1]);
    for (const card of h.hole[0]) assert.ok(!JSON.stringify(seen[0]).includes(card));
    assert.equal((await choose(h, profile)).source, 'fallback');
    status = 401; const failure = await choose(h, profile); assert.equal(failure.error, '模型接口 HTTP 401');
  } finally { server.close(); await once(server, 'close'); }
});

test('default CLI works outside project directory and resumes without Python', async () => {
  const folder = temp();
  try {
    const first = await cli(['--home', folder, '--hands', '1'], 'q\n', os.tmpdir());
    assert.equal(first.code, 0, first.stderr); assert.match(first.stdout, /对局已保存/);
    const blocked = await cli(['--home', folder], '', os.tmpdir()); assert.equal(blocked.code, 1); assert.match(blocked.stderr, /--resume/);
    const second = await cli(['--home', folder, '--resume', '--hands', '1'], 'invalid\nr 3\nf\n', os.tmpdir());
    assert.equal(second.code, 0, second.stderr); assert.match(second.stdout, /输入无效/); assert.match(second.stdout, /净收益 -0.5 BB/);
    const file = path.join(folder, 'config.json'), store = new Store(dbPath(loadConfig(file), file));
    try { assert.equal(store.all()[0].hand.done, true); } finally { store.close(); }
    const exportFile = path.join(folder, 'hands.json'); const exported = await cli(['--home', folder, 'export', exportFile]);
    assert.equal(exported.code, 0, exported.stderr); assert.equal(JSON.parse(fs.readFileSync(exportFile))[0].hand.deck, undefined);
    assert.equal((await cli(['--home', folder, 'export', exportFile])).code, 1);
  } finally { fs.rmSync(folder, { recursive: true }); }
});

test('CLI discards unfinished hands only after two confirmations', async () => {
  const folder = temp(), file = path.join(folder, 'config.json');
  let store;
  try {
    const config = loadConfig(file); config.language = 'en'; saveConfig(file, config);
    assert.equal((await cli(['--home', folder, '--hands', '1'], 'f\n')).code, 0);
    assert.equal((await cli(['--home', folder], 'q\n')).code, 0);
    store = new Store(dbPath(config, file));
    const original = store.all(), pending = original.find(r => !r.hand.done), completed = original.find(r => r.hand.done);
    for (const input of ['', '\n', 'yes\n', 'd\n', 'd\nno\n', 'd\n\n']) {
      const cancelled = await cli(['--home', folder], input);
      assert.equal(cancelled.code, 1, cancelled.stderr);
      assert.deepEqual(store.all(), original);
    }
    const discarded = await cli(['--home', folder, '--hands', '1'], 'd\nyes\nq\n');
    assert.equal(discarded.code, 0, discarded.stderr);
    assert.match(discarded.stdout, /Type yes to confirm/);
    assert.match(discarded.stdout, /Unfinished game discarded/);
    assert.throws(() => store.get(pending.hand.id), /手牌不存在/);
    assert.deepEqual(store.get(completed.hand.id), completed);
    assert.throws(() => store.discard(completed.hand.id), /只能放弃/);
    assert.equal(store.all().length, 2);
    const resumed = await cli(['--home', folder, '--resume'], 'q\n');
    assert.equal(resumed.code, 0, resumed.stderr);
    assert.doesNotMatch(resumed.stdout, /Type yes to confirm/);
    config.language = 'zh'; saveConfig(file, config);
    const chinese = await cli(['--home', folder, '--hands', '1'], 'd\nyes\nq\n');
    assert.equal(chinese.code, 0, chinese.stderr);
    assert.match(chinese.stdout, /输入 yes 确认/);
    assert.match(chinese.stdout, /已放弃未完成对局/);
    assert.equal(store.all().length, 2);
  } finally { store?.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('CLI language supports English, Chinese defaults, validation and resume', async () => {
  const folder = temp(), file = path.join(folder, 'config.json');
  try {
    const config = loadConfig(file);
    delete config.language;
    fs.writeFileSync(file, JSON.stringify(config));
    assert.equal(loadConfig(file).language, 'zh');
    config.language = 'fr';
    assert.throws(() => saveConfig(file, config), /language/);
    config.language = 'en';
    config.opponents.practice.name = 'Practice';
    config.opponents.practice.strategy = 'Balanced heuristic';
    saveConfig(file, config);
    const first = await cli(['--home', folder, '--hands', '1'], '\ninvalid\nr 3\nq\n');
    assert.equal(first.code, 0, first.stderr);
    for (const text of ['Preflop', 'Board', 'Your cards', 'Available:', 'Enter an action', 'This action is not available', 'Raise total must be an integer', 'Game saved. Resume:']) assert.ok(first.stdout.includes(text), text);
    assert.doesNotMatch(first.stdout, /\p{Script=Han}/u);
    const blocked = await cli(['--home', folder]);
    assert.equal(blocked.code, 1);
    assert.match(blocked.stderr, /An unfinished game exists/);
    config.language = 'zh'; saveConfig(file, config);
    const chinese = await cli(['--home', folder, '--resume'], 'q\n');
    assert.equal(chinese.code, 0, chinese.stderr);
    assert.match(chinese.stdout, /对局已保存/);
    config.language = 'en'; saveConfig(file, config);
    const resumed = await cli(['--home', folder, '--resume', '--hands', '2'], 'f\nq\n');
    assert.equal(resumed.code, 0, resumed.stderr);
    assert.match(resumed.stdout, /Main pot/);
    assert.match(resumed.stdout, /Your net -0.5 BB · Saved/);
    assert.match(resumed.stdout, /Enter for next hand/);
    assert.doesNotMatch(resumed.stdout, /\p{Script=Han}/u);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('web serves replay, rejects foreign writes and saves notes/configuration', async () => {
  const folder = temp(), file = path.join(folder, 'config.json'), config = loadConfig(file), store = new Store(dbPath(config, file));
  config.opponents.llm.api_key = 'private-inline-key'; saveConfig(file, config);
  const h = new Hand(); h.act({ action: 'fold' }); store.save(makeRecord(h));
  const server = createServer(store, file); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`, get = async url => (await fetch(base + url)).json();
  try {
    const bootstrap = await get('/api/bootstrap'); assert.equal(bootstrap.hands.length, 1);
    assert.ok(!JSON.stringify(bootstrap).includes('private-inline-key'));
    assert.equal((await get('/api/hand?id=' + h.id)).hand.deck, undefined);
    assert.equal((await get('/api/range')).length, 169);
    assert.equal((await fetch(base + '/../config.json')).status, 404);
    const body = JSON.stringify({ id: h.id, note: '范围练习', bookmarked: true });
    assert.equal((await fetch(base + '/api/note', { method: 'POST', body })).status, 403);
    const headers = { 'Content-Type': 'application/json', 'X-Poker-Token': bootstrap.token };
    assert.equal((await fetch(base + '/api/note', { method: 'POST', headers: { ...headers, Origin: 'https://example.com' }, body })).status, 403);
    assert.equal((await fetch(base + '/api/note', { method: 'POST', headers, body })).status, 200);
    assert.equal((await get('/api/hand?id=' + h.id)).note, '范围练习');
    const next = structuredClone(bootstrap.config); next.opponents.practice.strategy = '新的说明';
    assert.equal((await fetch(base + '/api/config', { method: 'POST', headers, body: JSON.stringify(next) })).status, 200);
    assert.equal(loadConfig(file).opponents.practice.strategy, '新的说明');
    assert.equal(loadConfig(file).opponents.llm.api_key, 'private-inline-key');
    next.opponents.llm.api_key = 'replacement-key';
    const replaced = await (await fetch(base + '/api/config', { method: 'POST', headers, body: JSON.stringify(next) })).json();
    assert.ok(!JSON.stringify(replaced).includes('replacement-key'));
    assert.equal(loadConfig(file).opponents.llm.api_key, 'replacement-key');
    next.opponents.llm.api_key = '';
    assert.equal((await fetch(base + '/api/config', { method: 'POST', headers, body: JSON.stringify(next) })).status, 200);
    assert.equal(loadConfig(file).opponents.llm.api_key, '');
    const html = await (await fetch(base + '/')).text(); assert.ok(html.includes('riverhush web') || html.includes('riverhush'));
    assert.ok(!html.includes('python3'));
  } finally { server.closeAllConnections(); server.close(); await once(server, 'close'); store.close(); fs.rmSync(folder, { recursive: true }); }
});

test('public web requires authentication on pages and APIs and preserves origin checks', async () => {
  const folder = temp(), file = path.join(folder, 'config.json'), config = loadConfig(file), store = new Store(dbPath(config, file));
  const publicOrigin = 'http://49.235.23.27:8080', password = 'test-password-long-enough';
  // Node fetch replaces Host; use HTTP directly to exercise the public virtual host.
  const fetch = (url, options = {}) => new Promise((resolve, reject) => {
    const req = http.request(url, { method: options.method || 'GET', headers: options.headers }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => body += chunk);
      res.on('end', () => resolve({ status: res.statusCode, headers: { get: key => res.headers[key] }, json: async () => JSON.parse(body) }));
      res.on('error', reject);
    });
    req.on('error', reject); req.end(options.body);
  });
  assert.throws(() => createServer(store, file, { publicOrigin, password: '' }), /16/);
  assert.throws(() => createServer(store, file, { publicOrigin: publicOrigin + '/path', password }), /来源/);
  const server = createServer(store, file, { publicOrigin, password });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Host: '49.235.23.27:8080', Authorization: 'Basic ' + Buffer.from('riverhush:' + password).toString('base64') };
  try {
    for (const endpoint of ['/', '/app.js', '/api/bootstrap', '/api/identity', '/api/export']) {
      const response = await fetch(base + endpoint, { headers: { Host: headers.Host } });
      assert.equal(response.status, 401); assert.match(response.headers.get('www-authenticate'), /Basic/);
    }
    assert.equal((await fetch(base, { headers: { ...headers, Authorization: 'Basic wrong' } })).status, 401);
    assert.equal((await fetch(base, { headers: { ...headers, Host: 'evil.example' } })).status, 403);
    assert.equal((await fetch(base, { headers })).status, 200);
    const bootstrap = await (await fetch(base + '/api/bootstrap', { headers })).json();
    assert.ok(!JSON.stringify(bootstrap).includes(password));
    const post = { method: 'POST', headers: { ...headers, Origin: publicOrigin, 'X-Poker-Token': bootstrap.token }, body: JSON.stringify(bootstrap.config) };
    assert.equal((await fetch(base + '/api/config', post)).status, 200);
    assert.equal((await fetch(base + '/api/config', { ...post, headers: { ...post.headers, Origin: 'http://evil.example' } })).status, 403);
    assert.equal((await fetch(base + '/api/config', { ...post, headers: { ...post.headers, Authorization: '' } })).status, 401);
    assert.equal((await fetch(base + '/api/config', { ...post, headers: { ...post.headers, 'X-Poker-Token': '' } })).status, 403);
  } finally { server.closeAllConnections(); server.close(); await once(server, 'close'); store.close(); fs.rmSync(folder, { recursive: true }); }
});

test('single-writer lock is released and stale PIDs recover', () => {
  const folder = temp(), file = path.join(folder, 'lock');
  try {
    const release = acquireLock(file); assert.throws(() => acquireLock(file)); release();
    const again = acquireLock(file); again(); assert.ok(!fs.existsSync(file));
    fs.writeFileSync(file, JSON.stringify({ pid: 2147483647 })); const recovered = acquireLock(file); recovered();
  } finally { fs.rmSync(folder, { recursive: true }); }
});

for (const host of ['', '0.0.0.0']) test(`riverhush web launches and reuses the server (host=${host || 'default'})`, async () => {
  const folder = temp();
  const child = spawn(process.execPath, [path.join(ROOT, 'bin/riverhush.js'), 'web', '--home', folder, '--port', '0', '--no-open'], { cwd: os.tmpdir(), env: { ...process.env, RIVERHUSH_HOST: host } });
  let output = '', errors = '';
  child.stderr.on('data', c => errors += c);
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('web startup timed out: ' + errors)), 5000);
      child.stdout.on('data', c => { output += c; const match = output.match(/http:\/\/127\.0\.0\.1:\d+/); if (match) { clearTimeout(timer); resolve(match[0]); } });
      child.once('exit', code => { clearTimeout(timer); reject(Error('web exited early: ' + code + errors)); });
    });
    assert.equal((await fetch(url + '/')).status, 200);
    if (host) {
      const address = Object.values(os.networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address || '127.0.0.1';
      const forwarded = url.replace('127.0.0.1', address);
      const status = hostHeader => new Promise((resolve, reject) => {
        http.get(forwarded + '/', { headers: { Host: hostHeader }, signal: AbortSignal.timeout(3000) }, res => {
          res.resume(); resolve(res.statusCode);
        }).on('error', reject);
      });
      assert.equal(await status(new URL(url).host), 200);
      assert.equal(await status('untrusted.example'), 403);
    }
    const second = await cli(['web', '--home', folder, '--no-open'], '', os.tmpdir());
    assert.equal(second.code, 0, second.stderr); assert.match(second.stdout, /已运行/); assert.ok(second.stdout.includes(url));
  } finally { child.kill('SIGTERM'); await once(child, 'close'); fs.rmSync(folder, { recursive: true }); }
});

test('API credentials use environment then inline key, without entering model prompts', async () => {
  const seen=[];
  const envName='RIVERHUSH_TEST_KEY_'+process.pid;
  const server=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    seen.push({authorization:req.headers.authorization,body});
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'check',amount:null,reason:'过牌'})}}]}));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try {
    const profile={...DEFAULT_CONFIG.opponents.llm,base_url:`http://127.0.0.1:${server.address().port}`,api_key:' inline-test-key ',api_key_env:envName};
    const hand=new Hand();hand.act({action:'call'});
    process.env[envName]='environment-test-key';assert.equal((await choose(hand,profile)).source,'llm');
    delete process.env[envName];assert.equal((await choose(hand,profile)).source,'llm');
    profile.api_key='';assert.equal((await choose(hand,profile)).source,'fallback');
    assert.deepEqual(seen.map(x=>x.authorization),['Bearer environment-test-key','Bearer inline-test-key']);
    assert.ok(seen.every(x=>!x.body.includes('test-key')));
  } finally {delete process.env[envName];server.closeAllConnections();server.close();await once(server,'close');}
});

test('web plays, persists and resumes real hands with hidden cards, legal actions and shared CLI locking', async () => {
  const folder=temp(), file=path.join(folder,'config.json'), config=loadConfig(file);
  let releaseModel, modelStarted;
  const modelGate=new Promise(resolve=>releaseModel=resolve), started=new Promise(resolve=>modelStarted=resolve);
  let calls=0;
  const model=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const view=JSON.parse(JSON.parse(raw).messages[1].content);
    assert.equal(req.headers.authorization,'Bearer web-play-test-key');
    if(++calls===1){modelStarted();await modelGate;}
    const action=view.legal.actions.includes('check')?'check':'call';
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action,amount:null,reason:'只使用可见信息'})}}]}));
  });
  model.listen(0,'127.0.0.1');await once(model,'listening');
  config.opponents.llm={...config.opponents.llm,base_url:`http://127.0.0.1:${model.address().port}`,api_key_env:'',api_key:'web-play-test-key'};
  saveConfig(file,config);
  const store=new Store(dbPath(config,file));
  let server=createServer(store,file), base, headers;
  async function listen(){server.listen(0,'127.0.0.1');await once(server,'listening');base=`http://127.0.0.1:${server.address().port}`;headers={'Content-Type':'application/json','X-Poker-Token':(await (await fetch(base+'/api/bootstrap')).json()).token};}
  const get=async()=> (await fetch(base+'/api/play')).json();
  const post=async(cmd,body)=>{const res=await fetch(base+'/api/play/'+cmd,{method:'POST',headers,body:JSON.stringify(body)});return {status:res.status,...await res.json()};};
  const action=(state,name,amount=null)=>post('action',{id:state.record.hand.id,version:state.record.hand.actions.length,action:name,amount});
  await listen();
  try {
    assert.equal((await get()).record,null);
    assert.equal((await fetch(base+'/api/play/start',{method:'POST',body:'{}'})).status,403);
    let state=await post('start',{opponent:'llm',previous_id:null});assert.equal(state.status,200);
    const id=state.record.hand.id;
    assert.equal(state.record.demo,false);assert.equal(state.record.hand.deck,undefined);assert.deepEqual(state.record.hand.hole[1],['??','??']);
    assert.equal((await post('start',{opponent:'llm',previous_id:id})).status,400);
    assert.equal((await action(state,'raise',1)).status,400);assert.equal(store.get(id).hand.actions.length,0);
    const release=acquireLock(store.path+'.play.lock');
    try{assert.equal((await action(state,'call')).status,400);}finally{release();}
    const resumed=await cli(['--home',folder,'--resume'],'q\n');assert.equal(resumed.code,0);
    store.annotate(id,'保留复盘笔记',true);
    const pending=action(state,'call');await started;
    assert.equal((await get()).busy,true);assert.equal((await action(state,'call')).status,400);
    assert.deepEqual((await (await fetch(base+'/api/hand?id='+id)).json()).hand.hole[1],['??','??']);
    assert.equal((await fetch(base+'/api/review?id='+id)).status,400);
    releaseModel();state=await pending;assert.equal(state.status,200);assert.equal(state.record.note,'保留复盘笔记');
    assert.equal(state.record.hand.street,'flop');assert.ok(state.record.hand.actions.filter(a=>a.player===1).every(a=>a.source==='llm'&&a.reason==='对局结束后可见'));
    assert.ok(!JSON.stringify(state).includes('web-play-test-key'));
    assert.equal((await post('action',{id,version:0,action:'call'})).status,400);
    server.closeAllConnections();server.close();await once(server,'close');server=createServer(store,file);await listen();
    assert.equal((await get()).record.hand.id,id);
    state=await post('resume',{id,version:state.record.hand.actions.length});assert.equal(state.status,200);
    for(let n=0;!state.record.hand.done&&n<12;n++)state=await action(state,state.record.hand.snapshots.at(-1).legal.actions.includes('check')?'check':'call');
    assert.equal(state.record.hand.done,true);assert.equal(store.get(id).bookmarked,true);
    assert.equal(state.record.hand.result.net.reduce((a,b)=>a+b),0);
    assert.equal((await action(state,'check')).status,400);
    assert.equal((await post('start',{opponent:'llm',previous_id:null})).status,400);
    const next=await post('start',{opponent:'llm',previous_id:id});assert.equal(next.status,200);assert.equal(next.record.hand.button,1);
    assert.equal((await action(next,'raise',next.record.hand.snapshots.at(-1).legal.raise_max)).status,200);
  } finally {releaseModel();server.closeAllConnections();server.close();await once(server,'close');model.closeAllConnections();model.close();await once(model,'close');store.close();fs.rmSync(folder,{recursive:true});}
});

test('2–9 seats: order, side pots, short all-in reopening, privacy and chip conservation', () => {
  for (const players of [1, 10, 2.5, '6']) assert.throws(() => new Hand({ players }));
  for (const players of [3, 6, 9]) {
    const h = new Hand({ players });
    assert.deepEqual(h.bets, Array.from({ length: players }, (_, p) => p === 1 ? 1 : p === 2 ? 2 : 0));
    const order = [];
    while (h.street === 'preflop') { order.push(h.actor); h.act({ action: h.legal().call ? 'call' : 'check' }); }
    assert.deepEqual(order, Array.from({ length: players }, (_, p) => (p + 3) % players));
    assert.equal(h.actor, 1);
    const visible = publicRecord(makeRecord(h));
    assert.ok(visible.hand.hole.slice(1).every(cards => cards.join() === '??,??'));
    for (let p = 0; p < players; p++) assert.deepEqual(h.view(p).hole, h.hole[p]);
  }
  let h = new Hand({ stack: [200, 15, 200], button: 0 });
  h.act({ action: 'raise', amount: 10 }); h.act({ action: 'raise', amount: 15 }); h.act({ action: 'call' });
  assert.equal(h.actor, 0); assert.ok(!h.legal().actions.includes('raise'));
  h.act({ action: 'call' }); assert.equal(h.street, 'flop');
  h = new Hand({ stack: [200, 15, 18], button: 0 });
  h.act({ action: 'raise', amount: 10 }); h.act({ action: 'raise', amount: 15 }); h.act({ action: 'raise', amount: 18 });
  // Cumulative short raises reopen, provided another opponent still has chips.
  h = new Hand({ stack: [200, 200, 15, 18], button: 1 });
  h.act({ action: 'raise', amount: 10 }); h.act({ action: 'call' });
  h.act({ action: 'raise', amount: 15 }); h.act({ action: 'raise', amount: 18 });
  assert.equal(h.actor, 0); assert.ok(h.legal().actions.includes('raise')); assert.equal(h.legal().raise_min, 26);
  h = new Hand({ stack: [20, 50, 100], button: 2 });
  h.hole = [['As','Ad'], ['Ks','Kd'], ['Qs','Qd']];
  h.act({ action: 'raise', amount: 100 }); h.act({ action: 'call' });
  // Install a deterministic runout without changing contributions or turn order.
  h.deck = ['3h','9h','2h','8h','7h','4c','5d','6s'];
  h.act({ action: 'call' });
  assert.equal(h.done, true); assert.deepEqual(h.result.refunds, [0,0,50]);
  assert.deepEqual(h.result.pots.map(p => [p.amount,p.winners]), [[60,[0]],[60,[1]]]);
  assert.deepEqual(h.result.net, [40,10,-50]);
  // A checked player cannot reopen after a sub-minimum all-in bet.
  h = new Hand({ stack: [200, 200, 3] });
  h.act({ action: 'call' }); h.act({ action: 'call' }); h.act({ action: 'check' });
  h.act({ action: 'check' }); h.act({ action: 'raise', amount: 1 });
  assert.equal(h.legal().raise_min, 3); h.act({ action: 'call' });
  assert.equal(h.actor, 1); assert.ok(!h.legal().actions.includes('raise'));
  // Folded chips remain in the pot; the first eligible seat left of BTN gets the odd chip.
  h = new Hand({ players: 3 }); h.act({ action: 'call' }); h.act({ action: 'fold' }); h.act({ action: 'check' });
  h.street='river'; h.board='As Ks Qs Js Ts'.split(' ');
  h.act({ action: 'check' }); h.act({ action: 'check' });
  assert.deepEqual(h.result.net, [0,-1,1]);
  // Different folded contributions do not create duplicate pots with the same eligibility.
  h = new Hand({ players: 5 }); h.street='river';h.board='As Ks Qs Js Ts'.split(' ');
  h.total=[4,4,3,2,1];h.stacks=h.total.map(n=>200-n);h.folded=[false,false,true,true,true];
  h.finish([0,1],'showdown');assert.equal(h.result.pots.length,1);assert.deepEqual(h.result.net,[3,3,-3,-2,-1]);
  const legacy = new Hand().dump(); delete legacy.folded; delete legacy.acted;
  const restored = Hand.restore(legacy); restored.act({ action:'call' }); restored.act({ action:'check' });
  assert.equal(restored.street,'flop');
  const oldConfig = structuredClone(DEFAULT_CONFIG); delete oldConfig.players;
  const folder=temp(); const oldFile=path.join(folder,'config.json');fs.writeFileSync(oldFile,JSON.stringify(oldConfig));
  try { assert.equal(loadConfig(oldFile).players,2); } finally { fs.rmSync(folder,{recursive:true,force:true}); }
  const random = rng(82);
  for (let i = 0; i < 800; i++) {
    const players = 2 + i % 8;
    const h = new Hand({ stack: Array.from({ length: players }, () => 2 + Math.floor(random() * 200)), button: i % players, random });
    let n = 0;
    while (!h.done) {
      assert.equal(h.folded[h.actor], false);
      assert.equal(h.stacks.reduce((a,b)=>a+b,0)+h.pot, h.starting.reduce((a,b)=>a+b,0));
      const l = h.legal(), action = l.actions[Math.floor(random()*l.actions.length)];
      h.act({ action, amount: action === 'raise' ? l.raise_min + Math.floor(random()*(l.raise_max-l.raise_min+1)) : null });
      assert.ok(++n < 250);
    }
    assert.equal(h.result.net.reduce((a,b)=>a+b,0), 0); assert.ok(h.stacks.every(n => n >= 0));
    assert.equal(new Set([...h.hole.flat(),...h.board]).size, 2*players+h.board.length);
  }
  assert.ok(Math.abs(equity(['2s','3s'], ['As','Ks','Qs','Js','Ts'], 10, rng(), 8) - 1/9) < 1e-12);
});

test('multiplayer web and CLI persist table size, continue after hero folds and isolate model seats', async () => {
  const home = temp(), file = path.join(home, 'config.json'), config = loadConfig(file), seen = [];
  const model = http.createServer(async (req, res) => {
    const chunks=[]; for await (const c of req) chunks.push(c);
    const body=JSON.parse(Buffer.concat(chunks)), view=JSON.parse(body.messages[1].content); seen.push({...view,system:body.messages[0].content,model:body.model,authorization:req.headers.authorization,url:req.url});
    assert.match(body.messages[0].content, /6-player/); assert.equal(view.hole.length,2); assert.equal('deck' in view,false);
    res.end(JSON.stringify({ choices:[{message:{content:JSON.stringify({action:view.legal.call?'call':'check',reason:'test seat '+view.player})}}] }));
  });
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
  config.players=6; config.player_types=['human','glm','claude','multi','glm','random'];
  const endpoint=`http://127.0.0.1:${model.address().port}`;
  const common={provider:'openai-compatible',api_key_env:'',parameters:{},timeout_seconds:5};
  config.opponents={multi:{...common,name:'多人测试',strategy:'平衡',model:'multi-model',base_url:endpoint+'/multi',api_key:'multi-test-key'},
    glm:{...common,name:'GLM 对手',strategy:strategyPresets.tag[1],model:'glm-model',base_url:endpoint+'/glm',api_key:'glm-test-key'},
    claude:{...common,name:'Claude 对手',strategy:strategyPresets.lag[1],model:'claude-model',base_url:endpoint+'/claude',api_key:'claude-test-key'}};
  config.default_opponent='multi';
  saveConfig(file,config);const store=new Store(dbPath(config,file)), server=createServer(store,file);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`, bootstrap=await (await fetch(base+'/api/bootstrap')).json();
  const post=async(cmd,body)=>fetch(base+'/api/play/'+cmd,{method:'POST',headers:{'Content-Type':'application/json','X-Poker-Token':bootstrap.token},body:JSON.stringify(body)});
  try {
    for(const players of [1,10,2.5,'6',null]) assert.equal((await post('start',{previous_id:null,opponent:'multi',players})).status,400);
    for(const player_types of [null,[],['gto'],['human','constructor'],['human','human']]) assert.equal((await post('start',{previous_id:null,opponent:'multi',player_types})).status,400);
    let response=await post('start',{previous_id:null,opponent:'multi'});assert.equal(response.status,200);
    let state=await response.json();assert.equal(state.record.hand.stacks.length,6);assert.equal(state.record.hand.snapshots.at(-1).actor,0);
    assert.deepEqual(seen.map(v=>v.player),[3,4,5]);assert.ok(state.record.hand.actions.every(a=>a.reason==='对局结束后可见'));
    assert.ok(state.record.hand.hole.slice(1).every(h=>h.join()==='??,??'));
    const initialSeats=structuredClone(state.record.seats);config.player_types='random';saveConfig(file,config);
    response=await post('action',{id:state.record.hand.id,version:state.record.hand.actions.length,action:'fold'});
    state=await response.json(); assert.equal(state.record.hand.done,true);assert.ok(state.record.hand.actions.length>10);
    assert.deepEqual([...new Set(seen.map(v=>v.player))].sort(),[1,2,3,4,5]);
    assert.deepEqual(state.record.seats,initialSeats);
    seen.forEach(v=>{const seat=initialSeats[v.player];assert.ok(v.system.endsWith(seat.strategy));assert.equal(v.model,seat.model);
      assert.equal(v.authorization,'Bearer '+seat.opponent+'-test-key');assert.equal(v.url,'/'+seat.opponent+'/chat/completions');});
    assert.ok(!JSON.stringify(state.record).includes('-test-key'));
    const recorded=store.get(state.record.hand.id).hand;
    seen.forEach(v=>assert.deepEqual(v.hole,recorded.hole[v.player]));
    const before=review(recorded,0), changed=structuredClone(recorded); changed.folded.fill(true);
    assert.deepEqual(review(changed,0),before);
    config.opponents.practice=DEFAULT_CONFIG.opponents.practice;config.player_types=['human',...Array(8).fill('practice')];saveConfig(file,config);
    const run=await cli(['--home',home,'--new-session','--players','9','--opponent','practice','--hands','1'],'q\n',os.tmpdir());assert.equal(run.code,0);assert.match(run.stdout,/9 人无限注/);
    const pending=store.all().find(r=>!r.hand.done);assert.equal(pending.hand.stacks.length,9);
    const resumed=await cli(['--home',home,'--resume','--hands','1'],'q\n',os.tmpdir());assert.equal(resumed.code,0);assert.match(resumed.stdout,/9 人无限注/);assert.deepEqual(store.get(pending.hand.id).seats,pending.seats);
  } finally { await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>model.close(resolve));store.close();fs.rmSync(home,{recursive:true,force:true}); }
});

test('seat types resolve once, validate config, preserve custom strategies and affect offline play', async () => {
  const profile={...DEFAULT_CONFIG.opponents.practice,strategy:'自定义打法',api_key:'never-record-me'};
  const opponents={practice:profile,glm:{...DEFAULT_CONFIG.opponents.llm,name:'GLM',model:'glm-model',strategy:strategyPresets.tag[1],api_key:'glm-key'},
    claude:{...DEFAULT_CONFIG.opponents.llm,name:'Claude',model:'claude-model',strategy:strategyPresets.lag[1],api_key:'claude-key'}};
  const types=['human','practice','glm','claude','random','profile'];
  const seats=seatStrategies(opponents,'practice',types,6,()=>0.999);
  assert.deepEqual(seats.map(s=>s.opponent),[undefined,'practice','glm','claude','claude','practice']);
  assert.equal(seats[4].requested_type,'random');assert.equal(seatStrategies(opponents,'practice',['human'],9,()=>0)[8].strategy,'自定义打法');
  assert.ok(seatStrategies(opponents,'practice','random',6,()=>0).slice(1).every(s=>s.opponent==='practice'));
  for(const bad of ['gto',[],['human','wat'],['human',null],['human','human'],Array(10).fill('human')]) assert.throws(()=>validatePlayerTypes(bad,opponents));
  const h=new Hand({players:6}), record=recordFor(h,profile,'practice','test',false,types,()=>0,opponents);
  assert.ok(!JSON.stringify(record).includes('never-record-me'));assert.ok(!JSON.stringify(record).includes('api_key'));
  const restored=structuredClone(record);assert.equal(seatProfile(restored,opponents,2).strategy,strategyPresets.tag[1]);
  opponents.glm.model='new-model';opponents.glm.strategy='新的策略';opponents.glm.api_key='rotated-key';
  const resumed=seatProfile(restored,opponents,2);assert.equal(resumed.model,'glm-model');assert.equal(resumed.strategy,strategyPresets.tag[1]);assert.equal(resumed.api_key,'rotated-key');
  delete restored.seats;assert.equal(seatProfile(restored,opponents,2).strategy,profile.strategy);
  // Old per-strategy records still use their original model and resolved strategy.
  restored.seats=[{type:'human'}, {type:'tag',label:'紧凶 TAG',strategy:strategyPresets.tag[1]}];
  assert.equal(seatProfile(restored,opponents,1).strategy,strategyPresets.tag[1]);
  delete opponents.glm;assert.throws(()=>seatProfile(record,opponents,2),/已被移除/);
  const view=new Hand().view(0);view.street='river';view.board=['2s','5d','8h','Jc','Ks'];view.hole=['3d','4h'];view.history=[{player:1,action:'raise'}];
  const nit=baseline(view,{type:'nit',random:rng(92),samples:80}), maniac=baseline(view,{type:'maniac',random:rng(92),samples:80});
  assert.equal(nit.action,'fold');assert.notEqual(maniac.action,'fold');
  for(const type of Object.keys(strategyPresets)) {
    const hand=new Hand({players:6});let n=0;
    while(!hand.done){hand.act(baseline(hand.view(hand.actor),{type,random:rng(++n),samples:5}));assert.ok(n<150);}
    assert.equal(hand.result.net.reduce((a,b)=>a+b,0),0);
  }
});

test('CLI suppresses only the SQLite experimental notice and restores warning handling', async () => {
  const script = `const before=process.emitWarning; process.argv=['node','riverhush','--help']; await import(${JSON.stringify(new URL('../bin/riverhush.js', import.meta.url).href)}); if(process.emitWarning!==before)throw Error('warning handler not restored'); process.emitWarning('Other experimental warning must remain visible','ExperimentalWarning');`;
  const child=spawn(process.execPath,['--input-type=module','--eval',script],{cwd:os.tmpdir(),signal:AbortSignal.timeout(10000)});
  let stderr='';child.stderr.on('data',c=>stderr+=c);child.stdout.resume();
  const [code]=await once(child,'close');assert.equal(code,0);
  assert.doesNotMatch(stderr,/SQLite is an experimental feature/);
  assert.match(stderr,/Other experimental warning must remain visible/);
});

test('custom blinds and starting funds persist with paused hands across database restart', async () => {
  const folder=temp(), file=path.join(folder,'config.json'), config=loadConfig(file);
  assert.deepEqual([config.small_blind,config.big_blind,config.stack_bb*config.big_blind],[10,20,2500]);
  let store=new Store(dbPath(config,file)), server, base, headers;
  async function open(){
    server=createServer(store,file);server.listen(0,'127.0.0.1');await once(server,'listening');
    base=`http://127.0.0.1:${server.address().port}`;
    headers={'Content-Type':'application/json','X-Poker-Token':(await (await fetch(base+'/api/bootstrap')).json()).token};
  }
  async function close(){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));store.close();}
  const post=async(cmd,body)=>{const res=await fetch(base+'/api/play/'+cmd,{method:'POST',headers,body:JSON.stringify(body)});return {status:res.status,...await res.json()};};
  await open();
  try {
    const setup={opponent:'practice',previous_id:null,small_blind:15,big_blind:30,starting_stack:2501};
    for(const bad of [{small_blind:0},{small_blind:30},{big_blind:1},{starting_stack:29},{starting_stack:2.5},{starting_stack:'2500'},{small_blind:null},{starting_stack:20000001}]){
      assert.equal((await post('start',{...setup,...bad})).status,400);
      assert.equal(store.all().length,0);
    }
    let state=await post('start',setup);assert.equal(state.status,200);
    assert.deepEqual([state.record.hand.sb,state.record.hand.bb,...state.record.hand.starting],[15,30,2501,2501]);
    const id=state.record.hand.id, version=state.record.hand.actions.length, before=store.get(id).hand;
    store.annotate(id,'暂存测试',true);
    assert.equal((await post('save',{id,version:version+1})).status,400);
    state=await post('save',{id,version});assert.equal(state.record.paused,true);
    assert.deepEqual(store.get(id).hand,before);
    assert.equal((await post('action',{id,version,action:'fold'})).status,400);
    await close();store=new Store(dbPath(config,file));await open();
    state=await (await fetch(base+'/api/play')).json();assert.equal(state.record.paused,true);
    assert.deepEqual(store.get(id).hand,before);assert.equal(state.record.hand.deck,undefined);
    state=await post('resume',{id,version});assert.equal(state.status,200);assert.equal(state.record.paused,false);
    assert.deepEqual(store.get(id).hand,before);assert.equal(state.record.note,'暂存测试');assert.equal(state.record.bookmarked,true);
    state=await post('action',{id,version,action:'fold'});assert.equal(state.record.hand.done,true);
    const completed=store.get(id);
    await close();store=new Store(dbPath(config,file));await open();
    state=await post('start',{...setup,previous_id:id});assert.equal(state.status,200);
    assert.deepEqual(state.record.hand.starting,completed.hand.stacks);
    assert.equal(state.record.session,completed.session);
    assert.deepEqual(state.record.seats,completed.seats);
    assert.equal(state.record.hand.button,1);

  } finally {await close();fs.rmSync(folder,{recursive:true});}
});


test('CLI shows every seat position for 2–9 players and rotated buttons in both languages', async () => {
  const positions = [
    ['BTN / SB', 'BB'], ['BTN', 'SB', 'BB'], ['BTN', 'SB', 'BB', 'CO'],
    ['BTN', 'SB', 'BB', 'HJ', 'CO'], ['BTN', 'SB', 'BB', 'LJ', 'HJ', 'CO'],
    ['BTN', 'SB', 'BB', 'UTG', 'LJ', 'HJ', 'CO'],
    ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'LJ', 'HJ', 'CO'],
    ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO'],
  ];
  const home = temp(), file = path.join(home, 'config.json'), config = loadConfig(file);
  const store = new Store(dbPath(config, file));
  try {
    for (const labels of positions) for (const language of ['zh', 'en']) {
      config.language = language; saveConfig(file, config);
      const button = language === 'zh' ? 0 : labels.length - 1;
      const hand = new Hand({ players: labels.length, button });
      store.save(makeRecord(hand));
      const run = await cli(['--home', home, '--resume'], 'q\n');
      assert.equal(run.code, 0, run.stderr);
      const rows = run.stdout.split('\n').filter(line => /^(你|You|AI \d+) · .* \| (筹码|Stack) /.test(line));
      assert.ok(rows.length >= labels.length);
      rows.slice(0, labels.length).forEach((row, p) => {
        assert.ok(row.includes(' · ' + labels[(p - button + labels.length) % labels.length] + ' | '), row);
      });
      store.discard(hand.id);
    }
  } finally { store.close(); fs.rmSync(home, { recursive: true, force: true }); }
});


test('continuous table keeps settled chips, handles short blinds and stops at bust', async () => {
  const h=new Hand({stack:2500,smallBlind:10,bigBlind:20});h.act({action:'fold'});
  const original=makeRecord(h), next=nextRecord(original);
  assert.deepEqual(next.hand.starting,[2490,2510]);assert.equal(next.session,original.session);
  assert.deepEqual(original.hand,h.dump());assert.throws(()=>nextRecord(next),/完成/);
  for(const stack of [[100,5],[5,100],[1,1]]) {
    const short=new Hand({stack,smallBlind:10,bigBlind:20});
    assert.equal(short.done,true);assert.ok(short.stacks.every(n=>n>=0));
    assert.equal(short.stacks.reduce((a,b)=>a+b,0),stack[0]+stack[1]);
  }
  const bust=structuredClone(original);bust.hand.stacks=[0,5000];
  assert.throws(()=>nextRecord(bust),/输光/);
  const folder=temp(), file=path.join(folder,'config.json'), config=loadConfig(file), store=new Store(dbPath(config,file));
  try {
    store.save(original);
    const run=await cli(['--home',folder,'--hands','1'],'q\n');assert.equal(run.code,0,run.stderr);
    const pending=store.all().find(r=>!r.hand.done);
    assert.deepEqual(pending.hand.starting,h.stacks);assert.equal(pending.session,original.session);
    store.discard(pending.hand.id);
    const fresh=await cli(['--home',folder,'--new-session','--hands','1'],'q\n');assert.equal(fresh.code,0,fresh.stderr);
    assert.deepEqual(store.all().find(r=>!r.hand.done).hand.starting,[2500,2500]);
  } finally {store.close();fs.rmSync(folder,{recursive:true,force:true});}
});
