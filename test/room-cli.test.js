import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createServer } from '../src/web.js';
import { ROOT } from '../src/storage.js';

const password='private-cli-test-password';
function client(args) {
  const child=spawn(process.execPath,[path.join(ROOT,'bin/riverhush.js'),'room',...args],{stdio:['pipe','pipe','pipe']});
  let text='', error='';
  child.stdout.on('data',chunk=>{text+=chunk;});child.stderr.on('data',chunk=>{error+=chunk;});
  const exited=once(child,'close');
  const wait=async(pattern,after=0)=>{
    const check=()=>pattern.test(text.slice(after));
    if(check())return;
    await new Promise((resolve,reject)=>{
      const done=()=>{clearTimeout(timer);child.stdout.off('data',update);child.off('close',closed);};
      const update=()=>{if(check()){done();resolve();}};
      const closed=()=>{done();reject(Error('CLI exited: '+text+'\n'+error));};
      const timer=setTimeout(()=>{done();reject(Error('Waiting for '+pattern+': '+text+'\n'+error));},10000);
      child.stdout.on('data',update);child.once('close',closed);
    });
  };
  return {child,wait,exited,get text(){return text;},get error(){return error;},send(line){const from=text.length;child.stdin.write(line+'\n');return from;}};
}

test('CLI and browser share room state, actions, export, reconnect and host controls',async()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'riverhush-cli-room-'));
  const server=createServer(null,path.join(home,'config.json'));
  let dropNextAction=false, actionRequests=0;
  const handler=server.listeners('request')[0];server.removeListener('request',handler);
  server.on('request',(req,res)=>{
    if(req.url==='/api/rooms/action') {
      actionRequests++;
      if(dropNextAction){dropNextAction=false;res.end=()=>{res.destroy();return res;};}
    }
    handler(req,res);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port, children=[];
  let cookie='',code;
  const api=async(route,body)=>{
    const r=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,...(body===undefined?{}:{'Content-Type':'application/json','X-Riverhush-Auth':'1',Origin:base})},body:body===undefined?undefined:JSON.stringify(body)});
    if(route.startsWith('/api/auth/')&&r.ok)cookie=r.headers.get('set-cookie')?.split(';')[0]||cookie;
    const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;
  };
  const state=()=>api('/api/rooms/state?code='+code);
  const command=async(c,body={})=>api('/api/rooms/'+c,{code,version:(await state()).version,...body});
  try {
    await api('/api/auth/register',{username:'browser_bob',password});
    const alice=client(['create','--server',base,'--user','cli_alice','--register','--home',path.join(home,'unused')]);children.push(alice);
    await alice.wait(/密码/);alice.send(password);await alice.wait(/邀请：/);
    code=alice.text.match(/房间 ([A-F0-9]{8})/)[1];
    assert.equal(fs.existsSync(path.join(home,'unused')),false);
    await api('/api/rooms/join',{code});await alice.wait(/2\/9 人/);
    let from=alice.send('ready');await alice.wait(/cli_alice.*已准备/,from);
    await command('ready',{ready:true});await alice.wait(/browser_bob.*已准备/);
    from=alice.send('start');await alice.wait(/轮到 cli_alice（你）/,from);
    let s=await state();assert.equal(s.settings.seconds,60);assert.equal(s.hand.actions.length,0);
    dropNextAction=true;
    from=alice.send('r 60');await alice.wait(/操作结果未确认/,from);await alice.wait(/最近行动：cli_alice raise 60/,from);
    assert.equal(actionRequests,1,'Lost action response must not trigger an automatic retry');
    s=await state();assert.equal(s.hand.actions.length,1);assert.equal(s.hand.actions[0].to,60);
    await command('action',{handId:s.hand.id,action:'fold'});await alice.wait(/本手已结束/);
    const file=path.join(home,'room export.json');from=alice.send('export '+file);await alice.wait(/已导出：/,from);
    const records=JSON.parse(fs.readFileSync(file));assert.deepEqual(records[0].hand.hole[1],['??','??']);assert.equal(records[0].hand.deck,undefined);
    from=alice.send('export '+file);await alice.wait(/文件已存在，未覆盖/,from);
    from=alice.send('history');await alice.wait(/browser_bob preflop fold/,from);
    alice.send('q');assert.equal((await alice.exited)[0],0,alice.error);
    assert.equal((await state()).seats[0].left,false);assert.ok(!alice.text.includes(password));
    const rejoin=client(['--server',base,'--user','cli_alice']);children.push(rejoin);
    await rejoin.wait(/密码/);rejoin.send(password);await rejoin.wait(new RegExp('房间 '+code));
    from=rejoin.send('reset');await rejoin.wait(/确认请完整输入 reset yes/,from);
    assert.ok((await state()).hand);
    from=rejoin.send('reset yes');await rejoin.wait(/重新开桌完成/,from);assert.equal((await state()).hand,null);
    rejoin.send('leave yes');assert.equal((await rejoin.exited)[0],0,rejoin.error);
    s=await state();assert.equal(s.seats.length,1);assert.equal(s.host,0);assert.equal(s.seats[0].username,'browser_bob');
    const joined=client([code.toLowerCase(),'--server',base,'--user','cli_alice']);children.push(joined);
    await joined.wait(/密码/);joined.send(password);await joined.wait(/2\/9 人/);
    from=joined.send('start');await joined.wait(/只有房主/,from);
    joined.send('leave yes');assert.equal((await joined.exited)[0],0,joined.error);
    assert.ok(!joined.text.includes(password));
  } finally {
    for(const c of children)if(c.child.exitCode===null)c.child.kill('SIGTERM');
    await Promise.all(children.map(c=>c.exited));
    server.closeAllConnections();server.close();await once(server,'close');fs.rmSync(home,{recursive:true,force:true});
  }
});

test('CLI rejects credential-bearing server URLs before requesting passwords',async()=>{
  const c=client(['create','--server','http://secret:password@127.0.0.1:7006']);c.child.stdin.end();
  assert.equal((await c.exited)[0],1);assert.match(c.error,/--server/);assert.ok(!c.error.includes('secret'));
});
