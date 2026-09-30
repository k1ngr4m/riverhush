import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { Hand } from './engine.js';

const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
const member = (room, user) => room.seats.findIndex(s => s.id === user.id);
const active = room => room.hand && !room.hand.done;
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

// This projection is also used for history/export. Never send the stored hand directly.
export function roomHandView(data, seat) {
  const h = structuredClone(data);
  delete h.deck;
  const visible = p => p === seat || (h.done && h.result?.kind === 'showdown' && !h.folded[p]);
  h.hole = h.hole.map((cards, p) => visible(p) ? cards : ['??', '??']);
  if (h.result?.hands) h.result.hands = h.result.hands.map((name, p) => visible(p) ? name : null);
  return h;
}

export class Rooms {
  constructor(home) {
    const file = path.join(home, 'rooms.sqlite3');
    this.db = new DatabaseSync(file); fs.chmodSync(file, 0o600);
    this.db.exec(`PRAGMA busy_timeout=10000;
      CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, deadline INTEGER, record TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS room_deadline ON rooms(deadline);
      CREATE TABLE IF NOT EXISTS room_hands (id TEXT PRIMARY KEY, room TEXT NOT NULL, created TEXT NOT NULL, record TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS room_history ON room_hands(room, created);`);
    this.attempts = new Map();
    for (const row of this.db.prepare('SELECT record FROM rooms WHERE deadline IS NOT NULL').all()) {
      const room = JSON.parse(row.record);
      room.paused = true; room.deadline = null;
      room.seats.forEach(s => { s.ready = false; });
      this.save(room);
    }
  }
  get(code) {
    if (typeof code !== 'string' || !/^[A-F0-9]{8}$/.test(code)) fail('房间不存在', 404);
    const row = this.db.prepare('SELECT record FROM rooms WHERE code=?').get(code);
    if (!row) fail('房间不存在', 404);
    return JSON.parse(row.record);
  }
  save(room) {
    room.version++;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO rooms VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET deadline=excluded.deadline, record=excluded.record')
        .run(room.code, room.deadline, JSON.stringify(room));
      if (room.hand) this.db.prepare('INSERT INTO room_hands VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record')
        .run(room.hand.id, room.code, room.hand.created, JSON.stringify({ seats: room.seats, hand: room.hand }));
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  list(user) {
    // ponytail: scan small friend-room catalog; index memberships when room count warrants it.
    return this.db.prepare('SELECT record FROM rooms').all().map(r => JSON.parse(r.record))
      .filter(r => !r.closed && r.seats.some(s => s.id === user.id && !s.left))
      .map(r => ({ code: r.code, players: r.seats.length, active: Boolean(active(r)) }));
  }
  throttle(user, now) {
    for (const [id, entry] of this.attempts) if (entry.until <= now) this.attempts.delete(id);
    const entry = this.attempts.get(user.id) || { count: 0, until: now + 60000 };
    if (entry.count >= 10 || (!this.attempts.has(user.id) && this.attempts.size >= 4096)) fail('加入或创建过于频繁，请稍后再试', 429);
    entry.count++; this.attempts.set(user.id, entry);
  }
  view(room, user, now = Date.now()) {
    const seat = member(room, user);
    if (seat < 0) fail('你不是这个房间的成员', 403);
    return { ...room, seats: room.seats.map(({ username, ready, left }) => ({ username, ready, left })),
      host: room.seats.findIndex(s => s.id === room.host), you: seat, serverTime: now,
      hand: room.hand ? roomHandView(room.hand, seat) : null };
  }
  finishAction(room, hand, now) {
    room.hand = hand.dump();
    room.deadline = hand.done ? null : now + room.settings.seconds * 1000;
    if (hand.done) {
      room.seats.forEach(s => { s.ready = false; });
      room.closed = room.seats.every(s => s.left);
    }
    this.save(room);
  }
  tick(now = Date.now()) {
    for (const { code } of this.db.prepare('SELECT code FROM rooms WHERE deadline<=?').all(now)) {
      const room = this.get(code), hand = Hand.restore(room.hand);
      hand.act({ action: hand.legal().actions.includes('check') ? 'check' : 'fold', source: 'timeout' });
      this.finishAction(room, hand, now);
    }
  }
  command(user, command, body, now = Date.now()) {
    this.tick(now);
    if (command === 'create' || command === 'join') this.throttle(user, now);
    if (command === 'create') {
      if (this.list(user).length) fail('请先离开当前好友房');
      const settings = { maxPlayers: body.maxPlayers ?? 9, smallBlind: body.smallBlind ?? 10,
        bigBlind: body.bigBlind ?? 20, stack: body.stack ?? 2500, seconds: body.seconds ?? 60 };
      if (!integer(settings.maxPlayers, 2, 9) || !integer(settings.smallBlind, 1, 10000) ||
          !integer(settings.bigBlind, settings.smallBlind + 1, 20000) || !integer(settings.stack, settings.bigBlind, 20000000) ||
          !integer(settings.seconds, 10, 300)) fail('请检查人数、盲注、起始筹码和行动时限（10–300 秒）');
      let code;
      do { code = randomBytes(4).toString('hex').toUpperCase(); } while (this.db.prepare('SELECT 1 FROM rooms WHERE code=?').get(code));
      const room = { code, host: user.id, settings, seats: [{ id: user.id, username: user.username, ready: false, left: false }],
        hand: null, paused: false, closed: false, version: 0, deadline: null };
      this.save(room); return this.view(room, user, now);
    }
    const room = this.get(body.code), seat = member(room, user);
    if (command === 'join') {
      if (room.closed) fail('房间已关闭');
      if (this.list(user).some(r => r.code !== room.code)) fail('请先离开当前好友房');
      if (seat >= 0) {
        room.seats[seat].left = false;
      } else {
        if (room.hand) fail('本轮座位已固定，请等待房主重新开桌');
        if (room.seats.length >= room.settings.maxPlayers) fail('房间已满');
        room.seats.push({ id: user.id, username: user.username, ready: false, left: false });
        room.seats.forEach(s => { s.ready = false; });
      }
      this.save(room); return this.view(room, user, now);
    }
    if (seat < 0 || room.seats[seat].left) fail('你不是这个房间的在座玩家', 403);
    if (room.closed) fail('房间已关闭');
    if (body.version !== room.version) fail('牌桌已更新，请查看最新状态后重试', 409);
    const hostOnly = () => { if (user.id !== room.host) fail('只有房主可以操作', 403); };
    const everyoneReady = () => {
      if (room.seats.length < 2 || room.seats.some(s => !s.ready || s.left)) fail('至少两人且所有在座玩家准备后才能开始');
    };
    if (command === 'ready') {
      if (active(room) && !room.paused) fail('当前手牌进行中');
      if (typeof body.ready !== 'boolean') fail('准备状态无效');
      room.seats[seat].ready = body.ready;
    } else if (command === 'start') {
      hostOnly(); everyoneReady();
      if (active(room)) fail('当前手牌尚未结束');
      if (room.hand?.stacks.some(s => s === 0)) fail('有玩家输光，请重新开桌');
      const h = new Hand({ players: room.seats.length, stack: room.hand?.stacks || room.settings.stack,
        smallBlind: room.settings.smallBlind, bigBlind: room.settings.bigBlind,
        button: room.hand ? (room.hand.button + 1) % room.seats.length : 0 });
      room.paused = false; room.seats.forEach(s => { s.ready = false; });
      this.finishAction(room, h, now); return this.view(room, user, now);
    } else if (command === 'action') {
      if (!active(room) || room.paused || body.handId !== room.hand.id) fail('当前不能行动');
      const h = Hand.restore(room.hand);
      if (h.actor !== seat) fail('尚未轮到你行动', 403);
      h.act({ action: body.action, amount: body.amount ?? null });
      this.finishAction(room, h, now); return this.view(room, user, now);
    } else if (command === 'resume') {
      hostOnly();
      if (!active(room) || !room.paused) fail('牌桌未暂停');
      // Departed seats stay in the hand and use normal timeout actions after recovery.
      if (room.seats.some(s => !s.left && !s.ready)) fail('请等待所有仍在座玩家确认继续');
      room.paused = false; room.deadline = now + room.settings.seconds * 1000;
      room.seats.forEach(s => { s.ready = false; });
    } else if (command === 'reset') {
      hostOnly();
      if (active(room)) fail('请先完成当前手牌');
      room.hand = null; room.paused = false; room.deadline = null;
      room.seats = room.seats.filter(s => !s.left);
      room.seats.forEach(s => { s.ready = false; });
    } else if (command === 'leave') {
      room.seats[seat].left = true; room.seats[seat].ready = false;
      if (room.host === user.id) room.host = room.seats.find(s => !s.left)?.id || user.id;
      if (!room.hand) { room.seats.splice(seat, 1); room.seats.forEach(s => { s.ready = false; }); }
      if (!active(room)) room.closed = room.seats.every(s => s.left);
      if (active(room) && room.paused && room.seats.every(s => s.left)) {
        room.paused = false; room.deadline = now + room.settings.seconds * 1000;
      }
      this.save(room); return { left: true };
    } else fail('未知房间操作', 404);
    this.save(room); return this.view(room, user, now);
  }
  archives(user) {
    return this.db.prepare("SELECT DISTINCT room AS code FROM room_hands, json_each(record, '$.seats') AS seat WHERE json_extract(seat.value, '$.id')=?").all(user.id);
  }
  history(code, user) {
    this.get(code);
    return this.db.prepare('SELECT record FROM room_hands WHERE room=? ORDER BY created DESC').all(code)
      .map(row => JSON.parse(row.record)).filter(r => r.seats.some(s => s.id === user.id))
      .map(r => ({ seats: r.seats.map(s => s.username), hand: roomHandView(r.hand, r.seats.findIndex(s => s.id === user.id)) }));
  }
  close() { this.db.close(); }
}
