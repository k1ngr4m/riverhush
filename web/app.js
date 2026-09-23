'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const escape = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const streetName = {preflop:'翻前',flop:'翻牌',turn:'转牌',river:'河牌'};
const actionName = {fold:'弃牌',check:'过牌',call:'跟注',raise:'加注'};
const suitName = {s:'spades',h:'hearts',d:'diamonds',c:'clubs'};
const suits = {s:'♠',h:'♥',d:'♦',c:'♣'};
let strategyPresets = {}, draftPlayerTypes = null;
let hands = [], config = {}, token = '', current = null, step = 0, source = 'real', timer = null, page = 'play';
let selectVersion = 0, analysisVersion = 0, rangeData = [], noteDirty = false;
let selectedProvider = null, providerDirty = false, availableModels = [], catalogLoading = false;
let jevDirty = false;
let editingModel = null, settingsDirty = false, settingsSaving = false;
let live = null, liveBusy = false, liveSending = false, liveLoaded = false, livePoll = null;
const num = (n) => Number(n).toLocaleString('zh-CN',{maximumFractionDigits:1});
const signed = (n) => (n > 0 ? '+' : '') + num(n);
const pct = (n) => (n * 100).toFixed(1) + '%';
const cardHTML = (c, mini=false, winning=false) => c === '??' ? '<span class="card back" aria-label="隐藏手牌">r.</span>' : `<span class="${mini?'mini-card':'card'} ${suitName[c[1]]}${winning?' winning-card':''}" aria-label="${escape(c[0])}${suits[c[1]]}${winning?' · 获胜最佳五张牌':''}">${escape(c[0])}${mini ? suits[c[1]] : `<span class="suit">${suits[c[1]]}</span>`}</span>`;
const position = (p, button, n=2) => { const d=(p-button+n)%n; return n===2?(d===0?'BTN / SB':'BB'):d===0?'BTN':d===1?'SB':d===2?'BB':d===n-1?'CO':d===n-2?'HJ':d===n-3?'LJ':d===3?'UTG':'UTG+'+(d-3); };
const seatTypeLabel = (record,p) => record?.seats?.[p]?.label || record?.opponent_name || '默认对手';
function renderPlayerTypes(count,active,waiting){
  const defaults=config.player_types||['human'];
  if(draftPlayerTypes===null)draftPlayerTypes=defaults==='random'?['human',...Array(8).fill('random')]:[...defaults];
  const types=active?live.seats?.map(s=>s.opponent?s.requested_type||s.opponent:'profile')||['human']:draftPlayerTypes;
  const options=[['profile','使用默认对手'],['random','随机已配置对手'],...Object.entries(config.opponents||{}).map(([id,p])=>[id,p.name+' · '+id])];
  $('#play-player-types').innerHTML='<p class="fine">座位 1 · 你（真人）</p>'+Array.from({length:count-1},(_,i)=>{
    const p=i+1,value=types[p]||'profile';
    return `<label class="seat-type-row" for="play-type-${p}"><span>AI ${p}</span><select id="play-type-${p}" data-seat="${p}" ${active||waiting?'disabled':''}>${options.map(([id,label])=>`<option value="${escape(id)}" ${id===value?'selected':''}>${escape(label)}</option>`).join('')}</select></label>`;
  }).join('');
  $('#play-random-types').disabled=Boolean(active)||waiting;
}
const tableOpponents = record => record?.seats?.some(s=>s.opponent)?[...new Set(record.seats.slice(1).map(s=>s.label))].join(' / '):record?.opponent_name||'';
const seatName = p => p===0?'你':'AI '+p;
const potResults = h => (h.result?.pots||[]).map((p,i)=>`${i?'边池 '+i:'主池'} ${num(p.amount/h.bb)} BB → ${p.winners.map(seatName).join('、')}`).join(' · ');
const winningCards = (h,p,done=h?.done) => done ? (p===undefined?h?.result?.best_cards?.flat():h?.result?.best_cards?.[p])||[] : [];
function settlementHTML(h,reveal=true){
  return `<div class="settlement-heading"><b>本手结算 · ${h.result.kind==='showdown'?'摊牌':'弃牌结束'}</b><span>你的净收益 <strong class="${h.result.net[0]<0?'negative':'positive'}">${signed(h.result.net[0]/h.bb)} BB</strong></span></div>`+
    h.result.winners.map(p=>`<div class="settlement-winner"><div><b>${seatName(p)} 获胜</b><span>${escape(h.result.hands?.[p]||'其他玩家弃牌')} · 净收益 ${signed(h.result.net[p]/h.bb)} BB</span></div>${reveal||p===0?`<div class="mini-cards" aria-label="获胜最佳五张牌">${winningCards(h,p).map(c=>cardHTML(c,true)).join('')}</div>`:''}</div>`).join('')+
    `<div class="fine">${escape(potResults(h))}</div>`;
}
function renderOpponents(prefix,h,s,reveal){
  const multi=h&&h.stacks.length>2, roster=$(prefix?'#play-opponents':'#opponents');
  roster.hidden=!multi;$(prefix?'#play-table':'#replay-table').className='table-scene'+(multi?' multiplayer':'');
  if(!multi)return;
  const folded=s.folded||h.stacks.map((_,p)=>h.actions.slice(0,s.action_count).some(a=>a.player===p&&a.action==='fold'));
  roster.innerHTML=h.hole.slice(1).map((hole,i)=>{const p=i+1;return `<div class="opponent-seat ${s.actor===p?'acting':''} ${folded[p]?'folded':''}"><div class="seat-meta"><b>AI ${p}</b><span class="position">${position(p,h.button,h.stacks.length)}</span></div><div class="seat-type-label">${escape(seatTypeLabel(prefix?live:current,p))}</div><div class="cards">${(reveal?hole:['??','??']).map(c=>cardHTML(c,false,winningCards(h,p,s.done).includes(c))).join('')}</div><div class="stack">${num(s.stacks[p]/h.bb)} BB</div><small>${folded[p]?'已弃牌':s.done?'已结束':s.stacks[p]===0?'ALL-IN':s.actor===p?'正在行动':'本轮 '+num(s.bets[p]/h.bb)+' BB'}</small></div>`;}).join('');
}
function error(message) { $('#error').textContent = message; $('#error').hidden = !message; }
async function api(url, body) {
  const options = body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json','X-Poker-Token':token},body:JSON.stringify(body)};
  const res = await fetch(url,options);
  const data = await res.json();
  if (res.status === 401) { window.location.replace('/auth'); throw Error('登录已过期'); }
  if (!res.ok) throw Error(data.error || '本地服务请求失败');
  return data;
}
function renderPlay(){
  const h=live?.hand, s=h?.snapshots.at(-1), active=h&&!h.done, waiting=liveBusy||liveSending;
  const selected=active?live.opponent:$('#play-opponent').value||config.default_opponent;
  $('#play-opponent').innerHTML=Object.entries(config.opponents||{}).map(([id,p])=>`<option value="${escape(id)}">${escape(p.name)}${id===config.default_opponent?' · 默认':''}</option>`).join('');
  $('#play-opponent').value=Object.hasOwn(config.opponents||{},selected)?selected:config.default_opponent;
  $('#play-opponent').disabled=Boolean(active)||waiting;
  const count=active?h.stacks.length:Number($('#play-players').value||config.players||2);
  $('#play-players').value=count;$('#play-players').disabled=Boolean(active)||waiting;
  for(const [id,value] of [['small-blind',active?h.sb:config.small_blind],['big-blind',active?h.bb:config.big_blind],['starting-stack',active?h.starting[0]:config.stack_bb*config.big_blind]]){
    const input=$('#play-'+id);
    if(active||!input.value)input.value=value;
    input.disabled=Boolean(active)||waiting;
  }
  renderPlayerTypes(count,active,waiting);
  renderOpponents(true,h,s,Boolean(h?.done));
  $('#play-strategy').textContent=active?live.strategy:config.opponents?.[$('#play-opponent').value]?.strategy||'';
  $('#play-rules').textContent=`${count} 人无限注 · 小盲 / 大盲 ${num($('#play-small-blind').value)} / ${num($('#play-big-blind').value)} · 起始资金 ${num($('#play-starting-stack').value)} 筹码 · 筹码连续累积（设置仅用于重新开桌） · 无抽水 · 自动存档`;
  $('#play-number').textContent=h?'HAND #'+h.id.slice(0,8).toUpperCase():'YOUR NEXT HAND';
  $('#play-match').textContent=h?h.stacks.length+' 人桌 · '+tableOpponents(live):'选好对手，开始一手牌。';
  $('#play-street').textContent=h?(h.done?'已结束':streetName[h.street]):'等待发牌';
  $('#play-villain-name').textContent=live?seatTypeLabel(live,1):'模型对手';
  $('#play-villain-position').textContent=position(1,h?.button||0,h?.stacks.length||2);
  $('#play-hero-position').textContent=position(0,h?.button||0,h?.stacks.length||2)+(h?.folded?.[0]?' · 已弃牌':'');
  $('#play-villain-cards').innerHTML=(h?.hole[1]||['??','??']).map(c=>cardHTML(c,false,winningCards(h,1).includes(c))).join('');
  $('#play-hero-cards').innerHTML=(h?.hole[0]||['??','??']).map(c=>cardHTML(c,false,winningCards(h,0).includes(c))).join('');
  $('#play-villain-stack').textContent=h?num(h.stacks[1]/h.bb)+' BB':'— BB';
  $('#play-hero-stack').textContent=h?num(h.stacks[0]/h.bb)+' BB':'— BB';
  $('#play-pot').textContent=h?num((h.done?h.result.pot:s.pot)/h.bb)+' BB':'0 BB';
  $('#play-board').innerHTML=(h?.board||[]).map(c=>cardHTML(c,false,winningCards(h,undefined).includes(c))).join('')+'<span class="card placeholder" aria-label="尚未发出"></span>'.repeat(5-(h?.board.length||0));
  $('#play-caption').textContent=h?(h.done?h.result.winners.map(p=>seatName(p)+'获胜'+(h.result.hands?.[p]?' · '+h.result.hands[p]:'')).join(' / '):`你已投入 ${num(h.bets[0]/h.bb)} BB · 对手 ${num(h.bets.slice(1).reduce((a,b)=>a+b,0)/h.bb)} BB`):'准备就绪，即可发牌';
  $('#play-turn').textContent=waiting?'模型处理中…':active?(s.actor===0?'轮到你行动':'等待继续'):h?.done?'已结算':'READY';
  $('#play-status').textContent=live?.paused?'对局已暂存到服务器，可以关闭页面；下次点击「继续当前对局」。':waiting?'正在处理行动，模型可能需要一些时间…':active?(s.actor===0?'轮到你了。选择下面的动作。':'点击「继续当前对局」让模型行动。'):h?(h.stacks.some(s=>s===0)?'有玩家筹码已输光，请重新开桌。':'本手结束，下一手继承当前筹码；重新开桌才会重置。'):'选择对手，点击「开始对局」。';
  $('#play-start').hidden=Boolean(active);$('#play-start').disabled=waiting||!liveLoaded;
  $('#play-start').textContent=h?'继续下一手（继承筹码）':'开始对局';
  if(h?.done&&h.stacks.some(s=>s===0))$('#play-start').disabled=true;
  $('#play-new-session').hidden=!h?.done;$('#play-new-session').disabled=waiting||!liveLoaded;
  $('#play-save').hidden=!active||Boolean(live?.paused);$('#play-save').disabled=waiting;
  $('#play-resume').hidden=!active||(!live?.paused&&s.actor===0);$('#play-resume').disabled=waiting;
  $('#play-sync').disabled=liveSending;
  $('#play-actions').hidden=!active||s.actor!==0||Boolean(live?.paused);
  const legal=active?s.legal:{};
  $$('[data-play-action]').forEach(b=>b.disabled=waiting||!legal.actions?.includes(b.dataset.playAction));
  $('#play-call').textContent=legal.call?'跟注 '+num(legal.call/h.bb)+' BB':'跟注';
  $('#play-raise-form').hidden=!legal.actions?.includes('raise');
  $('#play-amount').min=legal.raise_min||1;$('#play-amount').max=legal.raise_max||1;
  if(!waiting)$('#play-amount').value=legal.raise_min||1;
  $$('#play-raise-form input, #play-raise-form button').forEach(e=>e.disabled=waiting);
  $('#play-raise-label').textContent=`加注至（筹码，1 BB = ${h?.bb||config.big_blind} 筹码）`;
  $('#play-raise-hint').textContent=legal.raise_min?`本轮总额 ${legal.raise_min}–${legal.raise_max} 筹码，包含本轮已投入筹码。`:'';
  $('#play-result').hidden=!h?.done;
  $('#play-result-text').innerHTML=h?.done?settlementHTML(h):'';
  $('#play-review').disabled=waiting;
  $('#play-history').innerHTML=h?.actions.length?h.actions.map(a=>`<div class="action-row"><span class="action-avatar">${seatName(a.player)}</span><span>${streetName[a.street]} · ${actionName[a.action]}${a.source==='fallback'?'<small class="fallback">（备用）</small>':''}</span><span class="amount">${a.amount?num((a.action==='raise'?a.to:a.amount)/h.bb)+' BB':''}</span></div>`).join(''):'<p class="fine">发牌后显示行动记录</p>';
}
async function refreshPlay(){
  clearTimeout(livePoll);
  const state=await api('/api/play');live=state.record;liveBusy=state.busy;liveLoaded=true;renderPlay();
  if(liveBusy&&!liveSending)livePoll=setTimeout(()=>refreshPlay().catch(e=>$('#play-error').textContent=e.message),1500);
}
async function playRequest(command,extra={}){
  if(liveSending||liveBusy||!liveLoaded)return;
  const body={id:live?.hand.id,version:live?.hand.actions.length,previous_id:live?.hand.id||null,opponent:$('#play-opponent').value,small_blind:Number($('#play-small-blind').value),big_blind:Number($('#play-big-blind').value),starting_stack:Number($('#play-starting-stack').value),players:Number($('#play-players').value),player_types:Array.from({length:Number($('#play-players').value)},(_,p)=>p===0?'human':draftPlayerTypes?.[p]||'profile'),...extra};
  liveSending=true;clearTimeout(livePoll);$('#play-error').textContent='';renderPlay();
  try{const state=await api('/api/play/'+command,body);live=state.record;liveBusy=state.busy;}
  catch(e){$('#play-error').textContent=e.message;try{await refreshPlay();}catch{$('#play-error').textContent=e.message+'；请检查本地服务后刷新。';}}
  finally{liveSending=false;renderPlay();if(liveBusy)livePoll=setTimeout(()=>refreshPlay().catch(e=>$('#play-error').textContent=e.message),1500);}
}
$('#play-start').onclick=()=>playRequest('start');
$('#play-new-session').onclick=()=>playRequest('start',{new_session:true});
$('#play-save').onclick=()=>playRequest('save');
for(const id of ['small-blind','big-blind','starting-stack'])$('#play-'+id).onchange=renderPlay;
$('#play-resume').onclick=()=>playRequest('resume');
$('#play-opponent').onchange=renderPlay;
$('#play-players').onchange=renderPlay;
$('#play-player-types').onchange=e=>{if(e.target.dataset.seat){draftPlayerTypes[Number(e.target.dataset.seat)]=e.target.value;}};
$('#play-random-types').onclick=()=>{draftPlayerTypes=['human',...Array(8).fill('random')];renderPlay();};
$('#play-sync').onclick=()=>refreshPlay().then(()=>$('#play-error').textContent='').catch(e=>$('#play-error').textContent=e.message);
$('#play-allin').onclick=()=>$('#play-amount').value=$('#play-amount').max;
$('#play-raise-form').onsubmit=e=>{e.preventDefault();playRequest('action',{action:'raise',amount:Number($('#play-amount').value)});};
$('#play-review').onclick=safely(async()=>{
  if(!live?.hand.done)return;
  const id=live.hand.id;source='real';$('#search').value='';$('#filter').value='all';
  await navigate('replay');await selectHand(id);
});
function sourceHands() { return hands.filter(h => h.demo === (source === 'demo')); }
function stats() {
  const rows = sourceHands().filter(h=>h.done), count=rows.length;
  const net = rows.reduce((n,h)=>n+h.result.net[0]/h.bb,0);
  const vpip = count ? rows.filter(h=>h.vpip).length/count : 0;
  const pfr = count ? rows.filter(h=>h.pfr).length/count : 0;
  const values = [
    ['完成手数',num(count),'手',source==='demo'?'仅演示数据，不计入个人战绩':'每手自动存档，随时回来复盘'],
    ['累计净收益',signed(net),'BB',`盈利 ${rows.filter(h=>h.result.net[0]>0).length} 手 · 亏损 ${rows.filter(h=>h.result.net[0]<0).length} 手`,net],
    ['百手盈利',count?signed(net/count*100):'—','bb/100',count<100?'样本不足 100 手，波动较大':'按所有已完成手牌统计',net],
    ['主动入池率',count?pct(vpip):'—','',`翻前加注率 ${count?pct(pfr):'—'}`]
  ];
  $('#stats').innerHTML = values.map(([label,value,unit,sub,n])=>`<div class="stat"><div class="stat-label">${label}</div><div class="stat-value ${n>0?'positive':n<0?'negative':''}">${value}<small>${unit}</small></div><div class="stat-sub">${sub}</div></div>`).join('');
  $('#nav-count').textContent = hands.filter(h=>!h.demo).length;
  $('#data-description').textContent = source==='demo'?'演示数据 · 自动对打生成，仅供熟悉复盘流程':'你的本地牌库 · CLI 结束后点击刷新同步';
  $$('[data-source]').forEach(b=>{b.classList.toggle('active',b.dataset.source===source);b.setAttribute('aria-pressed',b.dataset.source===source);});
}
function filteredHands() {
  const query = $('#search').value.toLowerCase().trim(), filter = $('#filter').value;
  return sourceHands().filter(h=>{
    const net = h.result?.net[0] || 0;
    return (!query || `${h.id} ${h.hole.join(' ')} ${h.hole.map(c=>c[0]).join('')} ${h.opponent_name} ${h.model}`.toLowerCase().includes(query)) &&
      (filter==='all'||filter==='win'&&net>0||filter==='loss'&&net<0||filter==='star'&&h.bookmarked||filter==='unfinished'&&!h.done);
  });
}
function listHands() {
  const rows=filteredHands();
  $('#hand-count').textContent=rows.length+' 手';
  $('#hands').innerHTML=rows.length?rows.map(h=>{
    const net=h.result?h.result.net[0]/h.bb:0;
    return `<button class="hand-row ${current?.hand.id===h.id?'selected':''}" data-hand="${h.id}" aria-pressed="${current?.hand.id===h.id}"><div class="hand-row-top"><span class="mini-cards">${h.hole.map(c=>cardHTML(c,true)).join('')}</span><span class="net ${net>0?'positive':net<0?'negative':''}">${h.done?signed(net)+' BB':'待续局'}</span></div><div class="hand-row-bottom"><span>${h.players||2} 人 · ${position(0,h.button,h.players||2)} · ${escape(h.opponent_name).slice(0,40)}</span><span>${h.bookmarked?'★ ':''}${h.id.slice(0,4)}</span></div><div class="hand-row-board">${h.board.length?h.board.map(c=>escape(c[0])+suits[c[1]]).join(' '):'PREFLOP'}</div></button>`;
  }).join(''):'<div class="list-empty">没有匹配的手牌<br>完成对局后刷新，或调整筛选条件</div>';
}
function stopPlay() { if(timer)clearInterval(timer);timer=null;$('#autoplay').textContent='播放'; }
async function saveNote() {
  if(!current)return;
  const record=current, text=$('#note').value;
  $('#note-status').textContent='保存中…';
  await api('/api/note',{id:record.hand.id,note:text,bookmarked:record.bookmarked});
  record.note=text;
  if(current===record){noteDirty=$('#note').value!==text;$('#note-status').textContent=noteDirty?'有未保存的修改':'已保存到本地';}
}
async function selectHand(id) {
  if(noteDirty)await saveNote();
  const version=++selectVersion;
  const record=await api('/api/hand?id='+encodeURIComponent(id));
  if(version!==selectVersion)return;
  stopPlay();current=record;step=0;noteDirty=false;
  $('#note').value=current.note||'';$('#note-status').textContent='';$('#reveal').checked=false;
  $('#replay-empty').hidden=true;$('#replay-content').hidden=false;
  renderStep();listHands();
}
function clearHand() {
  ++selectVersion; ++analysisVersion; current=null;stopPlay();
  $('#replay-empty').hidden=false;$('#replay-content').hidden=true;$('#analyze').disabled=true;
  $('#analysis-context').innerHTML='';$('#analysis-output').innerHTML='<p class="fine">选择一手牌，回到行动前分析。</p>';
  $('#actions').innerHTML='<p class="muted">选择一手牌查看行动</p>';
}
function renderStep() {
  if(!current)return;
  ++analysisVersion;
  const h=current.hand,s=h.snapshots[step];
  renderOpponents(false,h,s,h.done&&$('#reveal').checked);
  $('#hand-number').textContent=`HAND #${h.id.slice(0,8).toUpperCase()} · ${current.demo?'DEMO':'LOCAL'}`;
  $('#match-name').textContent=`${h.stacks.length} 人桌 · ${tableOpponents(current)} · ${new Date(h.created).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}`;
  $('#bookmark').textContent=current.bookmarked?'★ 已收藏':'☆ 收藏';
  $('#bookmark').setAttribute('aria-pressed',current.bookmarked);
  $('#street-tabs').innerHTML=Object.entries(streetName).map(([street,name])=>{
    const index=h.snapshots.findIndex(s=>s.street===street);
    return `<button data-step="${index}" ${index<0?'disabled':''} class="${s.street===street?'active':''}">${name}</button>`;
  }).join('');
  $('#villain-name').textContent=seatTypeLabel(current,1);
  $('#villain-position').textContent=position(1,h.button,h.stacks.length);
  $('#hero-position').textContent=position(0,h.button,h.stacks.length)+(s.folded?.[0]?' · 已弃牌':'');
  $('#hero-cards').innerHTML=h.hole[0].map(c=>cardHTML(c,false,winningCards(h,0,s.done).includes(c))).join('');
  $('#reveal').disabled=!h.done;
  $('#villain-cards').innerHTML=(h.done&&$('#reveal').checked?h.hole[1]:['??','??']).map(c=>cardHTML(c,false,winningCards(h,1,s.done).includes(c))).join('');
  $('#hero-stack').textContent=num(s.stacks[0]/h.bb)+' BB';
  $('#villain-stack').textContent=num(s.stacks[1]/h.bb)+' BB';
  $('#board').innerHTML=s.board.map(c=>cardHTML(c,false,winningCards(h,undefined,s.done).includes(c))).join('')+'<span class="card placeholder" aria-label="尚未发出"></span>'.repeat(5-s.board.length);
  $('#pot').textContent=num((s.done?h.result.pot:s.pot)/h.bb)+' BB';
  $('#table-caption').textContent=s.done?`本手结束 · 你的净收益 ${signed(h.result.net[0]/h.bb)} BB`:`你已投入 ${num(s.bets[0]/h.bb)} BB · 对手 ${num(s.bets.slice(1).reduce((a,b)=>a+b,0)/h.bb)} BB`;
  $('#replay-pots').hidden=!s.done;$('#replay-pots').innerHTML=s.done?settlementHTML(h,$('#reveal').checked):'';
  $('#turn-badge').textContent=s.done?'HAND COMPLETE':s.actor===null?'ALL-IN RUNOUT':s.actor===0?'轮到你行动':seatName(s.actor)+' 行动';
  $('#step').max=h.snapshots.length-1;$('#step').value=step;
  $('#step-label').textContent=`${step+1} / ${h.snapshots.length}`;
  $('#prev').disabled=step===0;$('#next').disabled=step===h.snapshots.length-1;
  const actor=seatName(s.actor)+(s.actor>0?' · '+seatTypeLabel(current,s.actor):'');
  $('#analysis-context').innerHTML=`<div class="analysis-context"><div class="context-row"><span>当前阶段</span><b>${streetName[s.street]}</b></div><div class="context-row"><span>行动玩家</span><b>${s.actor===null?'无待决策':escape(actor)}</b></div><div class="context-row"><span>待跟注</span><b>${num((s.legal.call||0)/h.bb)} BB</b></div></div>`;
  $('#analyze').disabled=!h.done||s.actor===null;
  $('#analyze').textContent='分析此节点';
  $('#analysis-output').innerHTML=`<p class="fine">${!h.done?'对局进行中，结束后解锁分析。':'均匀随机范围权益 + 底池赔率。<br>启发式建议，非 GTO 求解器。'}</p>`;
  let street='';
  $('#actions').innerHTML=h.actions.map((a,i)=>{
    const index=h.snapshots.findIndex(s=>s.action_count===i&&s.actor===a.player&&!s.done);
    const title=a.street!==street?`<div class="action-street">${streetName[a.street]} / ${a.street.toUpperCase()}</div>`:'';street=a.street;
    return title+`<button class="action-row ${s.action_count===i&&s.actor===a.player?'selected':''}" data-step="${index}" ${index<0?'disabled':''}><span class="action-avatar">${seatName(a.player)}</span><span>${actionName[a.action]}${a.source==='fallback'?'<small class="fallback"> 备用</small>':''}</span><span class="amount">${a.action==='raise'?num(a.to/h.bb):a.amount?num(a.amount/h.bb):''}${a.amount?' BB':''}</span></button>`;
  }).join('')||'<p class="fine">尚无行动记录</p>';
}
function setStep(value) { if(!current)return;step=Math.max(0,Math.min(Number(value),current.hand.snapshots.length-1));renderStep(); }
function togglePlay(){
  if(timer){stopPlay();return;}
  if(!current)return;
  if(step===current.hand.snapshots.length-1)setStep(0);
  $('#autoplay').textContent='暂停';
  timer=setInterval(()=>{if(step>=current.hand.snapshots.length-1){stopPlay();return;}setStep(step+1);},1300);
}
async function analyze() {
  if(!current)return;
  const version=++analysisVersion, record=current, index=step;
  $('#analyze').disabled=true;$('#analyze').textContent='正在模拟 1,000 次…';
  try {
    const data=await api(`/api/review?id=${record.hand.id}&step=${index}`);
    if(version!==analysisVersion)return;
    const event=record.hand.actions[record.hand.snapshots[index].action_count];
    $('#analysis-output').innerHTML=`<div class="analysis-metrics"><div><span>估算摊牌权益</span><b>${pct(data.equity)}</b></div><div><span>跟注所需权益</span><b>${pct(data.pot_odds)}</b></div></div><div class="recommendation">参考动作：${actionName[data.action]}${data.amount?'至 '+num(data.amount/record.hand.bb)+' BB':''}</div><p class="analysis-reason">SPR ${num(data.spr)} · ${escape(data.reason)}</p>${event?.player>0?`<details><summary class="fine">${event.source==='llm'?'模型决策摘要':'本地策略摘要'}${event.source==='fallback'?'（备用接管）':''}</summary><p class="analysis-reason">${escape(event.error||'')} ${escape(event.reason)}</p></details>`:''}<p class="fine">${escape(data.summary)}</p>`;
  } catch(e){if(version===analysisVersion)error(e.message);}
  finally {if(version===analysisVersion){$('#analyze').disabled=false;$('#analyze').textContent='重新分析';}}
}
function syncModelSelection(model){
  const models=config.providers?.[$('#model-provider').value]?.models||[];
  $('#model-selection').innerHTML=models.map(id=>`<option value="${escape(id)}">${escape(id)}</option>`).join('');
  $('#model-selection').value=models.includes(model)?model:models[0]||'';
}
$('#model-provider').onchange=()=>{syncModelSelection();$('#model-form').oninput();};
function renderProviders(){
  $('#provider-workspace').hidden=!config.providers;
  if(!config.providers)return;
  if(selectedProvider&&!config.providers[selectedProvider])selectedProvider=null;
  const p=config.providers[selectedProvider];
  $('#provider-list').innerHTML=Object.entries(config.providers).map(([id,p])=>`<button class="provider-item ${id===selectedProvider?'selected':''}" data-provider="${escape(id)}" aria-pressed="${id===selectedProvider}"><b>${escape(p.name)}</b><small>${p.models.length} 个模型</small></button>`).join('')||'<p class="provider-empty">暂无供应商<br>点击新增，配置你的模型服务。</p>';
  $('#provider-title').textContent=p?'供应商配置':'新增供应商';
  $('#provider-name').value=p?.name||'';$('#provider-url').value=p?.base_url||'';$('#provider-key').value=p?.api_key||'';
  $('#delete-provider').disabled=!p;
  $('#fetch-models').disabled=!p;$('#manual-model').disabled=!p;
  $('#add-model').disabled=!Object.values(config.providers).some(p=>p.models.length);
  $('#manual-model-form').hidden=true;
  $('#model-catalog').hidden=true;availableModels=[];providerDirty=false;
  $('#provider-status').textContent='';$('#catalog-status').textContent='';
  renderProviderModels();
}
function renderProviderModels(){
  const p=config.providers?.[selectedProvider], query=$('#provider-model-search').value.trim().toLowerCase();
  $('#provider-model-list').innerHTML=p?(p.models.filter(id=>id.toLowerCase().includes(query)).map(id=>`<div class="provider-model-row"><code>${escape(id)}</code><button class="quiet" data-remove-provider-model="${escape(id)}">移除</button></div>`).join('')||'<p class="provider-empty">暂无匹配模型，可获取列表或手动添加。</p>'):'<p class="provider-empty">请先保存供应商配置</p>';
  $('#model-catalog-list').innerHTML=availableModels.filter(id=>id.toLowerCase().includes(query)).map(id=>`<div class="provider-model-row"><code>${escape(id)}</code><button class="secondary" data-select-provider-model="${escape(id)}" ${p?.models.includes(id)?'disabled':''}>${p?.models.includes(id)?'已添加':'添加'}</button></div>`).join('')||'<p class="provider-empty">没有匹配的模型</p>';
}
function canChangeSettings(){
  if(settingsSaving||catalogLoading)return false;
  if(settingsDirty||providerDirty||jevDirty){$('#settings-status').textContent='请先保存或取消当前修改。';return false;}
  return true;
}
function selectProvider(id){
  if(!canChangeSettings())return;
  selectedProvider=id;renderProviders();
}
async function saveProviderChange(next){
  settingsSaving=true;
  for(const el of $$('#provider-workspace button, #provider-workspace input'))el.disabled=true;
  try{config=(await api('/api/config',next)).config;renderSettings();}
  finally{settingsSaving=false;for(const el of $$('#provider-workspace button, #provider-workspace input'))el.disabled=false;$('#delete-provider').disabled=!config.providers[selectedProvider];$('#fetch-models').disabled=!config.providers[selectedProvider];$('#manual-model').disabled=!config.providers[selectedProvider];renderProviderModels();}
}
$('#add-provider').onclick=()=>selectProvider(null);
$('#cancel-provider').onclick=()=>{if(!settingsSaving&&!catalogLoading)renderProviders();};
$('#provider-form').oninput=()=>{providerDirty=true;$('#provider-status').textContent='有未保存的修改';};
$('#provider-form').onsubmit=async e=>{
  e.preventDefault();if(settingsSaving||catalogLoading)return;
  if(settingsDirty||jevDirty){$('#provider-status').textContent='请先保存或取消其他配置修改。';return;}
  const id=selectedProvider||Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join(''), previous=selectedProvider;
  const p={name:$('#provider-name').value.trim(),base_url:$('#provider-url').value.trim().replace(/\/+$/,''),api_key:$('#provider-key').value.trim(),models:config.providers[id]?.models||[]};
  try{selectedProvider=id;await saveProviderChange({...config,providers:{...config.providers,[id]:p}});$('#provider-status').textContent='供应商已保存，可以选择模型。';}
  catch(e){selectedProvider=previous;$('#provider-status').textContent='未保存：'+e.message;}
};
$('#delete-provider').onclick=async()=>{
  if(!canChangeSettings()||!selectedProvider)return;
  const next=structuredClone(config);delete next.providers[selectedProvider];
  try{await saveProviderChange(next);$('#provider-status').textContent='供应商已删除。';}catch(e){$('#provider-status').textContent=e.message;}
};
$('#provider-model-search').oninput=renderProviderModels;
$('#fetch-models').onclick=async()=>{
  if(!canChangeSettings()||!selectedProvider)return;
  const id=selectedProvider;catalogLoading=true;$('#fetch-models').disabled=true;$('#catalog-status').textContent='正在获取模型列表…';
  try{const data=await api('/api/providers/'+encodeURIComponent(id)+'/models');availableModels=data.models;$('#model-catalog').hidden=false;renderProviderModels();$('#catalog-status').textContent=`已获取 ${data.models.length} 个模型，请选择需要的模型。`;}
  catch(e){$('#catalog-status').textContent='获取失败：'+e.message+'。可以手动添加模型 ID。';}
  finally{catalogLoading=false;$('#fetch-models').disabled=false;}
};
$('#manual-model').onclick=()=>{if(canChangeSettings()){$('#manual-model-form').hidden=false;$('#manual-model-id').value='';$('#manual-model-id').focus();}};
$('#cancel-manual-model').onclick=()=>{if(!settingsSaving)$('#manual-model-form').hidden=true;};
async function changeProviderModel(model,remove=false){
  if(!canChangeSettings()||!selectedProvider)return;
  const next=structuredClone(config), models=next.providers[selectedProvider].models;
  if(!model.trim())throw Error('模型 ID 不能为空');
  if(remove)next.providers[selectedProvider].models=models.filter(id=>id!==model);
  else if(models.includes(model))throw Error('模型已经添加');
  else models.push(model);
  const catalog=availableModels, catalogVisible=!$('#model-catalog').hidden;
  await saveProviderChange(next);
  availableModels=catalog;$('#model-catalog').hidden=!catalogVisible;renderProviderModels();
  $('#catalog-status').textContent=remove?'模型已移除。':'模型已保存，可在下方添加对手并选择此模型。';
}
$('#manual-model-form').onsubmit=async e=>{e.preventDefault();try{await changeProviderModel($('#manual-model-id').value.trim());}catch(e){$('#catalog-status').textContent=e.message;}};
function renderJev(){
  const p=config.jev;
  $('#jev-enabled').checked=Boolean(p);$('#jev-fields').disabled=!p;
  $('#jev-url').value=p?.base_url||'https://api.typesafe.ai/v1';
  $('#jev-model').value=p?.model||'jev-latest';$('#jev-key').value=p?.api_key||'';
  $('#jev-timeout').value=p?.timeout_seconds||30;jevDirty=false;
}
$('#jev-form').oninput=()=>{jevDirty=true;$('#jev-status').textContent='有未保存的修改';};
$('#jev-enabled').onchange=()=>{$('#jev-fields').disabled=!$('#jev-enabled').checked;$('#jev-form').oninput();};
$('#cancel-jev').onclick=()=>{if(!settingsSaving){renderJev();$('#jev-status').textContent='已取消';}};
$('#jev-form').onsubmit=async e=>{
  e.preventDefault();if(settingsSaving||catalogLoading)return;
  const status=$('#jev-status');
  if(settingsDirty||providerDirty){status.textContent='请先保存或取消其他配置修改。';return;}
  const jev=$('#jev-enabled').checked?{
    base_url:$('#jev-url').value.trim().replace(/\/+$/,''),model:$('#jev-model').value.trim(),
    api_key:$('#jev-key').value.trim(),api_key_env:config.providers?'':config.jev?.api_key_env||'',timeout_seconds:Number($('#jev-timeout').value),
  }:null;
  settingsSaving=true;status.textContent='保存中…';
  for(const el of $$('#jev-form input, #jev-form button'))el.disabled=true;
  try{config=(await api('/api/config',{...config,jev})).config;jevDirty=false;renderSettings();status.textContent='已保存，下次启动 CLI 时生效。';}
  catch(e){status.textContent='未保存：'+e.message;}
  finally{settingsSaving=false;for(const el of $$('#jev-form input, #jev-form button'))el.disabled=false;$('#jev-fields').disabled=!$('#jev-enabled').checked;}
};
function renderSettings(){
  settingsDirty=false;
  $('#cli-language').value=config.language||'zh';
  renderProviders();
  if(!jevDirty)renderJev();
  $('#model-panel').hidden=true;
  $('#advanced-config').hidden=false;
  $('#config-editor').value=JSON.stringify(config,null,2);
  $('#model-cards').innerHTML=Object.entries(config.opponents).map(([key,p])=>`<article class="panel model-card"><span class="tag">${config.default_opponent===key?'默认对手':p.provider==='baseline'?'离线可用':'LLM 对手'}</span><h2>${escape(p.name)}</h2><code>${escape(p.model||'本地平衡启发式')} / ${escape(key)}</code><p>${escape(p.strategy)}</p><div class="heading-actions"><button class="secondary" data-edit-model="${escape(key)}">配置对手</button><button class="quiet" data-delete-model="${escape(key)}" aria-label="删除对手 ${escape(p.name)}">删除对手</button></div></article>`).join('');
  renderPlay();
}
$('#cli-language').onchange=async()=>{
  const select=$('#cli-language'), status=$('#cli-language-status');
  if(!canChangeSettings()){select.value=config.language;status.textContent='请先完成保存或取消当前修改，再切换语言。';return;}
  settingsSaving=true;select.disabled=true;status.textContent='保存中…';
  try{
    config=(await api('/api/config',{...config,language:select.value})).config;
    renderSettings();status.textContent='已保存，下次启动 CLI 时生效。';
  }catch(e){select.value=config.language;status.textContent='未保存：'+e.message;}
  finally{settingsSaving=false;select.disabled=false;}
};
async function deleteModel(key){
  if(!canChangeSettings()||!Object.hasOwn(config.opponents,key))return;
  const status=$('#settings-status'), remaining=Object.keys(config.opponents).filter(id=>id!==key);
  if(!remaining.length){status.textContent='至少需要保留一个对手。';return;}
  const name=config.opponents[key].name, replacement=remaining[0];
  const message=`删除对手「${name}」？历史对局会保留。`+(config.default_opponent===key?`默认对手将改为「${config.opponents[replacement].name}」。`:'')+'引用它的座位将改为使用默认对手。';
  if(!window.confirm(message))return;
  settingsSaving=true;
  try{
    const {record}=await api('/api/play');
    if(record&&!record.hand.done&&(record.opponent===key||record.seats?.some(seat=>seat.opponent===key)))throw Error('未完成的对局正在使用此对手，请先完成对局再删除。');
    const next=structuredClone(config);
    delete next.opponents[key];
    if(next.default_opponent===key)next.default_opponent=replacement;
    if(Array.isArray(next.player_types))next.player_types=next.player_types.map((id,i)=>i>0&&id===key?'profile':id);
    config=(await api('/api/config',next)).config;
    if(draftPlayerTypes)draftPlayerTypes=draftPlayerTypes.map((id,i)=>i>0&&id===key?'profile':id);
    renderSettings();status.textContent=`已删除对手「${name}」。`;
  }catch(e){status.textContent='未删除：'+e.message;}
  finally{settingsSaving=false;}
}
function editModel(key=null){
  if(settingsSaving)return;
  if(settingsDirty||providerDirty||jevDirty){$('#settings-status').textContent='请先保存当前修改，或取消模型编辑后再切换。';return;}
  editingModel=key;
  const p=key===null ? {name:'',provider:'openai-compatible',base_url:'https://api.deepseek.com',model:'',api_key_env:'',timeout_seconds:30,parameters:{max_tokens:800},strategy:strategyPresets.gto[1]} : config.opponents[key];
  $('#model-form').reset();
  const baseline=p.provider==='baseline';
  const account=Boolean(config.providers);
  if(key===null&&account&&!Object.values(config.providers).some(p=>p.models.length)){ $('#settings-status').textContent='请先保存供应商并添加模型。';return; }
  $('#model-url-label').hidden=account;$('#model-url').disabled=account;
  $('#model-text-label').hidden=account;$('#model-model').disabled=account;
  $('#model-provider-label').hidden=!account;$('#model-selection-label').hidden=!account;
  $('#model-provider').disabled=!account;$('#model-selection').disabled=!account;$('#model-selection').required=account;
  if(account){
    $('#model-provider').innerHTML=Object.entries(config.providers).map(([id,p])=>`<option value="${escape(id)}">${escape(p.name)}</option>`).join('');
    $('#model-provider').value=p.provider_id||(config.providers[selectedProvider]?.models.length?selectedProvider:null)||Object.keys(config.providers).find(id=>config.providers[id].models.length)||'';
    syncModelSelection(p.model);
  }
  for(const [field,value] of Object.entries({id:key||'',name:p.name,url:p.base_url||'',model:p.model||'','key-env':p.api_key_env||'',timeout:p.timeout_seconds||30,strategy:p.strategy,parameters:JSON.stringify(p.parameters||{},null,2)})) $('#model-'+field).value=value;
  $('#model-id').readOnly=key!==null;
  $('#model-default').checked=config.default_opponent===key;
  $('#model-default').disabled=config.default_opponent===key;
  $('#connection-fields').hidden=baseline;$('#connection-fields').disabled=baseline;
  $('#model-strategy').readOnly=baseline;
  $('#strategy-preset').innerHTML='<option value="custom">自定义策略</option>'+Object.entries(strategyPresets).map(([id,[name]])=>`<option value="${id}">${name}</option>`).join('');
  $('#strategy-preset').disabled=baseline;
  syncStrategyPreset();
  $('#model-advanced').hidden=baseline;$('#model-advanced').open=false;
  $('#model-title').textContent=key===null?'添加对手':'配置 '+p.name;
  $('#model-status').textContent='';$('#settings-status').textContent='';
  $('#advanced-config').hidden=true;$('#model-panel').hidden=false;
  $('#model-panel').scrollIntoView({block:'start'});
  $(key===null?'#model-id':'#model-name').focus({preventScroll:true});
}
function syncStrategyPreset(){
  const id=Object.keys(strategyPresets).find(id=>strategyPresets[id][1]===$('#model-strategy').value)||'custom';
  $('#strategy-preset').value=id;
  $('#strategy-help').textContent=$('#model-strategy').readOnly?'本地陪练使用固定启发式，无法应用 LLM 策略预设。':id==='custom'?'自由编辑打法；选择预设会替换下方文字，保存后用于新对局。':strategyPresets[id][2];
}
$('#strategy-preset').onchange=()=>{
  if($('#strategy-preset').disabled)return;
  const preset=strategyPresets[$('#strategy-preset').value];
  if(preset){$('#model-strategy').value=preset[1];syncStrategyPreset();}
  else $('#strategy-help').textContent='自由编辑当前打法，保存后用于新对局。';
  $('#model-form').oninput();
};
$('#model-strategy').oninput=syncStrategyPreset;
$('#add-model').onclick=()=>editModel();
$('#cancel-model').onclick=()=>{if(!settingsSaving){if(providerDirty||jevDirty){settingsDirty=false;$('#model-panel').hidden=true;$('#advanced-config').hidden=false;}else renderSettings();$('#settings-status').textContent='已取消，配置未修改。';}};
$('#model-form').oninput=()=>{settingsDirty=true;$('#model-status').textContent='有未保存的修改';};
$('#config-editor').oninput=()=>{settingsDirty=true;$('#config-status').textContent='有未保存的修改';};
$('#model-form').onsubmit=async e=>{
  e.preventDefault();if(settingsSaving)return;
  if(providerDirty||jevDirty){$('#model-status').textContent='请先保存或取消其他配置修改。';return;}
  const status=$('#model-status');status.className='';status.textContent='保存中…';
  try {
    const value=id=>$('#model-'+id).value.trim(), id=value('id');
    if(editingModel===null&&Object.hasOwn(config.opponents,id))throw Error('这个对手标识已经存在，请换一个标识。');
    const p=editingModel===null?{provider:'openai-compatible'}:structuredClone(config.opponents[editingModel]);
    p.name=value('name');p.strategy=value('strategy');
    if(p.provider!=='baseline'){
      Object.assign(p,{timeout_seconds:Number(value('timeout')),parameters:JSON.parse(value('parameters'))});
      if(config.providers)Object.assign(p,{provider_id:$('#model-provider').value,model:$('#model-selection').value});
      else Object.assign(p,{base_url:value('url'),model:value('model'),api_key_env:''});
    }
    const next={...config,opponents:{...config.opponents,[id]:p},default_opponent:$('#model-default').checked?id:config.default_opponent};
    settingsSaving=true;$('#save-model').disabled=true;$('#cancel-model').disabled=true;
    // Keep the submitted form stable until the local write completes.
    for(const fieldset of $$('#model-form fieldset'))fieldset.disabled=true;
    $('#model-parameters').disabled=true;
    config=(await api('/api/config',next)).config;renderSettings();
    $('#settings-status').textContent=`已保存「${p.name}」。网页和账号 CLI 新对局将使用此配置。`;
  }catch(e){status.textContent='未保存：'+e.message;status.className='negative';}
  finally{
    settingsSaving=false;$('#save-model').disabled=false;$('#cancel-model').disabled=false;
    for(const fieldset of $$('#model-form fieldset'))fieldset.disabled=false;
    $('#connection-fields').disabled=$('#connection-fields').hidden;$('#model-parameters').disabled=false;
  }
};
async function loadRange(){
  if(!rangeData.length)rangeData=await api('/api/range');
  $('#range').innerHTML=rangeData.map(c=>`<button class="range-cell range-${Math.min(4,Math.floor(c.raise*5))}" data-range="${c.label}" title="${c.label}：加注 ${pct(c.raise)} / 跟入 ${pct(c.call)} / 弃牌 ${pct(c.fold)}">${c.label}</button>`).join('');
  selectRange('AKs');calculate();
}
function selectRange(label){
  const c=rangeData.find(c=>c.label===label);if(!c)return;
  $('#range-hand').textContent=c.label;
  $('#range-mix').innerHTML=[['加注',c.raise],['跟入',c.call],['弃牌',c.fold]].map(([label,w])=>`<div class="mix-row"><span>${label}</span><b class="mono">${pct(w)}</b></div>`).join('');
  $$('[data-range]').forEach(b=>{b.classList.toggle('selected',b.dataset.range===label);b.setAttribute('aria-pressed',b.dataset.range===label);});
}
function calculate(){
  const p=Number($('#calc-pot').value),c=Number($('#calc-call').value);
  $('#calc-result').innerHTML=Number.isFinite(p)&&Number.isFinite(c)&&p>0&&c>=0?`${pct(c/(p+c))}<small>跟注所需的最低权益</small>`:'<small>请输入正数底池和非负跟注额</small>';
}
async function navigate(next){
  stopPlay();page=next;
  $$('.page').forEach(p=>p.hidden=p.id!=='page-'+next);
  $$('[data-page]').forEach(b=>{b.classList.toggle('active',b.dataset.page===next);b.setAttribute('aria-current',b.dataset.page===next?'page':'false');});
  $('#breadcrumb').textContent={play:'开始对局',replay:'对局复盘',study:'策略学习',settings:'模型与策略'}[next];
  if(next==='play')await refreshPlay();
  if(next==='replay')await refresh();
  if(next==='study')await loadRange();
}
async function refresh(){
  if(noteDirty)await saveNote();
  hands=await api('/api/hands');stats();listHands();
  if(current&&hands.some(h=>h.id===current.hand.id))await selectHand(current.hand.id);
  else if(filteredHands().length)await selectHand(filteredHands()[0].id);
  else clearHand();
  error('');
}
function safely(fn){return async(...args)=>{try{await fn(...args);}catch(e){error(e.message);}};}
document.addEventListener('click',safely(async e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.provider)selectProvider(b.dataset.provider);
  if(b.dataset.selectProviderModel)await changeProviderModel(b.dataset.selectProviderModel);
  if(b.dataset.removeProviderModel)await changeProviderModel(b.dataset.removeProviderModel,true);
  if(b.dataset.playAction)await playRequest('action',{action:b.dataset.playAction});
  if(b.dataset.editModel)editModel(b.dataset.editModel);
  if(b.dataset.deleteModel)await deleteModel(b.dataset.deleteModel);
  if(b.dataset.page)await navigate(b.dataset.page);
  if(b.dataset.source){
    if(noteDirty)await saveNote();source=b.dataset.source;$('#filter').value='all';$('#search').value='';
    stats();clearHand();listHands();if(filteredHands().length)await selectHand(filteredHands()[0].id);
  }
  if(b.dataset.hand)await selectHand(b.dataset.hand);
  if(b.dataset.step!==undefined){stopPlay();setStep(b.dataset.step);}
  if(b.dataset.range)selectRange(b.dataset.range);
  if(b.classList.contains('start-cli'))$('#cli-dialog').showModal();
}));
$('#close-dialog').onclick=()=>$('#cli-dialog').close();
$('#search').oninput=listHands;$('#filter').onchange=listHands;
$('#refresh').onclick=safely(async()=>{await refresh();if(page==='play')await refreshPlay();});
$('#prev').onclick=()=>{stopPlay();setStep(step-1);};
$('#next').onclick=()=>{stopPlay();setStep(step+1);};
$('#step').oninput=e=>{stopPlay();setStep(e.target.value);};
$('#autoplay').onclick=togglePlay;
$('#reveal').onchange=renderStep;
$('#analyze').onclick=analyze;
$('#note').oninput=()=>{noteDirty=true;$('#note-status').textContent='未保存';};
$('#save-note').onclick=safely(saveNote);
$('#bookmark').onclick=safely(async()=>{
  const previous=current.bookmarked;current.bookmarked=!previous;
  try{await saveNote();}catch(e){current.bookmarked=previous;throw e;}
  const row=hands.find(h=>h.id===current.hand.id);if(row)row.bookmarked=current.bookmarked;
  renderStep();listHands();
});
$('#calc-pot').oninput=calculate;$('#calc-call').oninput=calculate;
$('#config-form').onsubmit=async e=>{
  e.preventDefault();if(settingsSaving)return;settingsSaving=true;
  if(providerDirty||jevDirty){settingsSaving=false;$('#config-status').textContent='请先保存或取消其他配置修改。';return;}
  const status=$('#config-status');status.textContent='保存中…';$('#config-editor').disabled=true;$('#config-form button').disabled=true;
  try{const next=JSON.parse($('#config-editor').value);config=(await api('/api/config',next)).config;draftPlayerTypes=null;$('#play-players').value=config.players;renderSettings();status.textContent='已保存。新的 CLI 和网页对局会使用此配置。';status.className='positive';}
  catch(e){status.textContent='未保存：'+e.message;status.className='negative';}
  finally{settingsSaving=false;$('#config-editor').disabled=false;$('#config-form button').disabled=false;}
};
document.addEventListener('keydown',e=>{
  if(page!=='replay'||/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)||$('#cli-dialog').open)return;
  if(e.key==='ArrowLeft'){e.preventDefault();stopPlay();setStep(step-1);}
  if(e.key==='ArrowRight'){e.preventDefault();stopPlay();setStep(step+1);}
  if(e.code==='Space'){e.preventDefault();togglePlay();}
});
window.addEventListener('beforeunload',e=>{if(noteDirty||settingsDirty||providerDirty||jevDirty||settingsSaving){e.preventDefault();e.returnValue='';}});
$('#logout').onclick=async()=>{
  try {
    const response=await fetch('/api/auth/logout',{method:'POST',headers:{'X-Riverhush-Auth':'1'}});
    if(!response.ok)throw Error('退出失败，请重试');
    noteDirty=false;settingsDirty=false;window.location.replace('/auth');
  }catch(e){error(e.message);}
};
(async()=>{
  try{
    const data=await api('/api/bootstrap');({config,token,hands}=data);selectedProvider=Object.keys(config.providers||{})[0]||null;strategyPresets=data.strategies;$('#account-name').textContent=data.user?.username||'';
    source=hands.some(h=>!h.demo)?'real':hands.some(h=>h.demo)?'demo':'real';
    stats();listHands();renderSettings();
    await refreshPlay();
    if(filteredHands().length)await selectHand(filteredHands()[0].id);
  }catch(e){error('无法连接服务：'+e.message);$('#data-description').textContent='请确认 riverhush web 正在运行';}
})();
