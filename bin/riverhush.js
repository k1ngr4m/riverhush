#!/usr/bin/env node
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

if (process.versions.node.split('.').map(Number)[0] < 24 ||
  (Number(process.versions.node.split('.')[0]) === 24 && Number(process.versions.node.split('.')[1]) < 9)) {
  console.error('听河需要 Node.js 24.9 或更高版本。'); process.exit(1);
}
const { Hand, publicRecord, recordFor } = await import('../src/engine.js');
const { choose, baseline } = await import('../src/agents.js');
const { Store, loadConfig, dbPath, profileFor, migrate, acquireLock } = await import('../src/storage.js');
const SUITS = { s: '♠', h: '♥', d: '♦', c: '♣' };
const streets = { preflop: '翻前', flop: '翻牌', turn: '转牌', river: '河牌' };
const cards = values => values.map(c => `[${c[0]}${SUITS[c[1]]}]`).join(' ') || '等待发牌';
const signed = n => (n > 0 ? '+' : '') + n;
let cleanup = () => {}, activeGame = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  console.log(activeGame ? '\n对局已保存。继续：riverhush --resume' : '\n已退出。'); cleanup(); process.exit(0);
});

function parseAction(value, hand) {
  const words = value.trim().toLowerCase().split(/\s+/), legal = hand.legal();
  if (!value.trim()) throw Error('请输入动作；空回车不会自动下注');
  if (value.trim().toLowerCase() === 'a') {
    if (legal.actions.includes('raise')) return { action: 'raise', amount: legal.raise_max };
    if (legal.actions.includes('call') && legal.call === hand.stacks[hand.actor]) return { action: 'call' };
    throw Error('当前不能全押');
  }
  const action = ({ f: 'fold', x: 'check', c: 'call', r: 'raise' })[words[0]] || words[0];
  if (words.length !== (action === 'raise' ? 2 : 1) || (action === 'raise' && !/^\d+$/.test(words[1]))) throw Error('用法：r 12；其他动作无需数额');
  const decision = { action, amount: action === 'raise' ? Number(words[1]) : null };
  hand.validate(decision.action, decision.amount); return decision;
}
async function play(options, config, configFile, store) {
  const release = acquireLock(store.path + '.play.lock'); cleanup = release;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
  rl.on('SIGINT', () => process.emit('SIGINT'));
  const lines = rl[Symbol.asyncIterator]();
  const ask = async prompt => { process.stdout.write(prompt); const { value, done } = await lines.next(); return done ? null : value; };
  try {
    const unfinished = store.all().find(r => !r.hand.done && !r.demo);
    if (unfinished && !options.resume) throw Error('发现未完成对局，请运行 riverhush --resume');
    if (!unfinished && options.resume) throw Error('没有待继续的对局');
    let record = unfinished || null;
    const key = record?.opponent || options.opponent || config.default_opponent;
    const profile = profileFor(config, key, configFile);
    if (record) {
      if (profile.provider !== record.provider) throw Error('对手类型已更改，请恢复原配置后续局');
      Object.assign(profile, { name: record.opponent_name, strategy: record.strategy });
      if (record.provider !== 'baseline') profile.model = record.model;
    }
    if (record) options.players = record.hand.stacks.length;
    const session = record?.session || randomUUID();
    console.log(`\n听河 / RIVERHUSH\n${record?.hand.stacks.length || options.players} 人无限注 · 每手 ${config.stack_bb} BB · 无抽水 · 每手重置`);
    console.log(`对手：${profile.name} · ${profile.model || '离线启发式，不是 LLM'}\n策略：${profile.strategy}`);
    console.log('q / Ctrl+C 保存退出；网页复盘：riverhush web');
    for (let number = 0; number < options.hands; number++) {
      const played = store.all().filter(r => r.session === session).length;
      const h = record ? Hand.restore(record.hand) : new Hand({ stack: config.stack_bb * config.big_blind,
        smallBlind: config.small_blind, bigBlind: config.big_blind, players: options.players, button: played % options.players });
      record ||= recordFor(h, profile, key, session); store.save(record); activeGame = !h.done;
      console.log(`\n手牌 #${h.id.slice(0, 8)}`);
      while (!h.done) {
        console.log(`\n${'─'.repeat(58)}\n${streets[h.street]} · 底池 ${h.pot / h.bb} BB · BTN ${h.button === 0 ? '你' : profile.name}`);
        console.log(`公共牌 ${cards(h.board)}\n你的手牌 ${cards(h.hole[0])} | 筹码 ${h.stacks[0] / h.bb} BB`);
        h.stacks.forEach((chips, p) => console.log(`${p === 0 ? '你' : 'AI ' + p + ' · ' + profile.name}${p === h.button ? ' · BTN' : ''} | 筹码 ${chips / h.bb} BB · 本轮投入 ${h.bets[p] / h.bb} BB${h.folded[p] ? ' · 已弃牌' : chips === 0 ? ' · ALL-IN' : ''}`));
        let decision;
        if (h.actor === 0) {
          const legal = h.legal();
          console.log(`本轮已投入 ${h.bets[0]}，待跟注 ${legal.call} 筹码（1 BB = ${h.bb} 筹码）`);
          if (legal.actions.includes('raise')) console.log(`加注总额 ${legal.raise_min}–${legal.raise_max} 筹码；r 12 表示本轮加到 12`);
          console.log(`可用：${legal.actions.join(' / ')}；f 弃牌，x 过牌，c 跟注，r 数额 加注，a 全押，q 保存退出`);
          const value = await ask('你 > ');
          if (value === null || value.trim().toLowerCase() === 'q') { console.log('\n对局已保存。继续：riverhush --resume'); return; }
          try { decision = parseAction(value, h); } catch (e) { console.log(`输入无效：${e.message}`); continue; }
        } else {
          console.log(`AI ${h.actor} · ${profile.name} 思考中…`); decision = await choose(h, profile);
          if (decision.source === 'fallback') console.log(`[备用策略接管] ${decision.error}`);
          console.log(`AI ${h.actor} → ${decision.action}${decision.amount ? ' ' + decision.amount : ''}`);
        }
        h.act(decision); record.hand = h.dump(); store.save(record);
      }
      activeGame = false;
      console.log(`\n公共牌 ${cards(h.board)}`);
      h.hole.slice(1).forEach((hole, i) => console.log(`AI ${i + 1} 手牌 ${cards(hole)} · 净收益 ${signed(h.result.net[i + 1] / h.bb)} BB`));
      h.result.pots.forEach((pot, i) => console.log(`${i ? '边池 ' + i : '主池'} ${pot.amount / h.bb} BB → ${pot.winners.map(p => p === 0 ? '你' : 'AI ' + p).join('、')}`));
      console.log(`${h.result.kind === 'showdown' ? '摊牌' : '弃牌结束'} · 你的净收益 ${signed(h.result.net[0] / h.bb)} BB · 已保存`);
      record = null;
      if (number < options.hands - 1) {
        const answer = await ask('回车下一手 / q 结束 > ');
        if (answer === null || answer.trim().toLowerCase() === 'q') break;
      }
    }
  } finally { activeGame = false; rl.close(); release(); cleanup = () => {}; }
}
function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => console.log('请在浏览器手动打开：' + url)); child.unref();
}
async function web(options, store, configFile) {
  const stateFile = path.join(path.dirname(configFile), 'web.json');
  if (fs.existsSync(stateFile)) {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (Number.isInteger(state.port) && state.port > 0 && state.port <= 65535) {
      const url = `http://127.0.0.1:${state.port}`;
      try {
        const response = await fetch(url + '/api/identity', { signal: AbortSignal.timeout(1000) });
        const identity = await response.json();
        if (identity.app === 'riverhush' && identity.configFile === configFile) {
          console.log('对局与复盘工作台已运行：' + url); if (!options['no-open']) openBrowser(url); return;
        }
      } catch { /* A stopped server leaves a stale state file; the lock checks its PID below. */ }
    }
  }
  const release = acquireLock(store.path + '.web.lock'); cleanup = release;
  const { createServer } = await import('../src/web.js');
  const server = createServer(store, configFile);
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(options.port, '127.0.0.1', resolve); });
  } catch (e) { release(); throw Error(e.code === 'EADDRINUSE' ? `端口 ${options.port} 已被占用，请使用 riverhush web --port 8090` : '无法启动本地服务'); }
  const port = server.address().port, url = `http://127.0.0.1:${port}`;
  fs.writeFileSync(stateFile, JSON.stringify({ port }), { mode: 0o600 });
  console.log(`对局与复盘工作台：${url}\n数据：${store.path}\n终端对战：riverhush\nCtrl+C 停止网页服务`);
  if (!options['no-open']) openBrowser(url);
  await new Promise(resolve => server.once('close', resolve));
  release();
}
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    players: { type: 'string' }, opponent: { type: 'string' }, hands: { type: 'string', default: '20' }, resume: { type: 'boolean' },
    home: { type: 'string' }, port: { type: 'string', default: '8080' }, 'no-open': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }, seed: { type: 'string', default: '42' },
  } });
  if (values.version) { console.log('riverhush 1.0.0'); return; }
  if (values.help) {
    console.log(`听河 · Riverhush · CLI 德州与本地复盘\n\nriverhush                         在终端与默认模型对战\nriverhush --opponent deepseek      选择对手\nriverhush --resume                 继续已保存对局\nriverhush web                     启动并打开网页对局与复盘\nriverhush web --port 8090          指定端口\nriverhush web --no-open            只启动服务\nriverhush models                  列出对手\nriverhush demo --hands 12          生成演示数据\nriverhush export hands.json        导出记录（不会覆盖已有文件）\nriverhush migrate /旧项目目录      导入旧配置和数据库\n\n选项：--players 6（2–9 人）、--hands 20、--home /数据目录\n数据默认保存在 ~/.riverhush，可用 RIVERHUSH_HOME 覆盖。`); return;
  }
  const command = positionals[0] || 'play';
  if (!['play', 'web', 'models', 'demo', 'export', 'migrate'].includes(command)) throw Error('未知命令，使用 riverhush --help');
  if (positionals.length > (['export', 'migrate'].includes(command) ? 2 : 1)) throw Error('命令参数过多，使用 riverhush --help');
  const defaultHome = path.join(os.homedir(), '.riverhush'), legacyHome = path.join(os.homedir(), '.riverroom');
  const home = path.resolve(values.home || process.env.RIVERHUSH_HOME || process.env.RIVERROOM_HOME ||
    (!fs.existsSync(defaultHome) && fs.existsSync(legacyHome) ? legacyHome : defaultHome));
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (command === 'migrate') {
    if (!positionals[1]) throw Error('用法：riverhush migrate /旧项目目录');
    console.log(`已导入 ${migrate(path.resolve(positionals[1]), home)} 手；原文件保留。配置：${path.join(home, 'config.json')}`); return;
  }
  const configFile = path.join(home, 'config.json'), config = loadConfig(configFile), store = new Store(dbPath(config, configFile));
  const options = { ...values, players: Number(values.players ?? config.players), hands: Number(values.hands), port: Number(values.port) };
  try {
    if (!Number.isInteger(options.players) || options.players < 2 || options.players > 9) throw Error('人数须为 2–9 的整数');
    if (!Number.isInteger(options.hands) || options.hands < 1 || options.hands > 10000) throw Error('手数须为 1–10000');
    if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw Error('端口须为 0–65535');
    if (command === 'play') await play(options, config, configFile, store);
    else if (command === 'web') await web(options, store, configFile);
    else if (command === 'models') for (const [key, p] of Object.entries(config.opponents)) console.log(`${key === config.default_opponent ? '*' : ' '} ${key.padEnd(12)} ${p.name} · ${p.model || '离线启发式'}`);
    else if (command === 'export') {
      if (!positionals[1]) throw Error('用法：riverhush export hands.json');
      fs.writeFileSync(positionals[1], JSON.stringify(store.all().map(publicRecord), null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      console.log('已导出：' + path.resolve(positionals[1]));
    } else if (command === 'demo') {
      let seed = Number(values.seed);
      if (!Number.isSafeInteger(seed)) throw Error('seed 须为整数');
      const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32), session = randomUUID();
      const profile = { name: '本地陪练', provider: 'baseline', strategy: '平衡启发式，非 GTO 求解器' };
      for (let i = 0; i < options.hands; i++) {
        const hand = new Hand({ stack: config.stack_bb * config.big_blind, smallBlind: config.small_blind, bigBlind: config.big_blind, players: options.players, button: i % options.players, random });
        while (!hand.done) hand.act(baseline(hand.view(hand.actor), { random, samples: 100 }));
        store.save(recordFor(hand, profile, 'practice', session, true));
      }
      console.log(`已生成 ${options.hands} 手演示对局，未调用 API。查看：riverhush web`);
    }
  } finally { store.close(); }
}
main().catch(e => { cleanup(); console.error('错误：' + (e.code === 'EEXIST' ? '文件或锁已存在，未覆盖原文件。' : e.message)); process.exitCode = 1; });
