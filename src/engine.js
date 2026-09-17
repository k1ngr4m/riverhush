import { randomInt, randomUUID } from 'node:crypto';
import { seatStrategies } from './strategies.js';

export const RANKS = '23456789TJQKA';
export const DECK = [...RANKS].flatMap(r => [...'shdc'].map(s => r + s));
export const STREETS = ['preflop', 'flop', 'turn', 'river'];
const HAND_NAMES = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];
export const secureRandom = () => randomInt(2 ** 32) / 2 ** 32;
export function shuffle(cards, random = secureRandom) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}
export function compare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff) return Math.sign(diff);
  }
  return 0;
}
function straight(ranks) {
  const set = new Set(ranks);
  if (set.has(14)) set.add(1);
  for (let hi = 14; hi >= 5; hi--) {
    if ([0, 1, 2, 3, 4].every(i => set.has(hi - i))) return hi;
  }
  return 0;
}
export function rankHand(cards) {
  const ranks = cards.map(c => RANKS.indexOf(c[0]) + 2).sort((a, b) => b - a);
  const counts = new Map();
  for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
  const groups = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const flush = [...'shdc'].map(s => cards.filter(c => c[1] === s).map(c => RANKS.indexOf(c[0]) + 2))
    .find(r => r.length >= 5);
  if (flush && straight(flush)) return [8, straight(flush)];
  if (groups[0][1] === 4) return [7, groups[0][0], ranks.find(r => r !== groups[0][0])];
  const trips = groups.filter(([, n]) => n >= 3).map(([r]) => r);
  if (trips.length) {
    const pair = groups.filter(([r, n]) => n >= 2 && r !== trips[0]).map(([r]) => r).sort((a, b) => b - a)[0];
    if (pair) return [6, trips[0], pair];
  }
  if (flush) return [5, ...flush.sort((a, b) => b - a).slice(0, 5)];
  if (straight(ranks)) return [4, straight(ranks)];
  if (trips.length) return [3, trips[0], ...ranks.filter(r => r !== trips[0]).slice(0, 2)];
  const pairs = groups.filter(([, n]) => n === 2).map(([r]) => r);
  if (pairs.length >= 2) return [2, ...pairs.slice(0, 2), ranks.find(r => !pairs.slice(0, 2).includes(r))];
  if (pairs.length) return [1, pairs[0], ...ranks.filter(r => r !== pairs[0]).slice(0, 3)];
  return [0, ...ranks.slice(0, 5)];
}

