'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const escape = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const streetName = {preflop:'翻前',flop:'翻牌',turn:'转牌',river:'河牌'};
const actionName = {fold:'弃牌',check:'过牌',call:'跟注',raise:'加注'};
const suitName = {s:'spades',h:'hearts',d:'diamonds',c:'clubs'};
const suits = {s:'♠',h:'♥',d:'♦',c:'♣'};
const strategyPresets = {
  gto: ['偏 GTO · 平衡型', '偏 GTO 的平衡策略：以位置、有效筹码、底池赔率、范围优势和阻断牌决策，保护过牌范围，混合价值下注与合理诈唬，不因单手输赢偏离策略。不要宣称拥有求解器结果。', '练习平衡打法；这是策略提示，不是精确 GTO 解算。'],
  tag: ['紧凶 TAG', '采用紧凶 TAG 打法：翻前选择较强且有可玩性的起手牌，重视位置，减少边缘牌跟入；入池后倾向主动加注。翻后以价值下注为主，结合范围优势和阻断牌选择性诈唬；面对强烈反击能够弃掉边缘牌，不无条件打光筹码。', '练习偷盲、位置优势，以及应对较强的入池范围。'],
  lag: ['松凶 LAG', '采用松凶 LAG 打法：在位置有利时扩大入池和再加注范围，主动争夺底池。翻后根据牌面、范围优势和阻断牌施压，增加合理半诈唬和多街诈唬，同时保护过牌范围；面对明显不利的范围与赔率仍可弃牌，不盲目每街下注。', '练习抓诈唬、抵抗压力和保护过牌范围。'],
  calling_station: ['跟注站', '采用松被动的跟注站打法：翻前较宽跟注，较少再加注。翻后持对子和听牌时偏向跟注，不轻易被小到中等下注赶走，很少主动诈唬；强牌可以价值下注。保持爱跟注的倾向，但面对极差赔率或明显过大的全押仍可弃牌。', '练习薄价值下注，并减少对不爱弃牌对手的诈唬。'],
  nit: ['极紧型 Nit', '采用极紧型 Nit 打法：翻前只用较强起手牌进入底池，弱牌和边缘牌经常直接弃牌。翻后没有强成手或强听牌时偏向保守，面对持续压力容易放弃；强牌时大胆价值下注，再加注范围明显偏强，诈唬很少。', '练习偷盲，并识别极紧玩家突然反击的含义。'],
  maniac: ['疯狂型 Maniac', '采用疯狂型 Maniac 打法：翻前范围很宽，频繁大额加注和再加注；翻后积极使用大额下注、超池下注与全押，诈唬明显多于平衡策略，制造持续压力。不要每次都选择同一动作，也要用强牌打价值；遵守当前合法动作与筹码限制。', '练习耐心抓诈唬、价值诱导和高波动局面的判断。'],
  exploitative: ['剥削型', '采用剥削型打法：根据提供的公开行动历史和明确提供的玩家统计调整。若证据显示对手过度弃牌，增加偷池和诈唬；过度跟注则减少诈唬、扩大价值下注；过度激进则加强诱导和抓诈唬。没有充分证据时回到偏 GTO 的平衡策略，单次动作不视为稳定习惯，不虚构跨手记录或统计。', '目前只提供本手公开历史，没有跨手习惯统计；证据不足时保持平衡。'],
  short_stack: ['短筹码型', '采用重视有效筹码的短码策略：有效筹码较浅时减少被动跟入和需要深筹码兑现的投机牌，优先考虑开池加注、再加注全押及合理的全押跟注范围；结合位置、底池赔率和弃牌率决策。筹码较深时恢复常规平衡打法，不把深码当短码盲目推弃；只依据当前真实筹码行动。', '建议在高级完整配置中将 stack_bb 设为 20 左右；选择预设不会改变牌桌筹码。'],
  weak_spot: ['特定弱点型', '模拟具有固定可识别弱点的对手：翻前跟注范围过宽，较少再加注；翻后持弱对子容易跟小注，但面对大额多街压力会放弃。河牌主动大额下注和加注明显偏价值，几乎不进行纯诈唬。保持这些倾向供训练识别，不在决策摘要以外主动揭示手牌，也不因一手输赢改变预设弱点。', '默认弱点：翻前跟太宽、河牌很少诈唬；可编辑下方文字换成其他漏洞。'],
};
let hands = [], config = {}, token = '', current = null, step = 0, source = 'real', timer = null, page = 'play';
let selectVersion = 0, analysisVersion = 0, rangeData = [], noteDirty = false;
let editingModel = null, settingsDirty = false, settingsSaving = false;
let live = null, liveBusy = false, liveSending = false, liveLoaded = false, livePoll = null;
const num = (n) => Number(n).toLocaleString('zh-CN',{maximumFractionDigits:1});
const signed = (n) => (n > 0 ? '+' : '') + num(n);
const pct = (n) => (n * 100).toFixed(1) + '%';
const cardHTML = (c, mini=false) => c === '??' ? '<span class="card back" aria-label="隐藏手牌">r.</span>' : `<span class="${mini?'mini-card':'card'} ${suitName[c[1]]}" aria-label="${escape(c[0])}${suits[c[1]]}">${escape(c[0])}${mini ? suits[c[1]] : `<span class="suit">${suits[c[1]]}</span>`}</span>`;
const position = (p, button, n=2) => { const d=(p-button+n)%n; return n===2?(d===0?'BTN / SB':'BB'):d===0?'BTN':d===1?'SB':d===2?'BB':d===n-1?'CO':d===n-2?'HJ':d===n-3?'LJ':d===3?'UTG':'UTG+'+(d-3); };
const seatName = p => p===0?'你':'AI '+p;
const potResults = h => (h.result?.pots||[]).map((p,i)=>`${i?'边池 '+i:'主池'} ${num(p.amount/h.bb)} BB → ${p.winners.map(seatName).join('、')}`).join(' · ');
function renderOpponents(prefix,h,s,reveal){
  const multi=h&&h.stacks.length>2, roster=$(prefix?'#play-opponents':'#opponents');
  roster.hidden=!multi;$(prefix?'#play-table':'#replay-table').className='table-scene'+(multi?' multiplayer':'');
  if(!multi)return;
  const folded=s.folded||h.stacks.map((_,p)=>h.actions.slice(0,s.action_count).some(a=>a.player===p&&a.action==='fold'));
  roster.innerHTML=h.hole.slice(1).map((hole,i)=>{const p=i+1;return `<div class="opponent-seat ${s.actor===p?'acting':''} ${folded[p]?'folded':''}"><div class="seat-meta"><b>AI ${p}</b><span class="position">${position(p,h.button,h.stacks.length)}</span></div><div class="cards">${(reveal?hole:['??','??']).map(c=>cardHTML(c)).join('')}</div><div class="stack">${num(s.stacks[p]/h.bb)} BB</div><small>${folded[p]?'已弃牌':s.done?'已结束':s.stacks[p]===0?'ALL-IN':s.actor===p?'正在行动':'本轮 '+num(s.bets[p]/h.bb)+' BB'}</small></div>`;}).join('');
}
function error(message) { $('#error').textContent = message; $('#error').hidden = !message; }
async function api(url, body) {
  const options = body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json','X-Poker-Token':token},body:JSON.stringify(body)};
  const res = await fetch(url,options);
  const data = await res.json();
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
  renderOpponents(true,h,s,Boolean(h?.done));
  $('#play-strategy').textContent=active?live.strategy:config.opponents?.[$('#play-opponent').value]?.strategy||'';
  $('#play-rules').textContent=`${count} 人无限注 · ${h?num(h.starting[0]/h.bb):config.stack_bb} BB 起始筹码 · 每手重置 · 无抽水 · 自动存档`;
  $('#play-number').textContent=h?'HAND #'+h.id.slice(0,8).toUpperCase():'YOUR NEXT HAND';
  $('#play-match').textContent=h?h.stacks.length+' 人桌 · '+live.opponent_name:'选好对手，开始一手牌。';
  $('#play-street').textContent=h?(h.done?'已结束':streetName[h.street]):'等待发牌';
  $('#play-villain-name').textContent=live?.opponent_name||'模型对手';
  $('#play-villain-position').textContent=position(1,h?.button||0,h?.stacks.length||2);
  $('#play-hero-position').textContent=position(0,h?.button||0,h?.stacks.length||2)+(h?.folded?.[0]?' · 已弃牌':'');
  $('#play-villain-cards').innerHTML=(h?.hole[1]||['??','??']).map(c=>cardHTML(c)).join('');
  $('#play-hero-cards').innerHTML=(h?.hole[0]||['??','??']).map(c=>cardHTML(c)).join('');
  $('#play-villain-stack').textContent=h?num(h.stacks[1]/h.bb)+' BB':'— BB';
  $('#play-hero-stack').textContent=h?num(h.stacks[0]/h.bb)+' BB':'— BB';
  $('#play-pot').textContent=h?num((h.done?h.result.pot:s.pot)/h.bb)+' BB':'0 BB';
  $('#play-board').innerHTML=(h?.board||[]).map(c=>cardHTML(c)).join('')+'<span class="card placeholder" aria-label="尚未发出"></span>'.repeat(5-(h?.board.length||0));
  $('#play-caption').textContent=h?(h.done?'本手已保存':`你已投入 ${num(h.bets[0]/h.bb)} BB · 对手 ${num(h.bets.slice(1).reduce((a,b)=>a+b,0)/h.bb)} BB`):'准备就绪，即可发牌';
  $('#play-turn').textContent=waiting?'模型处理中…':active?(s.actor===0?'轮到你行动':'等待继续'):'READY';
  $('#play-status').textContent=waiting?'正在处理行动，模型可能需要一些时间…':active?(s.actor===0?'轮到你了。选择下面的动作。':'点击「继续当前对局」让模型行动。'):h?'本手结束，可以复盘或开始下一手。':'选择对手，点击「开始对局」。';
  $('#play-start').hidden=Boolean(active);$('#play-start').disabled=waiting||!liveLoaded;
  $('#play-start').textContent=h?'开始下一手':'开始对局';
  $('#play-resume').hidden=!active||s.actor===0;$('#play-resume').disabled=waiting;
  $('#play-sync').disabled=liveSending;
  $('#play-actions').hidden=!active||s.actor!==0;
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
  $('#play-result-text').textContent=h?.done?`${h.result.kind==='showdown'?'摊牌':'弃牌结束'} · 你的净收益 ${signed(h.result.net[0]/h.bb)} BB${h.result.hands&&!h.folded?.[0]?' · 你：'+h.result.hands[0]:''} · ${potResults(h)}`:'';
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
  const body={id:live?.hand.id,version:live?.hand.actions.length,previous_id:live?.hand.id||null,opponent:$('#play-opponent').value,players:Number($('#play-players').value),...extra};
  liveSending=true;clearTimeout(livePoll);$('#play-error').textContent='';renderPlay();
  try{const state=await api('/api/play/'+command,body);live=state.record;liveBusy=state.busy;}
  catch(e){$('#play-error').textContent=e.message;try{await refreshPlay();}catch{$('#play-error').textContent=e.message+'；请检查本地服务后刷新。';}}
  finally{liveSending=false;renderPlay();if(liveBusy)livePoll=setTimeout(()=>refreshPlay().catch(e=>$('#play-error').textContent=e.message),1500);}
}
$('#play-start').onclick=()=>playRequest('start');
$('#play-resume').onclick=()=>playRequest('resume');
$('#play-opponent').onchange=renderPlay;
$('#play-players').onchange=renderPlay;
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
  $('#match-name').textContent=`${h.stacks.length} 人桌 · ${current.opponent_name} · ${new Date(h.created).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}`;
  $('#bookmark').textContent=current.bookmarked?'★ 已收藏':'☆ 收藏';
  $('#bookmark').setAttribute('aria-pressed',current.bookmarked);
  $('#street-tabs').innerHTML=Object.entries(streetName).map(([street,name])=>{
    const index=h.snapshots.findIndex(s=>s.street===street);
    return `<button data-step="${index}" ${index<0?'disabled':''} class="${s.street===street?'active':''}">${name}</button>`;
  }).join('');
  $('#villain-name').textContent=current.opponent_name;
  $('#villain-position').textContent=position(1,h.button,h.stacks.length);
  $('#hero-position').textContent=position(0,h.button,h.stacks.length)+(s.folded?.[0]?' · 已弃牌':'');
  $('#hero-cards').innerHTML=h.hole[0].map(c=>cardHTML(c)).join('');
  $('#reveal').disabled=!h.done;
  $('#villain-cards').innerHTML=(h.done&&$('#reveal').checked?h.hole[1]:['??','??']).map(c=>cardHTML(c)).join('');
  $('#hero-stack').textContent=num(s.stacks[0]/h.bb)+' BB';
  $('#villain-stack').textContent=num(s.stacks[1]/h.bb)+' BB';
  $('#board').innerHTML=s.board.map(c=>cardHTML(c)).join('')+'<span class="card placeholder" aria-label="尚未发出"></span>'.repeat(5-s.board.length);
  $('#pot').textContent=num((s.done?h.result.pot:s.pot)/h.bb)+' BB';
  $('#table-caption').textContent=s.done?`本手结束 · 你的净收益 ${signed(h.result.net[0]/h.bb)} BB`:`你已投入 ${num(s.bets[0]/h.bb)} BB · 对手 ${num(s.bets.slice(1).reduce((a,b)=>a+b,0)/h.bb)} BB`;
  $('#replay-pots').hidden=!s.done;$('#replay-pots').textContent=s.done?potResults(h):'';
  $('#turn-badge').textContent=s.done?'HAND COMPLETE':s.actor===null?'ALL-IN RUNOUT':s.actor===0?'轮到你行动':seatName(s.actor)+' 行动';
  $('#step').max=h.snapshots.length-1;$('#step').value=step;
  $('#step-label').textContent=`${step+1} / ${h.snapshots.length}`;
  $('#prev').disabled=step===0;$('#next').disabled=step===h.snapshots.length-1;
  const actor=seatName(s.actor);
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
function renderSettings(){
  settingsDirty=false;
  $('#model-panel').hidden=true;
  $('#advanced-config').hidden=false;
  $('#config-editor').value=JSON.stringify(config,null,2);
  $('#model-cards').innerHTML=Object.entries(config.opponents).map(([key,p])=>`<article class="panel model-card"><span class="tag">${config.default_opponent===key?'默认对手':p.provider==='baseline'?'离线可用':'LLM 对手'}</span><h2>${escape(p.name)}</h2><code>${escape(p.model||'本地平衡启发式')} / ${escape(key)}</code><p>${escape(p.strategy)}</p><button class="secondary" data-edit-model="${escape(key)}">配置对手</button></article>`).join('');
  renderPlay();
}
function editModel(key=null){
  if(settingsSaving)return;
  if(settingsDirty){$('#settings-status').textContent='请先保存当前修改，或取消模型编辑后再切换。';return;}
  editingModel=key;
  const p=key===null ? {name:'',provider:'openai-compatible',base_url:'https://api.deepseek.com',model:'',api_key_env:'',timeout_seconds:30,parameters:{max_tokens:800},strategy:strategyPresets.gto[1]} : config.opponents[key];
  const baseline=p.provider==='baseline';
  $('#model-form').reset();
  for(const [field,value] of Object.entries({id:key||'',name:p.name,url:p.base_url||'',model:p.model||'','key-file':p.api_key_file||'','key-env':p.api_key_env||'',timeout:p.timeout_seconds||30,strategy:p.strategy,parameters:JSON.stringify(p.parameters||{},null,2)})) $('#model-'+field).value=value;
  $('#model-id').readOnly=key!==null;
  $('#model-default').checked=config.default_opponent===key;
  $('#model-default').disabled=config.default_opponent===key;
  $('#connection-fields').hidden=baseline;$('#connection-fields').disabled=baseline;
  $('#model-strategy').readOnly=baseline;
  $('#strategy-preset').innerHTML='<option value="custom">自定义策略</option>'+Object.entries(strategyPresets).map(([id,[name]])=>`<option value="${id}">${name}</option>`).join('');
  $('#strategy-preset').disabled=baseline;
  syncStrategyPreset();
  $('#model-advanced').hidden=baseline;$('#model-advanced').open=false;
  $('#model-title').textContent=key===null?'添加模型':'配置 '+p.name;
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
$('#cancel-model').onclick=()=>{if(!settingsSaving){renderSettings();$('#settings-status').textContent='已取消，配置未修改。';}};
$('#model-form').oninput=()=>{settingsDirty=true;$('#model-status').textContent='有未保存的修改';};
$('#config-editor').oninput=()=>{settingsDirty=true;$('#config-status').textContent='有未保存的修改';};
$('#model-form').onsubmit=async e=>{
  e.preventDefault();if(settingsSaving)return;
  const status=$('#model-status');status.className='';status.textContent='保存中…';
  try {
    const value=id=>$('#model-'+id).value.trim(), id=value('id');
    if(editingModel===null&&Object.hasOwn(config.opponents,id))throw Error('这个对手标识已经存在，请换一个标识。');
    const p=editingModel===null?{provider:'openai-compatible'}:structuredClone(config.opponents[editingModel]);
    p.name=value('name');p.strategy=value('strategy');
    if(p.provider!=='baseline'){
      Object.assign(p,{base_url:value('url'),model:value('model'),api_key_env:value('key-env'),timeout_seconds:Number(value('timeout')),parameters:JSON.parse(value('parameters'))});
      if(value('key-file'))p.api_key_file=value('key-file');else delete p.api_key_file;
    }
    const next={...config,opponents:{...config.opponents,[id]:p},default_opponent:$('#model-default').checked?id:config.default_opponent};
    settingsSaving=true;$('#save-model').disabled=true;$('#cancel-model').disabled=true;
    // Keep the submitted form stable until the local write completes.
    for(const fieldset of $$('#model-form fieldset'))fieldset.disabled=true;
    $('#model-parameters').disabled=true;
    config=(await api('/api/config',next)).config;renderSettings();
    $('#settings-status').textContent=`已保存「${p.name}」。${next.default_opponent===id?'直接输入 riverhush 即可使用。':`启动命令：riverhush --opponent ${id}`}`;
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
  if(b.dataset.playAction)await playRequest('action',{action:b.dataset.playAction});
  if(b.dataset.editModel)editModel(b.dataset.editModel);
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
  const status=$('#config-status');status.textContent='保存中…';$('#config-editor').disabled=true;$('#config-form button').disabled=true;
  try{const next=JSON.parse($('#config-editor').value);config=(await api('/api/config',next)).config;renderSettings();status.textContent='已保存。新启动的 CLI 对局会使用此配置。';status.className='positive';}
  catch(e){status.textContent='未保存：'+e.message;status.className='negative';}
  finally{settingsSaving=false;$('#config-editor').disabled=false;$('#config-form button').disabled=false;}
};
document.addEventListener('keydown',e=>{
  if(page!=='replay'||/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)||$('#cli-dialog').open)return;
  if(e.key==='ArrowLeft'){e.preventDefault();stopPlay();setStep(step-1);}
  if(e.key==='ArrowRight'){e.preventDefault();stopPlay();setStep(step+1);}
  if(e.code==='Space'){e.preventDefault();togglePlay();}
});
window.addEventListener('beforeunload',e=>{if(noteDirty||settingsDirty||settingsSaving){e.preventDefault();e.returnValue='';}});
(async()=>{
  try{
    const data=await api('/api/bootstrap');({config,token,hands}=data);
    source=hands.some(h=>!h.demo)?'real':hands.some(h=>h.demo)?'demo':'real';
    stats();listHands();renderSettings();
    await refreshPlay();
    if(filteredHands().length)await selectHand(filteredHands()[0].id);
  }catch(e){error('无法连接本地服务：'+e.message);$('#data-description').textContent='请确认 riverhush web 正在运行';}
})();
