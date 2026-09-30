#!/usr/bin/env node
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

if (process.versions.node.split('.').map(Number)[0] < 24 ||
  (Number(process.versions.node.split('.')[0]) === 24 && Number(process.versions.node.split('.')[1]) < 9)) {
  console.error('听河需要 Node.js 24.9 或更高版本。'); process.exit(1);
}
const { Hand, publicRecord, recordFor, nextRecord } = await import('../src/engine.js');
const { seatProfile } = await import('../src/strategies.js');
const { choose, baseline, jevAdvice } = await import('../src/agents.js');
// Keep Node's SQLite notice from interrupting the interactive prompt; retain all other warnings.
const emitWarning = process.emitWarning;
let storage;
try {
  process.emitWarning = function(warning, type, ...args) {
    if (type === 'ExperimentalWarning' && warning === 'SQLite is an experimental feature and might change at any time') return;
    return emitWarning.call(this, warning, type, ...args);
  };
  storage = await import('../src/storage.js');
} finally { process.emitWarning = emitWarning; }
const { Store, loadConfig, dbPath, profileFor, migrate, acquireLock } = storage;
const SUITS = { s: '♠', h: '♥', d: '♦', c: '♣' };
let language = 'zh';
const t = (zh, en) => language === 'en' ? en : zh;
const streets = { preflop: '翻前', flop: '翻牌', turn: '转牌', river: '河牌' };
const cards = values => values.map(c => `[${c[0]}${SUITS[c[1]]}]`).join(' ') || t('等待发牌', 'Waiting for cards');
const position = (p, button, n=2) => { const d=(p-button+n)%n; return n===2?(d===0?'BTN / SB':'BB'):d===0?'BTN':d===1?'SB':d===2?'BB':d===n-1?'CO':d===n-2?'HJ':d===n-3?'LJ':d===3?'UTG':'UTG+'+(d-3); };
const signed = n => (n > 0 ? '+' : '') + n;
let cleanup = () => {}, activeGame = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  console.log(activeGame ? t('\n对局已保存。继续：riverhush --resume', '\nGame saved. Resume: riverhush --resume') : t('\n已退出。', '\nExited.')); cleanup(); process.exit(0);
});

