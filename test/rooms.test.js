import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { Rooms, roomHandView } from '../src/rooms.js';
import { Hand } from '../src/engine.js';
import { createServer } from '../src/web.js';

const users = ['alice','bob','carol','outsider'].map((username,i)=>({ id: String(i), username }));
test('friend room seats, privacy, versioning, timeouts, restart recovery and retained history', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'riverhush-rooms-'));
  let rooms = new Rooms(home), now = Date.now(), code;
  const cmd = (i, action, body = {}) => rooms.command(users[i], action, { code, version: code ? rooms.get(code).version : undefined, ...body }, now);
  try {
    let view = cmd(0,'create'); code = view.code;
    assert.equal(view.settings.seconds,60);
    cmd(1,'join'); cmd(2,'join');
    assert.throws(()=>cmd(1,'start'), /房主/);
    assert.throws(()=>cmd(0,'start'), /准备/);
    for(let i=0;i<3;i++) cmd(i,'ready',{ready:true});
    view=cmd(0,'start');
    const raw=rooms.get(code), originalId=raw.hand.id;
    assert.equal(raw.deadline,now+60000);
    assert.throws(()=>rooms.view(raw,users[3]), /成员/);
    assert.throws(()=>cmd(3,'join'), /座位已固定/);
    for(let i=0;i<3;i++) {
      const v=rooms.view(raw,users[i]);
      assert.equal(v.you,i); assert.equal(v.hand.deck,undefined);
      assert.deepEqual(v.hand.hole[i],raw.hand.hole[i]);
      for(let j=0;j<3;j++) if(i!==j) assert.deepEqual(v.hand.hole[j],['??','??']);
    }
    let actor=raw.hand.pending[0];
    assert.throws(()=>cmd((actor+1)%3,'action',{handId:originalId,action:'fold'}),/轮到/);
    assert.throws(()=>cmd(actor,'action',{handId:'wrong',action:'fold'}),/不能行动/);
    assert.throws(()=>cmd(actor,'action',{handId:originalId,action:'raise',amount:-1}),/整数/);
    const old=raw.version;
    cmd(actor,'action',{handId:originalId,action:'call'});
    assert.throws(()=>cmd(actor,'action',{version:old,handId:originalId,action:'call'}),e=>e.status===409);
    assert.equal(rooms.get(code).hand.actions.length,1);
    rooms.tick(now+59999); assert.equal(rooms.get(code).hand.actions.length,1);
    now+=60000; rooms.tick(now); // Next actor faces a bet: fold.
    assert.equal(rooms.get(code).hand.actions.at(-1).action,'fold');
    assert.equal(rooms.get(code).hand.actions.at(-1).source,'timeout');
    now+=60000; rooms.tick(now); // Big blind can check.
    assert.equal(rooms.get(code).hand.actions.at(-1).action,'check');
    const preRestart=rooms.get(code);
    rooms.close(); rooms=new Rooms(home);
    assert.equal(rooms.get(code).paused,true); assert.equal(rooms.get(code).deadline,null);
    now+=600000; rooms.tick(now);
    assert.equal(rooms.get(code).hand.actions.length,preRestart.hand.actions.length);
    assert.throws(()=>cmd(0,'resume'),/确认/);
    for(let i=0;i<3;i++) cmd(i,'ready',{ready:true});
    cmd(0,'resume'); assert.equal(rooms.get(code).deadline,now+60000);
    while(!rooms.get(code).hand.done) {
      const r=rooms.get(code), h=Hand.restore(r.hand);
      cmd(h.actor,'action',{handId:h.id,action:h.legal().actions.includes('check')?'check':'call'});
    }
    const done=rooms.get(code);
    assert.equal(done.hand.stacks.reduce((a,b)=>a+b,0),7500);
    assert.ok(done.seats.every(s=>!s.ready));
    const folded=done.hand.folded.findIndex(Boolean);
    const viewer=(folded+1)%3;
    assert.deepEqual(rooms.history(code,users[viewer])[0].hand.hole[folded],['??','??']);
    assert.equal(rooms.history(code,users[viewer])[0].hand.result.hands[folded],null);
    cmd(2,'leave');
    assert.throws(()=>cmd(0,'start'),/准备/);
    cmd(0,'reset'); assert.equal(rooms.get(code).seats.length,2);
    assert.equal(rooms.history(code,users[2]).length,1);
    assert.equal(rooms.archives(users[2])[0].code,code);
    assert.equal(rooms.archives(users[3]).length,0);
    cmd(0,'ready',{ready:true});cmd(1,'ready',{ready:true});cmd(0,'start');
    const r=rooms.get(code); cmd(r.hand.pending[0],'action',{handId:r.hand.id,action:'fold'});
    const foldView=rooms.view(rooms.get(code),users[0]);
    assert.deepEqual(foldView.hand.hole[1],['??','??']);
    cmd(0,'leave'); assert.equal(rooms.get(code).host,users[1].id);
    cmd(1,'leave'); assert.equal(rooms.get(code).closed,true);
    assert.throws(()=>cmd(0,'join'),/关闭/);
  } finally {rooms.close();fs.rmSync(home,{recursive:true,force:true});}
});

