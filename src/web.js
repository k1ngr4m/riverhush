import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { openingMix, review, choose, listModels } from './agents.js';
import { RANKS, Hand, publicRecord, recordFor, nextRecord } from './engine.js';
import { ROOT, Store, dbPath, loadConfig, saveConfig, profileFor, acquireLock } from './storage.js';

import { Accounts, SESSION_SECONDS } from './accounts.js';
import { Rooms } from './rooms.js';

import { restoreJevKey, HIDDEN_KEY, loadAccountConfig, saveAccountConfig, resolveModels } from './model-config.js';

import { strategyPresets, seatProfile } from './strategies.js';

export function publicConfig(config) {
  const result = structuredClone(config);
  for (const p of Object.values(result.providers || result.opponents)) if (p.api_key) p.api_key = HIDDEN_KEY;
  if (result.jev?.api_key) result.jev.api_key = HIDDEN_KEY;
  return result;
}

export function summaries(store) {
  return store.all().map(r => {
    const h = r.hand, pre = h.actions.filter(a => a.player === 0 && a.street === 'preflop');
    return { id: h.id, created: h.created, hole: h.hole[0], board: h.board, button: h.button, players: h.stacks.length, bb: h.bb, done: h.done, result: h.result,
      opponent: r.opponent, opponent_name: r.opponent_name, model: r.model, demo: r.demo, bookmarked: r.bookmarked,
      vpip: pre.some(a => a.amount > 0), pfr: pre.some(a => a.action === 'raise'), fallbacks: h.actions.filter(a => a.source === 'fallback').length };
  });
}
export function createGameServer(store, configFile, { publicOrigin = '', accountMode = false } = {}) {
  const readConfig = () => accountMode ? loadAccountConfig(configFile) : loadConfig(configFile);
  const token = randomBytes(32).toString('hex');
  let playing = false;
  const latest = () => {
    const records = store.all().filter(r => !r.demo);
    return records.find(r => !r.hand.done) || records[0] || null;
  };
  const playState = () => { const record = latest(); return { record: record ? publicRecord(record) : null, busy: playing }; };
  async function play(command, body) {
    // CLI holds this same lock; web actions hold it through the model response.
    const release = acquireLock(store.path + '.play.lock');
    playing = true;
    try {
      const config = resolveModels(readConfig());
      let record = latest(), hand, profile;
      if (command === 'start') {
        if (record && !record.hand.done) throw Error('已有未完成对局，请继续当前手牌');
        if (body.previous_id !== (record?.hand.id || null)) throw Error('牌局已更新，请刷新后再开始');
        if (body.new_session !== undefined && typeof body.new_session !== 'boolean') throw Error('new_session 须为布尔值');
        if (record && !body.new_session) {
          record = nextRecord(record);
          hand = Hand.restore(record.hand);
        } else {
          profile = profileFor(config, body.opponent, configFile);
          const players = body.players === undefined ? config.players : body.players;
          if (!Number.isInteger(players) || players < 2 || players > 9) throw Error('人数须为 2–9 的整数');
          const smallBlind = body.small_blind === undefined ? config.small_blind : body.small_blind;
          const bigBlind = body.big_blind === undefined ? config.big_blind : body.big_blind;
          const stack = body.starting_stack === undefined ? config.stack_bb * config.big_blind : body.starting_stack;
          for (const [value, max] of [[smallBlind, 10000], [bigBlind, 20000], [stack, 20000000]]) {
            if (!Number.isSafeInteger(value) || value < 1 || value > max) throw Error(`筹码须为 1–${max} 的整数`);
          }
          hand = new Hand({ players, stack, smallBlind, bigBlind, button: record ? (record.hand.button + 1) % players : 0 });
          record = recordFor(hand, profile, body.opponent, randomUUID(), false, body.player_types === undefined ? config.player_types : body.player_types, undefined, config.opponents);
        }
      } else {
        if (!record || record.hand.done || body.id !== record.hand.id || body.version !== record.hand.actions.length) throw Error('牌局已更新，请刷新后再操作');
        if (command === 'save') {
          record.paused = true; store.save(record);
          return { record: publicRecord(store.get(record.hand.id)), busy: false };
        }
        if (command === 'action' && record.paused) throw Error('对局已暂存，请先继续当前对局');
        record.paused = false;
        hand = Hand.restore(record.hand);
        hand.stacks.forEach((_, p) => { if (p && !hand.folded[p]) seatProfile(record, config.opponents, p); });
        if (command === 'action') {
          if (hand.actor !== 0) throw Error('请等待对手行动');
          hand.act({ action: body.action, amount: body.amount ?? null });
        }
      }
      record.hand = hand.dump(); store.save(record);
      while (!hand.done && hand.actor !== 0) {
        const profile = seatProfile(record, config.opponents, hand.actor);
        hand.act(await choose(hand, accountMode ? { ...profile, api_key_env: '', accountMode: true } : profile));
        record.hand = hand.dump(); store.save(record);
      }
      return { record: publicRecord(store.get(hand.id)), busy: false };
    } finally { playing = false; release(); }
  }
  const server = http.createServer(async (req, res) => {
    const send = (status, body, mime = 'application/json; charset=utf-8', attachment = false) => {
      const data = mime.startsWith('application/json') ? JSON.stringify(body) : body;
      res.writeHead(status, { 'Content-Type': mime, 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        ...(attachment ? { 'Content-Disposition': 'attachment; filename="riverhush-hands.json"' } : {}) });
      res.end(data);
    };
    if (![ `localhost:${(server.address()?.port || req.socket.localPort)}`, `127.0.0.1:${(server.address()?.port || req.socket.localPort)}`, ...(publicOrigin ? [new URL(publicOrigin).host] : []) ].includes(req.headers.host)) { send(403, { error: '访问地址未授权' }); return; }
    try {
      const url = new URL(req.url, 'http://' + req.headers.host), query = url.searchParams;
      if (req.method === 'GET') {
        const staticFiles = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
        if (Object.hasOwn(staticFiles, url.pathname)) {
          const [name, mime] = staticFiles[url.pathname]; send(200, fs.readFileSync(path.join(ROOT, 'web', name)), mime + '; charset=utf-8');
        } else if (url.pathname === '/api/identity') send(200, { app: 'riverhush', configFile });
        else if (url.pathname === '/api/bootstrap') send(200, { token, user: req.account ? { username: req.account.username } : null, strategies: strategyPresets, config: publicConfig(readConfig()), hands: summaries(store) });
        else if (/^\/api\/providers\/[a-zA-Z0-9_-]+\/models$/.test(url.pathname) && accountMode) {
          const id = url.pathname.split('/')[3], config = readConfig();
          if (!Object.hasOwn(config.providers, id)) { send(404, { error: '供应商不存在' }); return; }
          const provider = config.providers[id];
          send(200, { models: await listModels(provider) });
        }
        else if (url.pathname === '/api/hands') send(200, summaries(store));
        else if (url.pathname === '/api/play') send(200, playState());
        else if (url.pathname === '/api/hand') send(200, publicRecord(store.get(query.get('id'))));
        else if (url.pathname === '/api/review') send(200, review(store.get(query.get('id')).hand, Number(query.get('step') || '0')));
        else if (url.pathname === '/api/export') send(200, store.all().map(publicRecord), undefined, true);
        else if (url.pathname === '/api/range') {
          const ranks = [...RANKS].reverse();
          send(200, ranks.flatMap((a, i) => ranks.map((b, j) => ({ label: i === j ? a + b : i < j ? a + b + 's' : b + a + 'o',
            ...openingMix([a + 's', b + (i >= j ? 'h' : 's')]) }))));
        } else send(404, { error: '页面不存在' });
      } else if (req.method === 'POST') {
        const expectedOrigin = publicOrigin && req.headers.host === new URL(publicOrigin).host ? publicOrigin : `http://${req.headers.host}`;
        if (req.headers['x-poker-token'] !== token || (req.headers.origin && req.headers.origin !== expectedOrigin)) { send(403, { error: '请求校验失败，请刷新页面' }); return; }
        const chunks = []; let length = 0;
        for await (const chunk of req) {
          length += chunk.length; if (length > 100000) { send(413, { error: '请求过大' }); return; } chunks.push(chunk);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw Error('请求不是有效 JSON'); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('请求格式无效');
        if (['/api/play/start', '/api/play/action', '/api/play/resume', '/api/play/save'].includes(url.pathname)) {
          send(200, await play(url.pathname.split('/').at(-1), body)); return;
        } else if (url.pathname === '/api/note') store.annotate(body.id, body.note, body.bookmarked);
        else if (url.pathname === '/api/config') {
          if (accountMode) {
            const config = saveAccountConfig(configFile, body);
            send(200, { ok: true, config: publicConfig(config) }); return;
          }
          const previous = loadConfig(configFile);
          if (body.database !== previous.database) throw Error('修改数据库路径请编辑配置文件并重启服务');
          for (const [id, p] of Object.entries(body.opponents || {})) {
            if (p?.api_key === HIDDEN_KEY) {
              if (!Object.hasOwn(previous.opponents, id) || !previous.opponents[id].api_key) throw Error('此对手没有可保留的密钥，请填写 api_key 或移除此字段');
              p.api_key = previous.opponents[id].api_key;
            }
          }
          restoreJevKey(body, previous);
          saveConfig(configFile, body);
          send(200, { ok: true, config: publicConfig(body) }); return;
        } else { send(404, { error: '接口不存在' }); return; }
        send(200, { ok: true });
      } else send(405, { error: '不支持此请求方法' });
    } catch (e) {
      if (!res.headersSent) send(e.code ? 500 : 400, { error: e.code ? '本地文件或数据库操作失败，请检查权限' : e.message });
    }
  });
  return server;
}

export function createServer(store, configFile, { publicOrigin = process.env.RIVERHUSH_PUBLIC_ORIGIN || '' } = {}) {
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== publicOrigin) throw Error('RIVERHUSH_PUBLIC_ORIGIN 须为完整来源地址，末尾无斜杠');
  }
  const home = path.dirname(configFile), accounts = new Accounts(home), workspaces = new Map(), rooms = new Rooms(home);
  const secure = publicOrigin.startsWith('https:') ? '; Secure' : '';
  const cookie = (value, age) => `riverhush_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`;
  const server = http.createServer(async (req, res) => {
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
      res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
    };
    try {
      const localHosts = [`localhost:${server.address().port}`, `127.0.0.1:${server.address().port}`];
      if (![...localHosts, ...(publicOrigin ? [new URL(publicOrigin).host] : [])].includes(req.headers.host)) { send(403, { error: '访问地址未授权' }); return; }
      const url = new URL(req.url, 'http://' + req.headers.host), route = url.pathname;
      const expectedOrigin = publicOrigin && req.headers.host === new URL(publicOrigin).host ? publicOrigin : `http://${req.headers.host}`;
      const session = accounts.session(req.headers.cookie);
      if (route.startsWith('/api/auth/') && req.method === 'POST') {
        if (req.headers['x-riverhush-auth'] !== '1' || (req.headers.origin && req.headers.origin !== expectedOrigin)) { send(403, { error: '请求来源无效，请刷新页面' }); return; }
        if (route === '/api/auth/logout') {
          accounts.logout(session); res.setHeader('Set-Cookie', cookie('', 0)); send(200, { ok: true }); return;
        }
        if (!['/api/auth/register', '/api/auth/login'].includes(route)) { send(404, { error: '接口不存在' }); return; }
        const chunks = []; let length = 0;
        for await (const chunk of req) {
          length += chunk.length;
          if (length > 4096) { send(413, { error: '请求过大' }); return; }
          chunks.push(chunk);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw Error('请求不是有效 JSON'); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('请求格式无效');
        const result = await accounts.authenticate(body, route.endsWith('/register'), req.socket.remoteAddress);
        accounts.logout(session);
        res.setHeader('Set-Cookie', cookie(result.token, SESSION_SECONDS)); send(200, { user: result.user }); return;
      }
      if (req.method === 'GET' && route === '/api/identity') { send(200, { app: 'riverhush', configFile }); return; }
      if (req.method === 'GET' && ['/auth', '/auth.js', '/style.css', '/'].includes(route) && (!session || route !== '/')) {
        const files = { '/': ['auth.html', 'text/html'], '/auth': ['auth.html', 'text/html'], '/auth.js': ['auth.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
        const [file, type] = files[route]; send(200, fs.readFileSync(path.join(ROOT, 'web', file)), type + '; charset=utf-8'); return;
      }
      if (req.method === 'GET' && route === '/rooms') {
        send(200, fs.readFileSync(path.join(ROOT, 'web', session ? 'rooms.html' : 'auth.html')), 'text/html; charset=utf-8'); return;
      }
      if (!session) { send(401, { error: '请先登录' }); return; }
      if (req.method === 'GET' && ['/rooms.js', '/rooms.css'].includes(route)) {
        send(200, fs.readFileSync(path.join(ROOT, 'web', route.slice(1))), route.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8'); return;
      }
      if (route === '/api/rooms' || route.startsWith('/api/rooms/')) {
        if (req.method === 'GET') {
          rooms.tick();
          if (route === '/api/rooms') send(200, { rooms: rooms.list(session), archives: rooms.archives(session), username: session.username });
          else if (route === '/api/rooms/state') send(200, rooms.view(rooms.get(url.searchParams.get('code')), session));
          else if (route === '/api/rooms/history') send(200, rooms.history(url.searchParams.get('code'), session));
          else send(404, { error: '接口不存在' });
        } else if (req.method === 'POST') {
          if (req.headers['x-riverhush-auth'] !== '1' || (req.headers.origin && req.headers.origin !== expectedOrigin)) { send(403, { error: '请求来源无效' }); return; }
          const chunks = []; let length = 0;
          for await (const chunk of req) {
            length += chunk.length;
            if (length > 4096) { send(413, { error: '请求过大' }); return; }
            chunks.push(chunk);
          }
          let body;
          try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw Error('请求不是有效 JSON'); }
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('请求格式无效');
          send(200, rooms.command(session, route.slice('/api/rooms/'.length), body));
        } else send(405, { error: '不支持此请求方法' });
        return;
      }
      if (!workspaces.has(session.id)) {
        const file = path.join(home, 'users', session.id, 'config.json');
        const config = loadAccountConfig(file);
        const userStore = new Store(dbPath(config, file));
        workspaces.set(session.id, { store: userStore, server: createGameServer(userStore, file, { publicOrigin, accountMode: true }) });
      }
      req.account = session;
      workspaces.get(session.id).server.emit('request', req, res);
    } catch (e) {
      if (!res.headersSent) send(e.status || (e.code ? 500 : 400), { error: e.code ? '账号或数据操作失败，请检查服务器日志和权限' : e.message });
    }
  });
  const roomTimer = setInterval(() => {
    try { rooms.tick(); } catch (e) { console.error('好友房自动行动失败:', e.message); }
  }, 500);
  roomTimer.unref();
  server.once('close', () => { clearInterval(roomTimer); rooms.close(); for (const workspace of workspaces.values()) workspace.store.close(); accounts.close(); });
  return server;
}