export class Hand {
  constructor({ stack = 200, smallBlind = 1, bigBlind = 2, button = 0, players = 2, random = secureRandom } = {}) {
    const stacks = Array.isArray(stack) ? [...stack] : Array.from({ length: players }, () => stack);
    if (!Number.isSafeInteger(smallBlind) || !Number.isSafeInteger(bigBlind) || smallBlind <= 0 || smallBlind >= bigBlind ||
      !Number.isInteger(players) || stacks.length < 2 || stacks.length > 9 || stacks.some(s => !Number.isSafeInteger(s) || s < (Array.isArray(stack) ? 1 : bigBlind)) || !Number.isInteger(button) || button < 0 || button >= stacks.length) {
      throw Error('筹码必须为整数，起始筹码至少一个大盲，且 0 < 小盲 < 大盲');
    }
    Object.assign(this, {
      id: randomUUID().replaceAll('-', ''), created: new Date().toISOString(), starting: [...stacks], stacks,
      sb: smallBlind, bb: bigBlind, button, deck: shuffle([...DECK], random), hole: [], board: [], actions: [], snapshots: [],
      street: 'preflop', folded: stacks.map(() => false), acted: stacks.map(() => null), bets: stacks.map(() => 0), total: stacks.map(() => 0), last_raise: bigBlind, current: bigBlind,
      pending: [], done: false, result: null,
    });
    this.hole = stacks.map(() => [this.deck.pop(), this.deck.pop()]);
    const sb = stacks.length === 2 ? button : (button + 1) % stacks.length, bb = (sb + 1) % stacks.length;
    this.pay(sb, Math.min(smallBlind, stacks[sb])); this.pay(bb, Math.min(bigBlind, stacks[bb])); if (stacks.length === 2) this.current = Math.max(...this.bets);
    this.pending = this.order(bb + 1); this.advance();
  }
  get actor() { return this.done ? null : this.pending[0] ?? null; }
  get pot() { return this.total.reduce((a, b) => a + b, 0); }
  order(start) { return this.stacks.map((_, i) => (start + i) % this.stacks.length); }
  pay(p, amount) { this.stacks[p] -= amount; this.bets[p] += amount; this.total[p] += amount; }
  legal() {
    if (this.actor === null) return {};
    const p = this.actor, call = Math.min(this.stacks[p], Math.max(0, this.current - this.bets[p]));
    const max = this.stacks[p] + this.bets[p], min = this.current + this.last_raise;
    const canRaise = this.stacks.some((s, i) => i !== p && s > 0 && !this.folded[i]) && max > this.current &&
      (this.acted[p] === null || this.current - this.acted[p] >= this.last_raise);
    const actions = call ? ['fold', 'call'] : ['check'];
    if (canRaise) actions.push('raise');
    return { actions, call, raise_min: canRaise ? Math.min(min, max) : null, raise_max: canRaise ? max : null, full_raise_min: min };
  }
  validate(action, amount) {
    const legal = this.legal();
    if (!legal.actions?.includes(action)) throw Error('当前不可执行这个动作');
    if (action === 'raise' && (!Number.isSafeInteger(amount) || amount < legal.raise_min || amount > legal.raise_max)) {
      throw Error(`加注总额必须是 ${legal.raise_min}–${legal.raise_max} 的整数`);
    }
  }
  act({ action, amount = null, source = 'human', reason = '', ...meta }) {
    this.validate(action, amount);
    const p = this.actor;
    let paid = 0;
    if (action === 'call') paid = this.legal().call;
    if (action === 'raise') {
      paid = amount - this.bets[p];
      this.last_raise = Math.max(this.last_raise, amount - this.current); this.current = amount;
    }
    this.pay(p, paid);
    this.actions.push({ ...meta, player: p, street: this.street, action, amount: paid, to: this.bets[p], source, reason });
    if (action === 'fold') this.folded[p] = true;
    this.acted[p] = this.current;
    this.pending = action === 'raise' ? this.order(p + 1).filter(i => i !== p) : this.pending.slice(1);
    this.advance();
  }
  advance() {
    const live = this.stacks.map((_, p) => p).filter(p => !this.folded[p]);
    if (live.length === 1) { this.finish(live, 'fold'); return; }
    this.pending = this.pending.filter(p => !this.folded[p] && this.stacks[p] > 0 &&
      (live.some(i => i !== p && this.stacks[i] > 0) || this.bets[p] < this.current));
    if (this.pending.length) { this.snapshot(); return; }
    if (this.street === 'river') { this.finish(live, 'showdown'); return; }
    this.street = STREETS[STREETS.indexOf(this.street) + 1]; this.deck.pop();
    this.board.push(...Array.from({ length: this.street === 'flop' ? 3 : 1 }, () => this.deck.pop()));
    this.bets.fill(0); this.acted.fill(null); this.current = 0; this.last_raise = this.bb;
    this.pending = this.order(this.button + 1).filter(p => !this.folded[p] && this.stacks[p] > 0);
    if (this.pending.length < 2) this.pending = [];
    if (this.pending.length) this.snapshot(); else { this.snapshot(); this.advance(); }
  }
  finish(live, kind) {
    const refunds = this.stacks.map(() => 0), pots = [], winners = new Set();
    const ranks = kind === 'showdown' ? this.hole.map(h => rankHand([...h, ...this.board])) : null;
    let previous = 0;
    for (const level of [...new Set(this.total)].filter(n => n > 0).sort((a, b) => a - b)) {
      const contributors = this.total.map((n, p) => n >= level ? p : -1).filter(p => p >= 0);
      const amount = (level - previous) * contributors.length; previous = level;
      if (contributors.length === 1) { refunds[contributors[0]] += amount; this.stacks[contributors[0]] += amount; continue; }
      const eligible = contributors.filter(p => live.includes(p));
      // Uncontested pots go to the last live player, including dead money from folds.
      const candidates = eligible.length ? eligible : live;
      const best = ranks ? candidates.reduce((a, b) => compare(ranks[a], ranks[b]) >= 0 ? a : b) : candidates[0];
      const won = candidates.filter(p => !ranks || compare(ranks[p], ranks[best]) === 0);
      const previousPot = pots.at(-1);
      if (previousPot && previousPot.eligible.join() === candidates.join()) previousPot.amount += amount;
      else pots.push({ amount, eligible: candidates, winners: won });
    }
    for (const { amount, winners: won } of pots) {
      const order = this.order(this.button + 1).filter(p => won.includes(p));
      order.forEach((p, i) => { this.stacks[p] += Math.floor(amount / won.length) + (i < amount % won.length ? 1 : 0); winners.add(p); });
    }
    this.result = { winners: [...winners].sort((a, b) => a - b), kind, pot: pots.reduce((n, p) => n + p.amount, 0), pots, refunds,
      net: this.stacks.map((s, p) => s - this.starting[p]), hands: ranks ? ranks.map(r => HAND_NAMES[r[0]]) : null };
    this.total.fill(0); this.bets.fill(0); this.done = true; this.pending = []; this.snapshot();
  }
  view(player) {
    return { player, hole: [...this.hole[player]], board: [...this.board], street: this.street, button: this.button,
      players: this.stacks.length, folded: [...this.folded], total: [...this.total], big_blind: this.bb, stacks: [...this.stacks], bets: [...this.bets], pot: this.pot, legal: this.legal(),
      history: this.actions.map(({ player, street, action, amount, to }) => ({ player, street, action, amount, to })) };
  }
  snapshot() {
    this.snapshots.push({ street: this.street, board: [...this.board], stacks: [...this.stacks], bets: [...this.bets],
      folded: [...this.folded], total: [...this.total], pot: this.pot, actor: this.actor, legal: this.legal(), action_count: this.actions.length, done: this.done });
  }
  dump() { return structuredClone({ ...this }); }
  static restore(data) {
    const h = Object.assign(Object.create(Hand.prototype), structuredClone(data));
    h.folded ||= h.stacks.map((_, p) => h.actions.some(a => a.player === p && a.action === 'fold'));
    h.acted ||= h.stacks.map((_, p) => h.actions.filter(a => a.street === h.street && a.player === p).at(-1)?.to ?? null);
    return h;
  }
}
export function publicRecord(record) {
  const result = structuredClone(record), h = result.hand;
  delete h.deck;
  if (h.done && h.result?.kind === 'showdown') {
    h.result.best_cards = h.hole.map((hole, p) => {
      if (!h.result.winners.includes(p)) return [];
      const cards = [...h.board, ...hole], target = rankHand(cards);
      for (let a = 0; a < cards.length - 4; a++)
        for (let b = a + 1; b < cards.length - 3; b++)
          for (let c = b + 1; c < cards.length - 2; c++)
            for (let d = c + 1; d < cards.length - 1; d++)
              for (let e = d + 1; e < cards.length; e++) {
                const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
                if (compare(rankHand(five), target) === 0) return five;
              }
      return [];
    });
  }
  if (!h.done) {
    h.hole = h.hole.map((cards, p) => p === 0 ? cards : ['??', '??']);
    for (const a of h.actions) if (a.player !== 0) { a.reason = '对局结束后可见'; delete a.equity; }
  }
  return result;
}
export function recordFor(hand, profile, key, session, demo = false, playerTypes = ['human'], random = secureRandom, opponents = { [key]: profile }) {
  return { hand: hand.dump(), session, opponent: key, opponent_name: profile.name, provider: profile.provider,
    model: profile.model || 'baseline', strategy: profile.strategy, demo, seats: seatStrategies(opponents, key, playerTypes, hand.stacks.length, random) };
}

export function nextRecord(record) {
  if (!record.hand.done) throw Error('请先完成当前手牌');
  if (record.hand.stacks.some(s => s === 0)) throw Error('有玩家筹码已输光，请重新开桌');
  const h = record.hand;
  const hand = new Hand({ stack: h.stacks, smallBlind: h.sb, bigBlind: h.bb, button: (h.button + 1) % h.stacks.length });
  const { session, opponent, opponent_name, provider, model, strategy, demo, seats } = record;
  return { hand: hand.dump(), session, opponent, opponent_name, provider, model, strategy, demo, seats: structuredClone(seats) };
}
