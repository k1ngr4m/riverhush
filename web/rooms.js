'use strict';
const $ = s => document.querySelector(s);
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const names = { fold: '弃牌', check: '过牌', call: '跟注', raise: '加注至' };
const streets = { preflop: '翻前', flop: '翻牌', turn: '转牌', river: '河牌' };
let room = null, busy = false, polling = false, offset = 0, lastActor = '', records = [], historyCode = null;
const cards = values => values.map(c => `<span class="room-card ${c === '??' ? 'back' : /[hd]/.test(c) ? 'red' : ''}">${c === '??' ? '♠' : escape(c[0] === 'T' ? '10' : c[0]) + ({s:'♠',h:'♥',d:'♦',c:'♣'}[c[1]] || '')}</span>`).join('');
function error(e) { $('#room-error').textContent = e.message; }
async function api(route, body) {
  const response = await fetch('/api/rooms' + route, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type':'application/json', 'X-Riverhush-Auth':'1' }, body: JSON.stringify(body) });
  if (response.status === 401) { location.assign('/rooms' + location.search); throw Error('请重新登录'); }
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '请求失败');
  return data;
}
function accept(data) {
  if (!room || room.code !== data.code) { $('#history').replaceChildren(); records = []; lastActor = ''; }
  historyCode = data.code; room = data; offset = data.serverTime - Date.now();
  history.replaceState(null, '', '/rooms?code=' + data.code);
  $('#connection').textContent = '已连接 · 每秒同步';
  render();
}
async function command(name, body = {}) {
  if (busy) return;
  busy = true; $('#room-error').textContent = ''; render();
  try {
    const data = await api('/' + name, { code: room?.code, version: room?.version, handId: room?.hand?.id, ...body });
    if (data.left) { room = null; history.replaceState(null, '', '/rooms'); await lobby(); }
    else accept(data);
  } catch (e) { error(e); }
  finally { busy = false; render(); }
}
async function lobby() {
  const data = await api(''); $('#username').textContent = data.username;
  $('#my-rooms').innerHTML = data.rooms.map(r => `<button class="secondary" data-open="${r.code}">回到房间 ${r.code} · ${r.players} 人</button>`).join('');
  $('#past-rooms').innerHTML = data.archives.map(r => `<button class="quiet" data-history="${r.code}">历史房间 ${r.code}</button>`).join('');
  $('#connection').textContent = '已连接';
  render(); return data;
}
function render() {
  $('#lobby').hidden = Boolean(room); $('#room').hidden = !room;
  $('#create-room button').disabled = busy; $('#join-room button').disabled = busy;
  $('#load-history').disabled = busy || !historyCode; $('#export-history').disabled = busy || !historyCode;
  if (!room) return;
  const h = room.hand, active = h && !h.done, mine = room.seats[room.you], host = room.host === room.you;
  const actor = active ? h.pending[0] : null, yourTurn = active && !room.paused && actor === room.you && !mine.left;
  const s = room.settings, allReady = room.seats.length >= 2 && room.seats.every(p => p.ready && !p.left);
  $('#room-title').textContent = '房间 ' + room.code;
  $('#room-settings').textContent = `${room.seats.length} / ${s.maxPlayers} 人 · 盲注 ${s.smallBlind}/${s.bigBlind} · 起始 ${s.stack} · 每次行动 ${s.seconds} 秒`;
  $('#invite-link').value = location.origin + '/rooms?code=' + room.code;
  $('#room-notice').textContent = room.closed ? '房间已关闭，可查看历史。' : room.paused ? '服务重启后牌局已暂停。所有仍在座玩家确认继续，再由房主恢复计时。' : !h ? '分享邀请链接，所有玩家准备后由房主开局。' : h.done ? '本手已结束。继续下一手前请重新准备；有人离开或输光时，请房主重新开桌。' : '座位已固定。超时能过牌则过牌，否则弃牌；离开页面不会暂停计时。';
  $('#seats').innerHTML = room.seats.map((p, i) => `<article class="room-seat ${i === room.you ? 'is-you' : ''} ${actor === i ? 'is-turn' : ''}"><h2>${escape(p.username)} ${i === room.you ? '· 你' : ''}</h2><p class="fine">座位 ${i+1}${i === room.host ? ' · 房主' : ''}${h?.button === i ? ' · 庄家' : ''} · ${p.left ? '已离席' : active ? h.folded[i] ? '已弃牌' : h.stacks[i] === 0 ? '已全押' : actor === i ? '行动中' : '等待' : p.ready ? '已准备' : '未准备'}</p><div class="cards">${cards(h?.hole[i] || ['??','??'])}</div><strong>${h ? h.stacks[i] : s.stack} 筹码</strong>${h ? `<p class="fine">本轮投入 ${h.bets[i]}</p>` : ''}</article>`).join('');
  $('#street').textContent = h ? streets[h.street] : 'WAITING';
  $('#pot').textContent = h ? `底池 ${h.done ? h.result.pot : h.total.reduce((a,b)=>a+b,0)}` : '等待玩家准备';
  $('#board').innerHTML = cards(h?.board || []);
  $('#turn').textContent = active ? room.paused ? '牌局暂停' : `轮到 ${room.seats[actor].username}${yourTurn ? '（你）' : ''} 行动` : h ? '本手结算完成' : '';
  $('#result').innerHTML = h?.done ? `<p>${h.result.winners.map(i => escape(room.seats[i].username)).join('、')} 获胜</p>` + h.result.pots.map((p,i)=>`<p class="fine">${i ? '边池 '+i : '主池'} ${p.amount} → ${p.winners.map(j=>escape(room.seats[j].username)).join('、')}</p>`).join('') + `<p>${h.result.net.map((n,i)=>`${escape(room.seats[i].username)} ${n>=0?'+':''}${n}`).join(' · ')}</p>` : '';
  $('#ready').hidden = Boolean(active && !room.paused) || mine.left || room.closed;
  $('#ready').textContent = mine.ready ? '取消准备' : room.paused ? '确认继续' : '准备';
  $('#start').hidden = !host || Boolean(active) || room.closed;
  $('#start').textContent = h ? '继续下一手' : '开始牌局';
  $('#start').disabled = busy || !allReady || Boolean(h?.stacks.some(v => v === 0));
  $('#resume').hidden = !host || !room.paused || room.closed;
  $('#resume').disabled = busy || room.seats.some(p => !p.left && !p.ready);
  $('#reset').hidden = !host || Boolean(active) || !h || room.closed;
  for (const id of ['ready','reset','leave-room']) $('#'+id).disabled = busy;
  $('#actions').hidden = !yourTurn;
  const legal = h?.snapshots.at(-1)?.legal || {};
  document.querySelectorAll('[data-action]').forEach(b => { b.disabled = busy || !yourTurn || !legal.actions?.includes(b.dataset.action); });
  $('#call').textContent = `跟注 ${legal.call || 0}`;
  $('#raise-form').hidden = !yourTurn || !legal.actions?.includes('raise');
  $('#raise-amount').min = legal.raise_min || 1; $('#raise-amount').max = legal.raise_max || 1;
  const key = h ? h.id + ':' + h.actions.length : '';
  if (key !== lastActor) { $('#raise-amount').value = legal.raise_min || ''; lastActor = key; }
  $('#raise-form button[type=submit]').disabled = busy; $('#all-in').disabled = busy;
  $('#action-log').innerHTML = h ? actionLog(h, room.seats.map(p => p.username)) : '<p class="fine">等待发牌</p>';
  countdown();
}
function actionLog(h, seats, count = h.actions.length) {
  return h.actions.slice(0,count).map(a => `<p>${escape(seats[a.player])} · ${streets[a.street]} · ${names[a.action]}${a.action === 'raise' ? ' '+a.to : a.amount ? ' '+a.amount : ''}${a.source === 'timeout' ? '（超时）' : ''}</p>`).join('');
}
function countdown() {
  $('#countdown').textContent = room?.deadline && !room.paused ? `剩余 ${Math.max(0,Math.ceil((room.deadline-Date.now()-offset)/1000))} 秒` : '';
}
async function poll() {
  if (!room || busy || polling || document.hidden) return;
  polling = true; const code = room.code;
  try {
    const data = await api('/state?code=' + code);
    if (room?.code === code && !busy && data.version >= room.version) accept(data);
  } catch (e) { $('#connection').textContent = '连接中断 · 自动重试'; error(e); }
  finally { polling = false; }
}
$('#create-room').onsubmit = e => { e.preventDefault(); command('create', Object.fromEntries([...new FormData(e.currentTarget)].map(([k,v])=>[k,Number(v)]))); };
$('#join-room').onsubmit = e => { e.preventDefault(); command('join', { code: $('#room-code').value.trim().toUpperCase() }); };
$('#my-rooms').onclick = async e => { if (e.target.dataset.open) { try { accept(await api('/state?code='+e.target.dataset.open)); } catch (err) { error(err); } } };
$('#past-rooms').onclick = async e => { if (e.target.dataset.history) { historyCode = e.target.dataset.history; render(); try { await loadHistory(); $('#history').scrollIntoView({block:'start'}); } catch(err) { error(err); } } };
$('#ready').onclick = () => command('ready', { ready: !room.seats[room.you].ready });
$('#start').onclick = () => command('start'); $('#resume').onclick = () => command('resume');
$('#reset').onclick = () => { if (confirm('重新开桌将重置筹码、移除已离席座位，历史记录保留。继续吗？')) command('reset'); };
$('#leave-room').onclick = () => { if (confirm('离开房间？进行中的手牌会保留座位，并按时限自动过牌或弃牌。')) command('leave'); };
document.querySelectorAll('[data-action]').forEach(b => { b.onclick = () => command('action', { action:b.dataset.action }); });
$('#raise-form').onsubmit = e => { e.preventDefault(); command('action', { action:'raise', amount:Number($('#raise-amount').value) }); };
$('#all-in').onclick = () => { $('#raise-amount').value = $('#raise-amount').max; };
$('#copy-invite').onclick = async () => {
  const input = $('#invite-link'); input.select();
  try { await navigator.clipboard.writeText(input.value); $('#copy-invite').textContent = '已复制'; }
  catch { $('#copy-invite').textContent = '请复制下方选中的链接'; }
};
async function loadHistory() {
  records = await api('/history?code=' + historyCode);
  $('#history').innerHTML = records.length ? records.map((r,i)=>`<details class="room-history-item"><summary>${escape(new Date(r.hand.created).toLocaleString())} · ${r.hand.done ? '已结束' : '进行中'} · ${r.seats.length} 人</summary><label>逐步回放<input type="range" min="0" max="${r.hand.snapshots.length-1}" value="0" data-replay="${i}"></label><div id="replay-${i}"></div></details>`).join('') : '<p>暂无记录</p>';
  records.forEach((_,i) => replay(i,0));
}
function replay(i, step) {
  const {hand:h,seats} = records[i], s = h.snapshots[step];
  $('#replay-'+i).innerHTML = `<p>${streets[s.street]} · 底池 ${s.pot} · ${step+1}/${h.snapshots.length}</p><div class="cards">${cards(s.board)}</div>` + seats.map((name,p)=>`<p>${escape(name)} · 筹码 ${s.stacks[p]} ${s.folded[p] ? '· 已弃牌' : ''}</p><div class="cards">${cards(h.hole[p])}</div>`).join('') + actionLog(h,seats,s.action_count);
}
$('#history').oninput = e => { if (e.target.dataset.replay !== undefined) replay(Number(e.target.dataset.replay),Number(e.target.value)); };
$('#load-history').onclick = () => loadHistory().catch(error);
$('#export-history').onclick = async () => {
  try {
    const data = await api('/history?code='+historyCode), url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)], {type:'application/json'}));
    const a = document.createElement('a'); a.href = url; a.download = 'riverhush-room-'+historyCode+'.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch (e) { error(e); }
};
document.addEventListener('visibilitychange', poll); window.addEventListener('online', poll);
setInterval(poll,1000); setInterval(countdown,250);
(async () => {
  try {
    const data = await lobby(), code = new URLSearchParams(location.search).get('code')?.toUpperCase();
    if (code) {
      $('#room-code').value = code;
      if (data.rooms.some(r => r.code === code)) accept(await api('/state?code='+encodeURIComponent(code)));
    } else if (data.rooms.length === 1) accept(await api('/state?code='+data.rooms[0].code));
  } catch(e) { error(e); }
})();