function displayError(message) {
  if (language !== 'en') return message;
  const messages = {
    '当前不可执行这个动作': 'This action is not available',
    '未配置 API Key': 'API key is not configured',
    '请先在 Web「模型与策略」配置 Jev 决策助手，并用 --user 用户名启动 CLI': 'Configure the Jev assistant in Web Model settings, then start CLI with --user username',
    '只能在你的行动回合请求建议': 'Advice is only available on your turn',
    '模型超时、连接或响应校验失败': 'Model timeout, connection failure, or invalid response',
    '已有进程正在使用此牌库，请先退出另一场对局或网页服务': 'This database is in use; close the other game or web server first',
    '文件或锁已存在，未覆盖原文件。': 'File or lock already exists; nothing was overwritten.',
    '人数须为 2–9 的整数': 'Players must be an integer from 2 to 9',
    '手数须为 1–10000': 'Hands must be an integer from 1 to 10000',
    '端口须为 0–65535': 'Port must be an integer from 0 to 65535',
  };
  return messages[message] || message
    .replace(/^加注总额必须是 (.+) 的整数$/, 'Raise total must be an integer from $1')
    .replace(/^模型接口 HTTP (\d+)$/, 'Model API HTTP $1')
    .replace(/^未知对手：(.+)$/, 'Unknown opponent: $1')
    .replace(/^对手 (.+) 已被移除，请恢复配置后续局$/, 'Opponent $1 was removed; restore its configuration to resume')
    .replace(/^对手 (.+) 的类型已更改，请恢复原配置后续局$/, 'Opponent $1 changed provider; restore its configuration to resume')
    .replace(/^已有启动中的进程，请稍后重试：(.+)$/, 'A process is starting; try again later: $1')
    .replace(/^锁文件无效，请检查 (.+)$/, 'Invalid lock file; check $1');
}
function parseAction(value, hand) {
  const words = value.trim().toLowerCase().split(/\s+/), legal = hand.legal();
  if (!value.trim()) throw Error(t('请输入动作；空回车不会自动下注', 'Enter an action; an empty line will not place a bet'));
  if (value.trim().toLowerCase() === 'a') {
    if (legal.actions.includes('raise')) return { action: 'raise', amount: legal.raise_max };
    if (legal.actions.includes('call') && legal.call === hand.stacks[hand.actor]) return { action: 'call' };
    throw Error(t('当前不能全押', 'All-in is not available'));
  }
  const action = ({ f: 'fold', x: 'check', c: 'call', r: 'raise' })[words[0]] || words[0];
  if (words.length !== (action === 'raise' ? 2 : 1) || (action === 'raise' && !/^\d+$/.test(words[1]))) throw Error(t('用法：r 12；其他动作无需数额', 'Usage: r 12; other actions take no amount'));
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
    let unfinished = store.all().find(r => !r.hand.done && !r.demo);
    if (unfinished && !options.resume) {
      const keep = t('发现未完成对局，请运行 riverhush --resume', 'An unfinished game exists. Run riverhush --resume');
      const answer = await ask(t('发现未完成对局。输入 d 放弃并开始新局，回车保留退出 > ', 'An unfinished game exists. Enter d to discard and start a new game, or Enter to keep and exit > '));
      if (answer?.trim().toLowerCase() !== 'd') throw Error(keep);
      const confirmation = await ask(t('确认放弃？该手未完成记录将被删除且无法恢复，不计入战绩。输入 yes 确认，其他输入取消 > ', 'Discard this hand? Its unfinished record will be permanently deleted and excluded from results. Type yes to confirm; anything else cancels > '));
      if (confirmation?.trim().toLowerCase() !== 'yes') throw Error(keep);
      store.discard(unfinished.hand.id);
      unfinished = null;
      console.log(t('已放弃未完成对局。', 'Unfinished game discarded.'));
    }
    const previous = options['new-session'] ? null : store.all().find(r => !r.demo && r.hand.done);
    if (!unfinished && !previous && options.resume) throw Error(t('没有待继续的对局', 'No saved game to resume'));
    let record = unfinished || previous || null;
    const key = record?.opponent || options.opponent || config.default_opponent;
    const profile = record ? { name: record.opponent_name, provider: record.provider, model: record.model, strategy: record.strategy } : profileFor(config, key, configFile);
    if (record) options.players = record.hand.stacks.length;
    const session = record?.session || randomUUID();
    console.log(t(`\n听河 / RIVERHUSH\n${record?.hand.stacks.length || options.players} 人无限注 · 你的筹码 ${record ? record.hand.stacks[0] / record.hand.bb : config.stack_bb} BB · 无抽水 · 筹码连续累积`, `\nRIVERHUSH\n${record?.hand.stacks.length || options.players} players · No-limit · Your stack ${record ? record.hand.stacks[0] / record.hand.bb : config.stack_bb} BB · No rake · Stacks carry over`));
    console.log(t(`默认对手：${profile.name} · ${profile.model || t('离线启发式，不是 LLM', 'Offline heuristic, not an LLM')}\n策略：${profile.strategy}`, `Default opponent: ${profile.name} · ${profile.model || t('离线启发式，不是 LLM', 'Offline heuristic, not an LLM')}\nStrategy: ${profile.strategy}`));
    console.log(t('q / Ctrl+C 保存退出；网页复盘：riverhush web', 'q / Ctrl+C to save and quit; web replay: riverhush web'));
    for (let number = 0; number < options.hands; number++) {
      if (record?.hand.done) {
        if (record.hand.stacks.some(s => s === 0)) {
          console.log(t('有玩家筹码已输光。重新开桌：riverhush --new-session', 'A player is out of chips. Start a new table: riverhush --new-session')); break;
        }
        record = nextRecord(record);
      }
      const played = store.all().filter(r => r.session === session).length;
      const h = record ? Hand.restore(record.hand) : new Hand({ stack: config.stack_bb * config.big_blind,
        smallBlind: config.small_blind, bigBlind: config.big_blind, players: options.players, button: played % options.players });
      record ||= recordFor(h, profile, key, session, false, config.player_types, undefined, config.opponents); h.stacks.forEach((_, p) => { if (p && !h.folded[p]) seatProfile(record, config.opponents, p); }); record.paused = false; store.save(record); activeGame = !h.done;
      console.log(t(`\n手牌 #${h.id.slice(0, 8)}`, `\nHand #${h.id.slice(0, 8)}`));
      record.seats?.slice(1).forEach((seat, i) => console.log(`AI ${i + 1} · ${seat.label}${seat.requested_type === 'random' ? t('（随机分配）', ' (randomly assigned)') : ''}`));
      while (!h.done) {
        console.log(t(`\n${'─'.repeat(58)}\n${streets[h.street]} · 底池 ${h.pot / h.bb} BB · BTN ${h.button === 0 ? t('你', 'You') : (record.seats?.[h.button]?.label || profile.name)}`, `\n${'─'.repeat(58)}\n${h.street[0].toUpperCase() + h.street.slice(1)} · Pot ${h.pot / h.bb} BB · BTN ${h.button === 0 ? t('你', 'You') : (record.seats?.[h.button]?.label || profile.name)}`));
        console.log(t(`公共牌 ${cards(h.board)}\n你的手牌 ${cards(h.hole[0])} | 筹码 ${h.stacks[0] / h.bb} BB`, `Board ${cards(h.board)}\nYour cards ${cards(h.hole[0])} | Stack ${h.stacks[0] / h.bb} BB`));
        h.stacks.forEach((chips, p) => console.log(t(`${p === 0 ? t('你', 'You') : 'AI ' + p + ' · ' + (record.seats?.[p]?.label || profile.name)} · ${position(p, h.button, h.stacks.length)} | 筹码 ${chips / h.bb} BB · 本轮投入 ${h.bets[p] / h.bb} BB${h.folded[p] ? t(' · 已弃牌', ' · Folded') : chips === 0 ? ' · ALL-IN' : ''}`, `${p === 0 ? t('你', 'You') : 'AI ' + p + ' · ' + (record.seats?.[p]?.label || profile.name)} · ${position(p, h.button, h.stacks.length)} | Stack ${chips / h.bb} BB · Street contribution ${h.bets[p] / h.bb} BB${h.folded[p] ? t(' · 已弃牌', ' · Folded') : chips === 0 ? ' · ALL-IN' : ''}`)));
        let decision;
        if (h.actor === 0) {
          const legal = h.legal();
          console.log(t(`本轮已投入 ${h.bets[0]}，待跟注 ${legal.call} 筹码（1 BB = ${h.bb} 筹码）`, `Street contribution ${h.bets[0]}, to call ${legal.call} chips (1 BB = ${h.bb} chips)`));
          if (legal.actions.includes('raise')) console.log(t(`加注总额 ${legal.raise_min}–${legal.raise_max} 筹码；r 12 表示本轮加到 12`, `Raise total ${legal.raise_min}–${legal.raise_max} chips; r 12 raises the street total to 12`));
          console.log(t(`可用：${legal.actions.join(' / ')}；f 弃牌，x 过牌，c 跟注，r 数额 加注，a 全押，help 请求 Jev 建议，q 保存退出`, `Available: ${legal.actions.join(' / ')}; f fold, x check, c call, r amount raise, a all-in, help for Jev advice, q save and quit`));
          const value = await ask(t('你 > ', 'You > '));
          if (value === null || value.trim().toLowerCase() === 'q') { console.log(t('\n对局已保存。继续：riverhush --resume', '\nGame saved. Resume: riverhush --resume')); return; }
          if (value.trim().toLowerCase() === 'help') {
            console.log(t('Jev 正在分析…', 'Jev is analyzing…'));
            try {
              const advice = await jevAdvice(h, config.jev, Boolean(options.user));
              console.log(t(`Jev 建议：${advice.action}${advice.amount !== null ? ' ' + advice.amount + '（本轮总投入筹码）' : ''} · 置信度 ${(advice.confidence * 100).toFixed(1)}%（不是胜率）`,
                `Jev advice: ${advice.action}${advice.amount !== null ? ' ' + advice.amount + ' (total street chips)' : ''} · Confidence ${(advice.confidence * 100).toFixed(1)}% (not win probability)`));
              console.log(t('候选动作概率（不是胜率；加注数额为本轮总投入筹码）：', 'Candidate action probabilities (not win probabilities; raises are total street chips):'));
              for (const option of advice.alternatives) console.log(`  ${option.action}${option.amount !== null ? ' ' + option.amount : ''} · ${(option.probability * 100).toFixed(1)}%`);
            } catch (e) { console.log(t('Jev 建议不可用：', 'Jev advice unavailable: ') + displayError(e.message)); }
            continue;
          }
          try { decision = parseAction(value, h); } catch (e) { console.log(t(`输入无效：${displayError(e.message)}`, `Invalid input: ${displayError(e.message)}`)); continue; }
        } else {
          console.log(t(`AI ${h.actor} · ${record.seats?.[h.actor]?.label || profile.name} 思考中…`, `AI ${h.actor} · ${record.seats?.[h.actor]?.label || profile.name} thinking…`)); decision = await choose(h, seatProfile(record, config.opponents, h.actor));
          if (decision.source === 'fallback') console.log(t(`[备用策略接管] ${displayError(decision.error)}`, `[Fallback strategy] ${displayError(decision.error)}`));
          console.log(`AI ${h.actor} → ${decision.action}${decision.amount ? ' ' + decision.amount : ''}`);
        }
        h.act(decision); record.hand = h.dump(); store.save(record);
      }
      activeGame = false;
      console.log(t(`\n公共牌 ${cards(h.board)}`, `\nBoard ${cards(h.board)}`));
      h.hole.slice(1).forEach((hole, i) => console.log(t(`AI ${i + 1} 手牌 ${cards(hole)} · 净收益 ${signed(h.result.net[i + 1] / h.bb)} BB`, `AI ${i + 1} cards ${cards(hole)} · Net ${signed(h.result.net[i + 1] / h.bb)} BB`)));
      h.result.pots.forEach((pot, i) => console.log(`${i ? t('边池 ', 'Side pot ') + i : t('主池', 'Main pot')} ${pot.amount / h.bb} BB → ${pot.winners.map(p => p === 0 ? t('你', 'You') : 'AI ' + p).join(t('、', ', '))}`));
      console.log(t(`${h.result.kind === 'showdown' ? t('摊牌', 'Showdown') : t('弃牌结束', 'Hand ended by folding')} · 你的净收益 ${signed(h.result.net[0] / h.bb)} BB · 已保存`, `${h.result.kind === 'showdown' ? t('摊牌', 'Showdown') : t('弃牌结束', 'Hand ended by folding')} · Your net ${signed(h.result.net[0] / h.bb)} BB · Saved`));
      record.hand = h.dump();
      if (h.stacks.some(s => s === 0)) { console.log(t('有玩家筹码已输光。重新开桌：riverhush --new-session', 'A player is out of chips. Start a new table: riverhush --new-session')); break; }
      if (number < options.hands - 1) {
        const answer = await ask(t('回车下一手 / q 结束 > ', 'Enter for next hand / q to quit > '));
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
  if (!process.env.INVOCATION_ID && fs.existsSync(stateFile)) {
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
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(options.port, process.env.RIVERHUSH_HOST || '127.0.0.1', resolve); });
  } catch (e) { release(); throw Error(e.code === 'EADDRINUSE' ? `端口 ${options.port} 已被占用，请使用 riverhush web --port 8090` : '无法启动本地服务'); }
  const port = server.address().port, url = `http://127.0.0.1:${port}`;
  if (!process.env.INVOCATION_ID) fs.writeFileSync(stateFile, JSON.stringify({ port }), { mode: 0o600 });
  console.log(`对局与复盘工作台：${process.env.RIVERHUSH_PUBLIC_ORIGIN || url}\n数据：${store.path}\n终端对战：riverhush\nCtrl+C 停止网页服务`);
  if (!options['no-open']) openBrowser(url);
  await new Promise(resolve => server.once('close', resolve));
  release();
}
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    players: { type: 'string' }, opponent: { type: 'string' }, hands: { type: 'string', default: '20' }, resume: { type: 'boolean' }, 'new-session': { type: 'boolean' },
    server: { type: 'string' }, register: { type: 'boolean' }, seconds: { type: 'string' },
    'small-blind': { type: 'string' }, 'big-blind': { type: 'string' }, stack: { type: 'string' },
    home: { type: 'string' }, user: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' }, foreground: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }, seed: { type: 'string', default: '42' },
  } });
  if (values.version) { console.log('riverhush ' + JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); return; }
  if (values.help) {
    console.log(`听河 · Riverhush · CLI 德州与本地复盘\n\nriverhush                         在终端与默认模型对战\nriverhush --opponent deepseek      选择对手\nriverhush --resume                 继续已保存对局\nriverhush room 房间码 --server 地址 --user 用户名   加入真人好友房\nriverhush room create --server 地址 --user 用户名   创建真人好友房\nriverhush room --server 地址 --user 用户名          返回自己的好友房\nriverhush web                     启动并打开网页对局与复盘\nriverhush web --port 8090          指定端口\nriverhush web --no-open            只启动服务\nriverhush web --foreground         跳过 systemd，临时前台运行\nriverhush models                  列出对手\nriverhush demo --hands 12          生成演示数据\nriverhush export hands.json        导出记录（不会覆盖已有文件）\nriverhush migrate /旧项目目录      导入旧配置和数据库\n\n选项：--user 用户名（使用对应网页账号数据）、--new-session（重置筹码开新桌）、--players 6（2–9 人）、--hands 20、--home /数据目录\n好友房：--register 注册账号；建房可用 --players、--seconds（默认60）、--small-blind、--big-blind、--stack。\n好友房服务器：--server 或 RIVERHUSH_SERVER，默认 http://127.0.0.1:7006；密码交互输入。\n数据默认保存在 ~/.riverhush，可用 RIVERHUSH_HOME 覆盖。\n对局中输入 help 调用 Jev 决策助手；请先在网页「模型与策略」配置，并用 --user 用户名启动 CLI。`); return;
  }
  const command = positionals[0] || 'play';
  if (command === 'room') {
    if (positionals.length > 2) throw Error('用法：riverhush room [房间码|create] --server 地址 --user 用户名');
    const { playRoom } = await import('../src/room-cli.js');
    await playRoom(values, positionals[1], parseAction, close => { cleanup = close; }); return;
  }
  if (!['play', 'web', 'models', 'demo', 'export', 'migrate'].includes(command)) throw Error('未知命令，使用 riverhush --help');
  if (positionals.length > (['export', 'migrate'].includes(command) ? 2 : 1)) throw Error('命令参数过多，使用 riverhush --help');
  if (command === 'web' && process.platform === 'linux' && !process.env.INVOCATION_ID && !values.foreground &&
      fs.existsSync('/etc/systemd/system/riverhush.service')) {
    if (values.user) throw Error('Web 请通过网页登录账号');
    if (values.port || values.home || process.env.RIVERHUSH_HOME || process.env.RIVERROOM_HOME) {
      throw Error('已安装 systemd 服务：端口和数据目录由服务配置管理；临时前台运行请加 --foreground');
    }
    const result = process.getuid() === 0
      ? spawnSync('systemctl', ['start', 'riverhush.service'], { stdio: 'inherit' })
      : spawnSync('sudo', ['systemctl', 'start', 'riverhush.service'], { stdio: 'inherit' });
    if (result.error || result.status !== 0) throw Error('启动失败，请运行 sudo systemctl status riverhush 查看原因');
    console.log('Web 已交由 systemd 后台运行，可以关闭 SSH。\n查看状态：sudo systemctl status riverhush\n修改配置后重启：sudo systemctl restart riverhush');
    return;
  }
  const defaultHome = path.join(os.homedir(), '.riverhush'), legacyHome = path.join(os.homedir(), '.riverroom');
  let home = path.resolve(values.home || process.env.RIVERHUSH_HOME || process.env.RIVERROOM_HOME ||
    (!fs.existsSync(defaultHome) && fs.existsSync(legacyHome) ? legacyHome : defaultHome));
  if (values.user) {
    if (command === 'web') throw Error('Web 通过网页登录账号；--user 用于 CLI 对战、导出和迁移');
    const { accountHome } = await import('../src/accounts.js');
    home = accountHome(home, values.user);
  }
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (command === 'migrate') {
    if (!positionals[1]) throw Error('用法：riverhush migrate /旧项目目录');
    console.log(`已导入 ${migrate(path.resolve(positionals[1]), home)} 手；原文件保留。配置：${path.join(home, 'config.json')}`); return;
  }
  const configFile = path.join(home, 'config.json');
  const { loadAccountConfig, resolveModels } = await import('../src/model-config.js');
  const config = values.user ? resolveModels(loadAccountConfig(configFile)) : loadConfig(configFile);
  language = config.language;
  const store = new Store(dbPath(config, configFile));
  const options = { ...values, players: Number(values.players ?? config.players), hands: Number(values.hands), port: Number(values.port ?? '8080') };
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
        const opponents = { practice: profile, ...Object.fromEntries(Object.entries(config.opponents).map(([key, p]) => [key, { name: p.name, provider: 'baseline', strategy: p.strategy }])) };
        const record = recordFor(hand, profile, 'practice', session, true, config.player_types, random, opponents);
        while (!hand.done) hand.act(baseline(hand.view(hand.actor), { random, samples: 100, type: record.seats[hand.actor].type }));
        record.hand = hand.dump(); store.save(record);
      }
      console.log(`已生成 ${options.hands} 手演示对局，未调用 API。查看：riverhush web`);
    }
  } finally { store.close(); }
}
main().catch(e => { cleanup(); console.error(t('错误：', 'Error: ') + displayError(e.code === 'EEXIST' ? '文件或锁已存在，未覆盖原文件。' : e.message)); process.exitCode = 1; });