test('short all-ins settle side pots without exposing folded cards',()=>{
  const h=new Hand({players:3,stack:[100,200,300],smallBlind:10,bigBlind:20});
  h.act({action:'raise',amount:100});h.act({action:'raise',amount:200});h.act({action:'call'});
  assert.equal(h.done,true);assert.equal(h.result.pots.length,2);
  assert.equal(h.stacks.reduce((a,b)=>a+b,0),600);
  assert.equal(roomHandView(h.dump(),0).deck,undefined);
});

test('room HTTP endpoints authenticate, enforce origin and persist three-account gameplay',async()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'riverhush-room-http-'));
  let server=createServer(null,path.join(home,'config.json')), base;
  const start=async()=>{server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;};
  const stop=async()=>{server.closeAllConnections();server.close();await once(server,'close');};
  await start();
  const cookies=[];
  const request=async(route,i,body,extra={})=>{
    const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{...(cookies[i]?{cookie:cookies[i]}:{}),...(body===undefined?{}:{'Content-Type':'application/json','X-Riverhush-Auth':'1',Origin:base}),...extra},body:body===undefined?undefined:JSON.stringify(body)});
    const text=await response.text();return {status:response.status,text,cookie:response.headers.get('set-cookie'),data:()=>JSON.parse(text)};
  };
  try {
    assert.match((await request('/rooms?code=ABCDEF12')).text,/auth-form/);
    assert.equal((await request('/api/rooms')).status,401);
    for(let i=0;i<3;i++) {
      const r=await request('/api/auth/register',i,{username:users[i].username,password:'a long test password'});
      assert.equal(r.status,200,r.text);cookies[i]=r.cookie.split(';')[0];
    }
    assert.match((await request('/rooms',0)).text,/value="60"/);
    assert.equal((await request('/rooms.js',0)).status,200);
    assert.equal((await request('/api/rooms/create',0,{}, {Origin:'https://evil.example'})).status,403);
    assert.equal((await request('/api/rooms/create',0,{}, {'X-Riverhush-Auth':''})).status,403);
    assert.equal((await request('/api/rooms/create',0,{seconds:0})).status,400);
    assert.equal((await request('/api/rooms/create',0,{padding:'x'.repeat(5000)})).status,413);
    const created=await request('/api/rooms/create',0,{});assert.equal(created.status,200,created.text);
    const code=created.data().code;
    assert.equal((await request('/api/rooms/state?code='+code,1)).status,403);
    assert.equal((await request('/api/rooms/join',1,{code})).status,200);
    assert.equal((await request('/api/rooms/join',2,{code})).status,200);
    const state=async(i=0)=>(await request('/api/rooms/state?code='+code,i)).data();
    const command=async(i,c,body={})=>request('/api/rooms/'+c,i,{code,version:(await state(i)).version,...body});
    for(let i=0;i<3;i++) assert.equal((await command(i,'ready',{ready:true})).status,200);
    assert.equal((await command(0,'start')).status,200);
    const s=await state();
    assert.equal((await command(1,'action',{handId:s.hand.id,action:'fold',seat:0})).status,403);
    await stop();server=createServer(null,path.join(home,'config.json'));await start();
    const recovered=await state();assert.equal(recovered.paused,true);assert.equal(recovered.hand.id,s.hand.id);
    for(let i=0;i<3;i++) await command(i,'ready',{ready:true});
    assert.equal((await command(0,'resume')).status,200);
    for(let j=0;j<2;j++) {const r=await state();assert.equal((await command(r.hand.pending[0],'action',{handId:r.hand.id,action:'fold'})).status,200);}
    const exported=(await request('/api/rooms/history?code='+code,0)).data();
    assert.equal(exported[0].hand.done,true);assert.equal(exported[0].hand.deck,undefined);
    assert.deepEqual(exported[0].hand.hole[1],['??','??']);
    await request('/api/auth/logout',0,{});assert.equal((await request('/api/rooms/state?code='+code,0)).status,401);
  } finally {await stop();fs.rmSync(home,{recursive:true,force:true});}
});
