import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import dns from 'node:dns';
import { isIP } from 'node:net';
import { publicAddress, lanAddress } from './model-network.js';
export { publicAddress } from './model-network.js';
import { DECK, RANKS, compare, rankHand, secureRandom } from './engine.js';
import { strategyPresets } from './strategies.js';

export function equity(hole, board, samples = 500, random = secureRandom, opponents = 1) {
  const remaining = DECK.filter(c => !hole.includes(c) && !board.includes(c));
  let wins = 0;
  for (let n = 0; n < samples; n++) {
    const cards = [...remaining], draw = [];
    for (let i = 0; i < 2 * opponents + 5 - board.length; i++) draw.push(cards.splice(Math.floor(random() * cards.length), 1)[0]);
    const full = [...board, ...draw.slice(2 * opponents)];
    const own = rankHand([...hole, ...full]);
    const comparisons = Array.from({ length: opponents }, (_, i) => compare(own, rankHand([...draw.slice(i * 2, i * 2 + 2), ...full])));
    if (comparisons.every(c => c >= 0)) wins += 1 / (1 + comparisons.filter(c => c === 0).length);
  }
  return wins / samples;
}
export function openingMix(hole) {
  const [hi, lo] = hole.map(c => RANKS.indexOf(c[0]) + 2).sort((a, b) => b - a);
  const strength = (hi + lo) / 28 + (hi === lo ? 0.28 : 0) + (hole[0][1] === hole[1][1] ? 0.08 : 0) + (hi - lo === 1 ? 0.05 : 0);
  const raise = Math.min(0.97, Math.max(0.1, (strength - 0.25) * 1.35));
  const fold = Math.max(0, (0.6 - strength) * 0.9);
  return { raise, call: 1 - raise - fold, fold };
}
export function baseline(view, { random = secureRandom, samples = 240, type = 'profile' } = {}) {
  const { legal, player: p } = view, call = legal.call;
  // ponytail: uniform opponent range, replace with range-weighted sampling or a solver when strategy quality warrants it.
  const eq = equity(view.hole, view.board, samples, random, view.stacks.filter((_, i) => i !== p && !view.folded?.[i]).length);
  const uncallable = Math.max(0, Math.max(...view.bets) - view.bets[p] - view.stacks[p]);
  const pot = view.total ? view.total.reduce((n, v) => n + Math.min(v, view.total[p] + call), 0) : view.pot - uncallable, odds = call ? call / (pot + call) : 0, roll = random();
  // ponytail: approximate offline styles; LLM seats use the full strategy prompt instead.
  const styles = {
    tag: [0.12, 0.04, 0.64, 0.7], lag: [0.02, 0.26, 0.50, 0.8],
    calling_station: [-0.20, 0, 0.85, 0.5], nit: [0.23, 0, 0.80, 0.7],
    maniac: [-0.25, 0.65, 0.35, 1.25], short_stack: [0.10, 0.08, 0.64, 0.67],
    weak_spot: [view.street === 'preflop' ? -0.15 : 0.12, view.street === 'river' ? 0 : 0.05, 0.75, 0.67],
  };
  let [margin, bluff, value, sizing] = styles[type] || [0.07, 0.13, 0.68, 0.67];
  if (type === 'exploitative') {
    const history = view.history.filter(a => a.player !== p);
    if (history.length >= 4) {
      if (history.filter(a => a.action === 'fold').length / history.length > 0.5) bluff = 0.30;
      else if (history.filter(a => a.action === 'call').length / history.length > 0.5) { bluff = 0.02; value = 0.55; }
    }
  }
  const standard = ['profile', 'gto', 'human'].includes(type);
  let action = call ? 'call' : 'check';
  if (standard && view.stacks.length === 2 && view.street === 'preflop' && !view.history.length && p === view.button) {
    const mix = openingMix(view.hole);
    action = roll < mix.raise ? 'raise' : roll > 1 - mix.fold ? 'fold' : 'call';
  } else if (call && eq < odds + margin && roll > 0.1) action = 'fold';
  else if (legal.actions.includes('raise') && (eq > value || (eq < 0.42 && roll < bluff))) action = 'raise';
  else if (!call && legal.actions.includes('raise') && eq > (standard ? 0.53 : value) && roll < 0.45) action = 'raise';
  if (!legal.actions.includes(action)) action = call ? 'call' : 'check';
  let amount = action === 'raise' ? Math.min(legal.raise_max, Math.max(legal.raise_min,
    view.bets[p] + call + Math.max(view.big_blind, Math.round((pot + call) * sizing)))) : null;
  if (type === 'short_stack' && action === 'raise' && view.stacks[p] + view.bets[p] <= 20 * view.big_blind) amount = legal.raise_max;
  return { action, amount, source: 'baseline', equity: eq,
    reason: `均匀随机范围权益约 ${(eq * 100).toFixed(0)}%；跟注所需权益 ${(odds * 100).toFixed(0)}%。采用${standard ? '平衡' : strategyPresets[type]?.[0] || '平衡'}启发式混合动作，非 GTO 解算。` };
}

