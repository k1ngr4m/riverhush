import fs from 'node:fs';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { Hand } from './engine.js';

const cardText = cards => cards.map(c => c === '??' ? '[??]' : `[${c[0]}${{s:'♠',h:'♥',d:'♦',c:'♣'}[c[1]]}]`).join(' ') || '等待发牌';
const help = 'ready 准备 / unready 取消准备 / start 房主开局 / resume 恢复暂停牌局\nf 弃牌 / x 过牌 / c 跟注 / r 数额 加注至 / a 全押\nstatus 刷新 / history 历史 / export 文件名 导出\nreset yes 重新开桌（重置筹码）/ leave yes 离开房间 / q 断开并保留座位';

export async function playRoom(options, target, parseAction, setCleanup) {
  const url = new URL(options.server || process.env.RIVERHUSH_SERVER || process.env.RIVERHUSH_PUBLIC_ORIGIN || 'http://127.0.0.1:7006');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw Error('--server 须为 HTTP/HTTPS 来源地址，例如 http://49.235.23.27:7006');
  }
  const base = url.origin, terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  let muted = false, cookie = '', room = null, timer, busy = false, syncing = false, connected = true, ended = false, offset = 0, lastPrompt = '';
  // A muted output stream keeps readline editing/backspace but never echoes the password.
  const output = new Writable({ write(chunk, encoding, done) { if (!muted) process.stdout.write(chunk, encoding); done(); } });
  output.isTTY = terminal; output.columns = process.stdout.columns;
  const rl = readline.createInterface({ input: process.stdin, output, terminal, historySize: 0 });
  const lines = rl[Symbol.asyncIterator]();
  const print = text => {
    lastPrompt = '';
    if (terminal) { readline.clearLine(process.stdout, 0); readline.cursorTo(process.stdout, 0); }
    console.log(stripVTControlCharacters(String(text)));
  };
  const ask = async (prompt, secret = false) => {
    process.stdout.write(prompt); muted = secret;
    try { const { value, done } = await lines.next(); return done ? null : value; }
    finally { muted = false; if (secret && terminal) process.stdout.write('\n'); }
  };
  const close = () => {
    if (ended) return;
    ended = true; clearInterval(timer); rl.close();
    if (room) print(`已断开；房间 ${room.code} 的座位保留，行动计时继续。\n重新连接：riverhush room ${room.code} --server ${base} --user ${options.user || room.seats[room.you].username}`);
  };
  setCleanup(close);
  rl.on('SIGINT', () => process.emit('SIGINT'));
  const request = async (route, body) => {
    let response;
    try {
      response = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', redirect: 'error',
        headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type':'application/json', 'X-Riverhush-Auth':'1', Origin:base }) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    } catch { throw Error('无法连接好友房服务器，请检查网络和 --server 地址'); }
    let data;
    try { data = await response.json(); } catch { throw Error('服务器未返回有效的 Riverhush 数据'); }
    if (!response.ok) throw Object.assign(Error(data.error || `请求失败 HTTP ${response.status}`), { status: response.status });
    const session = response.headers.get('set-cookie')?.match(/(?:^|,\s*)riverhush_session=([^;]+)/)?.[1];
    if (session) cookie = `riverhush_session=${session}`;
    return data;
  };
  const prompt = () => {
    if (terminal && !ended && !busy) {
      const remaining = room?.deadline ? Math.max(0, Math.ceil((room.deadline - Date.now() - offset) / 1000)) : null;
      const value = (remaining === null ? '' : `[剩余 ${remaining} 秒] `) + '房间 > ';
      if (value === lastPrompt) return;
      lastPrompt = value; readline.clearLine(process.stdout, 0); readline.cursorTo(process.stdout, 0);
      rl.setPrompt(value); rl.prompt(true);
    }
  };
  const show = () => {
    const h = room.hand, actor = h && !h.done ? h.pending[0] : null;
    const remaining = room.deadline ? Math.max(0,Math.ceil((room.deadline-Date.now()-offset)/1000)) : null;
    const text = [`\n房间 ${room.code} · ${room.seats.length}/${room.settings.maxPlayers} 人 · 盲注 ${room.settings.smallBlind}/${room.settings.bigBlind} · 每次行动 ${room.settings.seconds} 秒`,
      `邀请：${base}/rooms?code=${room.code}`];
    room.seats.forEach((s,i) => text.push(`${i+1}. ${s.username}${i===room.you?'（你）':''}${i===room.host?' · 房主':''} · ${s.left?'已离席':room.paused?s.ready?'已确认继续':'等待确认继续':h&&!h.done?h.folded[i]?'已弃牌':actor===i?'行动中':'等待':s.ready?'已准备':'未准备'} · ${h?h.stacks[i]:room.settings.stack} 筹码${h?' · '+cardText(h.hole[i]):''}`));
    if (room.closed) text.push('房间已关闭。');
    else if (room.paused) text.push('服务重启后牌局已暂停：所有仍在座玩家 ready，再由房主 resume。');
    else if (!h || h.done) text.push('所有人 ready 后，房主 start 开始下一手；有人离开或输光时使用 reset yes。');
    if (h) {
      text.push(`公共牌 ${cardText(h.board)} · ${h.street} · 底池 ${h.done?h.result.pot:h.total.reduce((a,b)=>a+b,0)}`);
      const last = h.actions.at(-1);
      if (last) text.push(`最近行动：${room.seats[last.player].username} ${last.action}${last.action==='raise'?' '+last.to:last.amount?' '+last.amount:''}${last.source==='timeout'?'（超时）':''}`);
      if (h.done) {
        text.push('本手已结束：'+h.result.net.map((n,i)=>`${room.seats[i].username} ${n>=0?'+':''}${n}`).join(' / '));
        h.result.pots.forEach((p,i)=>text.push(`${i?'边池 '+i:'主池'} ${p.amount} → ${p.winners.map(j=>room.seats[j].username).join('、')}`));
      } else if (!room.paused) {
        text.push(`轮到 ${room.seats[actor].username}${actor===room.you?'（你）':''} · 剩余 ${remaining} 秒`);
        if (actor===room.you) {
          const legal = Hand.restore(h).legal();
          text.push(`可用 ${legal.actions.join(' / ')} · 待跟注 ${legal.call}`);
          if (legal.actions.includes('raise')) text.push(`r 数额：本轮加注至 ${legal.raise_min}–${legal.raise_max} 筹码`);
        }
      }
    }
    print(text.join('\n')); prompt();
  };
  const accept = (data, force = false) => {
    if (ended || (room && data.version < room.version)) return;
    const changed = !room || data.version !== room.version;
    if (terminal && rl.line && room && (room.hand?.id !== data.hand?.id || room.hand?.actions.length !== data.hand?.actions.length)) {
      rl.write(null, {ctrl:true,name:'u'}); print('牌局已更新，已清空未提交的输入。');
    }
    offset = data.serverTime - Date.now(); room = data;
    if (changed || force) show();
  };
  const sync = async (force = false) => {
    if (syncing || ended || !room) return;
    syncing = true;
    try {
      const data = await request('/api/rooms/state?code='+room.code);
      if (!ended) { if (!connected) print('连接已恢复。'); connected = true; accept(data,force); }
    } catch (e) {
      if (ended) return;
      if (e.status === 401 || e.status === 403 || e.status === 404) { print(e.message); close(); }
      else { if (connected) print(e.message+'；每秒尝试恢复，服务器计时继续。'); connected = false; }
    } finally { syncing = false; prompt(); }
  };
  try {
    print(`好友房服务器：${base}\n使用网页账号登录；${options.register?'本次创建新账号。':'密码不会保存到本地。'}`);
    const username = options.user || await ask('用户名 > ');
    if (username === null) return;
    const password = await ask('密码（不回显）> ', true);
    if (password === null) return;
    await request('/api/auth/'+(options.register?'register':'login'), { username, password });
    print('登录成功。');
    if (!target) {
      const current = await request('/api/rooms');
      target = current.rooms[0]?.code || await ask('输入房间码，或 create 创建房间 > ');
      if (target === null) return;
    }
    target = target.trim();
    if (target === 'create') {
      const body = {};
      for (const [flag,key] of [['players','maxPlayers'],['seconds','seconds'],['small-blind','smallBlind'],['big-blind','bigBlind'],['stack','stack']]) {
        if (options[flag] !== undefined) {
          if (!/^\d+$/.test(options[flag]) || !Number.isSafeInteger(Number(options[flag]))) throw Error(`--${flag} 须为整数`);
          body[key] = Number(options[flag]);
        }
      }
      accept(await request('/api/rooms/create',body));
    } else {
      const code = target.toUpperCase();
      if (!/^[A-F0-9]{8}$/.test(code)) throw Error('房间码须为 8 位字母 A–F 或数字');
      accept(await request('/api/rooms/join',{code}));
    }
    print(help); prompt();
    timer = setInterval(() => { if (!busy) void sync(); }, 1000);
    for await (const line of lines) {
      if (ended) break;
      const input = line.trim(), [command] = input.split(/\s+/);
      if (input === 'q') break;
      if (!input || input === 'help') { print(help); prompt(); continue; }
      if (input === 'status') { await sync(true); continue; }
      busy = true;
      try {
        if (input === 'history' || command === 'export') {
          const records = await request('/api/rooms/history?code='+room.code);
          if (command === 'export') {
            const file = input.slice('export'.length).trim();
            if (!file) throw Error('用法：export 文件名.json');
            fs.writeFileSync(file,JSON.stringify(records,null,2)+'\n',{flag:'wx',mode:0o600}); print('已导出：'+file);
          } else {
            print(records.length ? records.map(r=>`${r.hand.id} · ${r.hand.created} · ${r.hand.done?'已结束':'进行中'}\n${r.seats.map((name,i)=>`${name} ${cardText(r.hand.hole[i])}`).join(' / ')}\n公共牌 ${cardText(r.hand.board)}\n${r.hand.actions.map(a=>`${r.seats[a.player]} ${a.street} ${a.action} ${a.action==='raise'?a.to:a.amount}${a.source==='timeout'?'（超时）':''}`).join('\n')}`).join('\n\n') : '暂无记录');
          }
          continue;
        }
        if (!connected) throw Error('请等待连接恢复，再重新输入操作');
        let operation, body = {code:room.code,version:room.version,handId:room.hand?.id};
        if (input === 'ready' || input === 'unready') { operation='ready'; body.ready=input==='ready'; }
        else if (input === 'start' || input === 'resume') operation=input;
        else if (input === 'reset yes' || input === 'leave yes') operation=command;
        else if (command === 'reset' || command === 'leave') throw Error(`确认请完整输入 ${command} yes`);
        else {
          if (!room.hand || room.hand.done || room.paused || room.hand.pending[0] !== room.you) throw Error('当前不是你的行动回合');
          operation='action'; Object.assign(body,parseAction(input,Hand.restore(room.hand)));
        }
        let data;
        try { data = await request('/api/rooms/'+operation,body); }
        catch (e) { if (!e.status) print('操作结果未确认，请刷新检查；不会自动重复提交。'); throw e; }
        if (data.left) { print('已离开房间。'); room=null; break; }
        accept(data);
        if (operation === 'reset') print('重新开桌完成。');
      } catch (e) {
        print('错误：'+(e.code==='EEXIST'?'文件已存在，未覆盖。':e.message));
        if (e.status===401) break;
        await sync(true);
      } finally { busy=false; prompt(); }
    }
  } finally {
    close();
    if (cookie) { try { await request('/api/auth/logout',{}); } catch { /* Disconnection does not relinquish a seat. */ } }
    setCleanup(()=>{});
  }
}
