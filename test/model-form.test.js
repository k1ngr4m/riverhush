import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DEFAULT_CONFIG, validateConfig } from '../src/storage.js';
import { publicConfig } from '../src/web.js';

test('web model form adds, edits, selects default and retains valid config on errors', async () => {
  const elements=new Map();
  const element=selector=>{
    if(!elements.has(selector))elements.set(selector,{get value(){return this._value||''},set value(v){this._value=String(v)},textContent:'',innerHTML:'',hidden:false,disabled:false,checked:false,reset(){},focus(){},scrollIntoView(){}});
    return elements.get(selector);
  };
  let saved=structuredClone(DEFAULT_CONFIG), writes=0;
  const context=vm.createContext({
    document:{querySelector:element,querySelectorAll:()=>[],addEventListener(){}},window:{addEventListener(){}},structuredClone,setTimeout,clearTimeout,
    fetch:async(url,options)=>{
      if(url==='/api/bootstrap')return {ok:true,json:async()=>({config:structuredClone(saved),hands:[],token:'test'})};
      if(url==='/api/play')return {ok:true,json:async()=>({record:null,busy:false})};
      assert.equal(url,'/api/config');assert.equal(options.headers['X-Poker-Token'],'test');
      try {const next=validateConfig(JSON.parse(options.body));saved=next;writes++;return {ok:true,json:async()=>({ok:true,config:publicConfig(next)})};}
      catch(e){return {ok:false,json:async()=>({error:e.message})};}
    }
  });
  vm.runInContext(fs.readFileSync(new URL('../web/app.js',import.meta.url),'utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  const edit=key=>vm.runInContext(`editModel(${JSON.stringify(key)})`,context);
  const submit=()=>element('#model-form').onsubmit({preventDefault(){}});
  const field=(id,value)=>{element('#model-'+id).value=value;element('#model-form').oninput();};
  edit('deepseek');
  assert.equal(element('#model-key-file').value,'deepseek-api-key');
  assert.equal(element('#strategy-preset').value,'gto');
  const presets=vm.runInContext('Object.keys(strategyPresets)',context);
  assert.equal(presets.length,9);
  for(const id of presets){
    element('#strategy-preset').value=id;element('#strategy-preset').onchange();
    assert.equal(element('#model-strategy').value,vm.runInContext(`strategyPresets[${JSON.stringify(id)}][1]`,context));
    assert.equal(element('#model-key-file').value,'deepseek-api-key');
    assert.equal(writes,0);
  }
  element('#strategy-preset').value='tag';element('#strategy-preset').onchange();await submit();
  assert.equal(saved.opponents.deepseek.strategy,vm.runInContext('strategyPresets.tag[1]',context));
  edit('deepseek');assert.equal(element('#strategy-preset').value,'tag');
  writes=0;
  field('strategy','紧凶，减少翻前跟入。');element('#model-default').checked=true;
  element('#model-strategy').oninput();assert.equal(element('#strategy-preset').value,'custom');
  await submit();
  assert.equal(saved.default_opponent,'deepseek');assert.equal(saved.opponents.deepseek.strategy,'紧凶，减少翻前跟入。');
  assert.deepEqual(saved.opponents.deepseek.parameters,DEFAULT_CONFIG.opponents.deepseek.parameters);
  assert.equal(saved.opponents.deepseek.api_key_file,'deepseek-api-key');
  assert.deepEqual(saved.opponents.local,DEFAULT_CONFIG.opponents.local);
  edit(null);field('id','practice');field('name','重复标识');field('model','example');
  await submit();assert.equal(writes,1);assert.match(element('#model-status').textContent,/已经存在/);
  field('id','my_model');field('name','新对手');element('#model-default').checked=true;
  await submit();assert.equal(writes,2);assert.equal(saved.default_opponent,'my_model');assert.equal(saved.opponents.my_model.model,'example');
  edit('my_model');field('url','http://external.example');await submit();
  assert.equal(writes,2);assert.match(element('#model-status').textContent,/HTTPS/);
  assert.equal(saved.opponents.my_model.base_url,'https://api.deepseek.com');
  assert.equal(element('#model-panel').hidden,false);assert.equal(element('#save-model').disabled,false);
  element('#cancel-model').onclick();
  edit('deepseek');field('key-file','');field('parameters','{invalid');await submit();assert.equal(writes,2);
  field('parameters','{}');await submit();assert.equal(writes,3);assert.equal(Object.hasOwn(saved.opponents.deepseek,'api_key_file'),false);
  edit('practice');assert.equal(element('#connection-fields').disabled,true);assert.equal(element('#model-strategy').readOnly,true);
  assert.equal(element('#strategy-preset').disabled,true);
  element('#model-default').checked=true;await submit();assert.equal(saved.default_opponent,'practice');
  assert.deepEqual(saved.opponents.practice,DEFAULT_CONFIG.opponents.practice);
});
