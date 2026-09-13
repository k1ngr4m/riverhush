import { randomInt, randomUUID } from 'node:crypto';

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
  constructor({ stack = 200, smallBlind = 1, bigBlind = 2, button = 0, random = secureRandom } = {}) {
    const stacks = Array.isArray(stack) ? [...stack] : [stack, stack];
    if (!Number.isSafeInteger(smallBlind) || !Number.isSafeInteger(bigBlind) || smallBlind <= 0 || smallBlind >= bigBlind ||
      stacks.length !== 2 || stacks.some(s => !Number.isSafeInteger(s) || s < bigBlind) || ![0, 1].includes(button)) {
      throw Error('筹码必须为整数，起始筹码至少一个大盲，且 0 < 小盲 < 大盲');
    }
    Object.assign(this, {
      id: randomUUID().replaceAll('-', ''), created: new Date().toISOString(), starting: [...stacks], stacks,
      sb: smallBlind, bb: bigBlind, button, deck: shuffle([...DECK], random), hole: [], board: [], actions: [], snapshots: [],
      street: 'preflop', bets: [0, 0], total: [0, 0], last_raise: bigBlind, current: bigBlind,
      pending: [button, 1 - button], done: false, result: null,
    });
    this.hole = [0, 1].map(() => [this.deck.pop(), this.deck.pop()]);
    this.pay(button, smallBlind); this.pay(1 - button, bigBlind); this.advance();
  }
  get actor() { return this.done ? null : this.pending[0] ?? null; }
  get pot() { return this.total[0] + this.total[1]; }
  pay(p, amount) { this.stacks[p] -= amount; this.bets[p] += amount; this.total[p] += amount; }
  legal() {
    if (this.actor === null) return {};
    const p = this.actor, call = Math.min(this.stacks[p], Math.max(0, this.current - this.bets[p]));
    const max = this.stacks[p] + this.bets[p], min = this.current + this.last_raise;
    const canRaise = this.stacks[1 - p] > 0 && max > this.current;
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
    if (action === 'fold') { this.finish([1 - p], 'fold'); return; }
    this.pending = action === 'raise' ? [1 - p] : this.pending.slice(1);
    this.advance();
  }
  advance() {
    this.pending = this.pending.filter(p => this.stacks[p] > 0 && (this.stacks[1 - p] > 0 || this.bets[p] < this.current));
    if (this.pending.length) { this.snapshot(); return; }
    if (this.street === 'river') {
      const cmp = compare(...this.hole.map(h => rankHand([...h, ...this.board])));
      this.finish(cmp === 0 ? [0, 1] : cmp > 0 ? [0] : [1], 'showdown'); return;
    }
    this.street = STREETS[STREETS.indexOf(this.street) + 1]; this.deck.pop();
    this.board.push(...Array.from({ length: this.street === 'flop' ? 3 : 1 }, () => this.deck.pop()));
    this.bets = [0, 0]; this.current = 0; this.last_raise = this.bb;
    if (this.stacks.every(s => s > 0)) { this.pending = [1 - this.button, this.button]; this.snapshot(); }
    else { this.snapshot(); this.advance(); }
  }
  finish(winners, kind) {
    const refunds = [0, 0], larger = this.total[0] > this.total[1] ? 0 : 1;
    const excess = Math.abs(this.total[0] - this.total[1]); refunds[larger] = excess;
    this.stacks[larger] += excess; this.total[larger] -= excess; this.bets[larger] = Math.max(0, this.bets[larger] - excess);
    const pot = this.pot;
    for (const p of winners) this.stacks[p] += Math.floor(pot / winners.length);
    if (pot % winners.length) this.stacks[[1 - this.button, this.button].find(p => winners.includes(p))]++;
    this.result = { winners, kind, pot, refunds, net: this.stacks.map((s, p) => s - this.starting[p]),
      hands: kind === 'showdown' ? this.hole.map(h => HAND_NAMES[rankHand([...h, ...this.board])[0]]) : null };
    this.total = [0, 0]; this.bets = [0, 0]; this.done = true; this.pending = []; this.snapshot();
  }
  view(player) {
    return { player, hole: [...this.hole[player]], board: [...this.board], street: this.street, button: this.button,
      big_blind: this.bb, stacks: [...this.stacks], bets: [...this.bets], pot: this.pot, legal: this.legal(),
      history: this.actions.map(({ player, street, action, amount, to }) => ({ player, street, action, amount, to })) };
  }
  snapshot() {
    this.snapshots.push({ street: this.street, board: [...this.board], stacks: [...this.stacks], bets: [...this.bets],
      pot: this.pot, actor: this.actor, legal: this.legal(), action_count: this.actions.length, done: this.done });
  }
  dump() { return structuredClone({ ...this }); }
  static restore(data) { return Object.assign(Object.create(Hand.prototype), structuredClone(data)); }
}
export function publicRecord(record) {
  const result = structuredClone(record), h = result.hand;
  delete h.deck;
  if (!h.done) {
    h.hole[1] = ['??', '??'];
    for (const a of h.actions) if (a.player === 1) { a.reason = '对局结束后可见'; delete a.equity; }
  }
  return result;
}
export function recordFor(hand, profile, key, session, demo = false) {
  return { hand: hand.dump(), session, opponent: key, opponent_name: profile.name, provider: profile.provider,
    model: profile.model || 'baseline', strategy: profile.strategy, demo };
}