const ca = [...tls.getCACertificates('default')];
if (process.platform === 'darwin' && fs.existsSync('/etc/ssl/cert.pem')) ca.push(fs.readFileSync('/etc/ssl/cert.pem', 'utf8'));
const httpsAgent = new https.Agent({ ca, proxyEnv: process.env });
const httpAgent = new http.Agent({ proxyEnv: process.env });
export function chatRequest(url, body, key, seconds, accountMode = false) {
  return new Promise((resolve, reject) => {
    const target = new URL(url), transport = target.protocol === 'https:' ? https : http;
    const hostname = target.hostname.replace(/^\[|\]$/g, '');
    const allowed = address => lanAddress(address) || (target.protocol === 'https:' && publicAddress(address));
    if (accountMode && (!['http:', 'https:'].includes(target.protocol) || (target.protocol === 'http:' && !lanAddress(hostname)) || (isIP(hostname) && !allowed(hostname)))) { reject(Error('账号模型支持公网 HTTPS 或内网 IP 的 HTTP/HTTPS 地址')); return; }
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = 'Bearer ' + key;
    const request = transport.request(target, { method: body === undefined ? 'GET' : 'POST', headers,
      agent: accountMode || lanAddress(hostname) || ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ? false : target.protocol === 'https:' ? httpsAgent : httpAgent,
      ...(accountMode ? { ca, lookup: (host, options, callback) => dns.lookup(host, { all: true }, (error, addresses) => {
        if (error) return callback(error);
        if (!addresses.length || addresses.some(a => !allowed(a.address))) return callback(Error('模型地址不能指向回环、链路本地或其他保留网络'));
        if (options.all) callback(null, addresses); else callback(null, addresses[0].address, addresses[0].family);
      }) } : {}),
      signal: AbortSignal.timeout(seconds * 1000) }, response => {
      const chunks = []; let length = 0;
      response.on('data', data => {
        length += data.length;
        if (length > 1_000_000) request.destroy(Error('响应过大'));
        else chunks.push(data);
      });
      response.on('error', reject);
      response.on('end', () => {
        if (response.statusCode !== 200) { reject(Error(`模型接口 HTTP ${response.statusCode}`)); return; }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); } catch { reject(Error('模型响应不是 JSON')); }
      });
    });
    request.on('error', reject);
    request.end(JSON.stringify(body)); // HTTP redirects are deliberately not followed; credentials stay at the configured endpoint.
  });
}
export async function listModels(provider, accountMode = true) {
  const result = await chatRequest(provider.base_url.replace(/\/+$/, '') + '/models', undefined, provider.api_key || '', 30, accountMode);
  if (!Array.isArray(result?.data) || result.data.some(m => typeof m?.id !== 'string' || !m.id.trim() || m.id.length > 4000)) throw Error('供应商返回的模型列表格式无效');
  return [...new Set(result.data.map(m => m.id.trim()))].sort();
}

export async function choose(hand, profile) {
  const view = hand.view(hand.actor);
  if (profile.provider === 'baseline') return baseline(view, { type: profile.type || 'profile' });
  const started = Date.now();
  let usage = null;
  try {
    let key = (process.env[profile.api_key_env] || '').trim();
    if (!key) key = (profile.api_key || '').trim();
    if (profile.api_key_env && !key) throw Error('未配置 API Key');
    const system = `You play ${view.players}-player no-limit Texas Hold'em at seat ${view.player}. Seat 0 is human; every other seat is an independent opponent, never a teammate. Adapt to table size, position, folded players, all-ins and side pots. Use only the supplied visible state. ` +
      `All amounts are integer chips. A raise amount is the TOTAL street contribution, not the increment. ` +
      `Choose ONLY a legal action. Return one JSON object: {"action":"fold|check|call|raise","amount":null,"reason":"简短的中文决策摘要"}. ` +
      `For raises, amount must be an integer within raise_min and raise_max. No markdown. Strategy: ${profile.strategy}`;
    const body = { ...profile.parameters, model: profile.model, messages: [
      { role: 'system', content: system }, { role: 'user', content: JSON.stringify(view) }] };
    const result = await chatRequest(profile.base_url.replace(/\/+$/, '') + '/chat/completions', body, key, profile.timeout_seconds, profile.accountMode);
    if (result?.usage && typeof result.usage === 'object' && !Array.isArray(result.usage)) usage = result.usage;
    const content = result.choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    const decision = JSON.parse(content);
    hand.validate(decision.action, decision.amount);
    if (typeof (decision.reason ?? '') !== 'string') throw Error('reason 必须为文本');
    return { action: decision.action, amount: decision.amount ?? null, source: 'llm', reason: (decision.reason || '').slice(0, 1000),
      model: profile.model, usage, latency_ms: Date.now() - started };
  } catch (e) {
    const error = /^模型接口 HTTP \d+$/.test(e.message) ? e.message :
      e.message === '未配置 API Key' ? e.message : '模型超时、连接或响应校验失败';
    return { ...baseline(view, { type: profile.type || 'profile' }), source: 'fallback', error, usage, latency_ms: Date.now() - started };
  }
}
export async function jevAdvice(hand, profile, accountMode = false) {
  if (!profile) throw Error('请先在 Web「模型与策略」配置 Jev 决策助手，并用 --user 用户名启动 CLI');
  if (hand.done || hand.actor !== 0) throw Error('只能在你的行动回合请求建议');
  const key = ((!accountMode && process.env[profile.api_key_env]) || profile.api_key || '').trim();
  if (!key) throw Error('未配置 API Key');
  const view = hand.view(0), { legal } = view;
  const choices = Object.fromEntries(legal.actions.filter(a => a !== 'raise').map(action => [action, { action, amount: null }]));
  if (legal.actions.includes('raise')) {
    // ponytail: a small sizing menu; add more candidates if decision quality warrants it.
    const sizes = [legal.raise_min, ...[0.5, 1].map(f => Math.round(view.bets[0] + legal.call + (view.pot + legal.call) * f)), legal.raise_max];
    for (const size of sizes) {
      const amount = Math.min(legal.raise_max, Math.max(legal.raise_min, size));
      choices['raise_' + amount] = { action: 'raise', amount };
    }
  }
  const criteria = Object.fromEntries(Object.entries(choices).map(([id, d]) => [id,
    d.action === 'raise' ? `Raise to ${d.amount} total chips this street (not an increment).` : d.action === 'call' ? `Call ${legal.call} chips.` : d.action]));
  try {
    const result = await chatRequest(profile.base_url.replace(/\/+$/, '') + '/systemone', {
      model: profile.model, state: JSON.stringify(view), questions: { action: {
        type: 'choice', instructions: 'Choose the best available action for seat 0 in no-limit Texas Hold’em, using only the visible state. Consider position, pot odds, effective stacks, public betting history and remaining opponents. All amounts are integer chips. Other seats are independent opponents.', criteria,
      } },
    }, key, profile.timeout_seconds, accountMode);
    const answer = result?.answers?.action;
    const probability = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
    if (answer?.type !== 'choice' || !Object.hasOwn(choices, answer.choice) || !probability(answer.confidence) ||
        !answer.probabilities || Object.keys(answer.probabilities).length !== Object.keys(choices).length ||
        Object.keys(choices).some(id => !probability(answer.probabilities[id])) ||
        Math.abs(Object.values(answer.probabilities).reduce((a, b) => a + b, 0) - 1) > 0.02) throw Error('Invalid Jev response');
    const decision = choices[answer.choice];
    hand.validate(decision.action, decision.amount);
    return { ...decision, confidence: answer.confidence,
      alternatives: Object.entries(choices).map(([id, d]) => ({ ...d, probability: answer.probabilities[id] }))
        .sort((a, b) => b.probability - a.probability) };
  } catch (e) {
    throw Error(/^模型接口 HTTP \d+$/.test(e.message) ? e.message : '模型超时、连接或响应校验失败');
  }
}

export function review(hand, step) {
  if (!hand.done) throw Error('对局结束后才能生成复盘建议');
  if (!Number.isInteger(step) || step < 0 || step >= hand.snapshots.length) throw Error('节点不存在');
  const s = hand.snapshots[step], p = s.actor;
  if (p === null) return { summary: '本节点没有待执行决策。选择行动前的节点查看权益与赔率。' };
  // Seed is only for repeatable study sampling, never for live shuffling.
  let seed = [...`${hand.id}:${step}`].reduce((v, c) => (Math.imul(v, 31) + c.charCodeAt(0)) >>> 0, 1);
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const view = { player: p, hole: hand.hole[p], board: s.board, street: s.street, button: hand.button, big_blind: hand.bb,
    folded: s.folded || hand.stacks.map((_, p) => hand.actions.slice(0, s.action_count).some(a => a.player === p && a.action === 'fold')), total: s.total, stacks: s.stacks, bets: s.bets, pot: s.pot, legal: s.legal, history: hand.actions.slice(0, s.action_count) };
  const advice = baseline(view, { random, samples: 1000 }), call = s.legal.call;
  const pot = s.total ? s.total.reduce((n, v) => n + Math.min(v, s.total[p] + call), 0) : s.pot - Math.max(0, Math.max(...s.bets) - s.bets[p] - s.stacks[p]);
  return { ...advice, player: p, pot_odds: call ? call / (pot + call) : 0,
    spr: pot ? Math.min(s.stacks[p], Math.max(0, ...s.stacks.filter((_, i) => i !== p && !view.folded[i]))) / pot : 0, samples: 1000,
    summary: '仅使用该玩家当时可见信息；权益以所有未弃牌对手的均匀随机范围估算，约 ±3 个百分点（95% 最大抽样误差）。范围假设误差另计，不提供 GTO 评分或 EV 损失。' };
}
