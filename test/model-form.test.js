import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DEFAULT_CONFIG, validateConfig } from '../src/storage.js';
import { strategyPresets } from '../src/strategies.js';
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
      if(url==='/api/bootstrap')return {ok:true,json:async()=>({config:structuredClone(saved),strategies:strategyPresets,hands:[],token:'test'})};
      if(url==='/api/play')return {ok:true,json:async()=>({record:null,busy:false})};
      assert.equal(url,'/api/config');assert.equal(options.headers['X-Poker-Token'],'test');
      try {const next=validateConfig(JSON.parse(options.body));saved=next;writes++;return {ok:true,json:async()=>({ok:true,config:publicConfig(next)})};}
      catch(e){return {ok:false,json:async()=>({error:e.message})};}
    }
  });
  vm.runInContext(fs.readFileSync(new URL('../web/public/app.js',import.meta.url),'utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(element('#play-player-types').innerHTML,/value="llm"/);
  assert.doesNotMatch(element('#play-player-types').innerHTML,/value="tag"/);
  assert.equal(element('#play-small-blind').value,'10');
  assert.equal(element('#play-big-blind').value,'20');
  assert.equal(element('#play-starting-stack').value,'2500');
  element('#play-starting-stack').value='3101';element('#play-starting-stack').onchange();
  assert.equal(element('#play-starting-stack').value,'3101');
  assert.match(element('#play-rules').textContent,/3,101/);
  const edit=key=>vm.runInContext(`editModel(${JSON.stringify(key)})`,context);
  const submit=()=>element('#model-form').onsubmit({preventDefault(){}});
  const field=(id,value)=>{element('#model-'+id).value=value;element('#model-form').oninput();};
  edit('llm');
  assert.equal(element('#strategy-preset').value,'gto');
  const presets=vm.runInContext('Object.keys(strategyPresets)',context);
  assert.equal(presets.length,9);
  for(const id of presets){
    element('#strategy-preset').value=id;element('#strategy-preset').onchange();
    assert.equal(element('#model-strategy').value,vm.runInContext(`strategyPresets[${JSON.stringify(id)}][1]`,context));
    assert.equal(writes,0);
  }
  element('#strategy-preset').value='tag';element('#strategy-preset').onchange();await submit();
  assert.equal(saved.opponents.llm.strategy,vm.runInContext('strategyPresets.tag[1]',context));
  edit('llm');assert.equal(element('#strategy-preset').value,'tag');
  writes=0;
  field('strategy','紧凶，减少翻前跟入。');element('#model-default').checked=true;
  element('#model-strategy').oninput();assert.equal(element('#strategy-preset').value,'custom');
  await submit();
  assert.equal(saved.default_opponent,'llm');assert.equal(saved.opponents.llm.strategy,'紧凶，减少翻前跟入。');
  assert.deepEqual(saved.opponents.llm.parameters,DEFAULT_CONFIG.opponents.llm.parameters);
  assert.equal(Object.hasOwn(saved.opponents.llm,'api_key_file'),false);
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
  edit('llm');field('parameters','{invalid');await submit();assert.equal(writes,2);
  field('parameters','{}');await submit();assert.equal(writes,3);assert.equal(Object.hasOwn(saved.opponents.llm,'api_key_file'),false);
  edit('practice');assert.equal(element('#connection-fields').disabled,true);assert.equal(element('#model-strategy').readOnly,true);
  assert.equal(element('#strategy-preset').disabled,true);
  element('#model-default').checked=true;await submit();assert.equal(saved.default_opponent,'practice');
  assert.deepEqual(saved.opponents.practice,DEFAULT_CONFIG.opponents.practice);
  const beforeLanguage=structuredClone(saved);
  assert.equal(element('#cli-language').value,'zh');
  element('#cli-language').value='en';await element('#cli-language').onchange();
  assert.deepEqual(saved,{...beforeLanguage,language:'en'});
  element('#cli-language').value='zh';await element('#cli-language').onchange();
  assert.deepEqual(saved,beforeLanguage);
  element('#jev-enabled').checked=true;element('#jev-enabled').onchange();
  assert.equal(element('#jev-fields').disabled,false);
  element('#jev-key').value='jev-test-key';
  await element('#jev-form').onsubmit({preventDefault(){}});
  assert.equal(saved.jev.model,'jev-latest');assert.equal(saved.jev.api_key,'jev-test-key');
  assert.equal(element('#jev-key').value,'••••••••');
  const previousJev=structuredClone(saved.jev);
  element('#jev-url').value='http://remote.example';element('#jev-form').oninput();
  element('#cli-language').value='en';await element('#cli-language').onchange();
  assert.equal(saved.language,'zh');
  await element('#jev-form').onsubmit({preventDefault(){}});
  assert.match(element('#jev-status').textContent,/未保存/);assert.deepEqual(saved.jev,previousJev);
  assert.equal(element('#jev-url').value,'http://remote.example');
  element('#cancel-jev').onclick();assert.equal(element('#jev-url').value,previousJev.base_url);
  element('#jev-enabled').checked=false;element('#jev-enabled').onchange();
  await element('#jev-form').onsubmit({preventDefault(){}});assert.equal(saved.jev,null);

});

test('account form saves providers before models, selects discovered models, and retains edits on errors', async () => {
  const { webcrypto } = await import('node:crypto');
  const { validateModelConfig } = await import('../src/model-config.js');
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, { get value(){return this._value||''}, set value(v){this._value=String(v)}, textContent: '', innerHTML: '', hidden: false, disabled: false, checked: false, reset(){}, focus(){}, scrollIntoView(){} });
    return elements.get(selector);
  };
  let saved = { ...structuredClone(DEFAULT_CONFIG), providers: {} }, writes = 0, discoveryError = false, confirmed = false, activeRecord = null, saveError = false;
  saved.opponents = { practice: saved.opponents.practice };
  const context = vm.createContext({
    document: { querySelector: element, querySelectorAll: () => [], addEventListener(){} }, window: { addEventListener(){}, confirm: () => confirmed },
    structuredClone, setTimeout, clearTimeout, crypto: { getRandomValues: v => webcrypto.getRandomValues(v) },
    fetch: async (url, options) => {
      if (url === '/api/bootstrap') return { ok: true, json: async () => ({ config: publicConfig(saved), strategies: strategyPresets, hands: [], token: 'test' }) };
      if (url === '/api/play') return { ok: true, json: async () => ({ record: activeRecord, busy: false }) };
      if (url.endsWith('/models')) return { ok: !discoveryError, json: async () => discoveryError ? { error: '模型接口 HTTP 401' } : { models: ['alpha', 'beta'] } };
      assert.equal(url, '/api/config');
      if (saveError) return { ok: false, json: async () => ({ error: '保存失败' }) };
      try {
        const next = JSON.parse(options.body);
        for (const [id,p] of Object.entries(next.providers)) if (p.api_key === '••••••••') p.api_key = saved.providers[id].api_key;
        saved = validateModelConfig(next); writes++;
        return { ok: true, json: async () => ({ config: publicConfig(saved) }) };
      } catch (e) { return { ok: false, json: async () => ({ error: e.message }) }; }
    }
  });
  vm.runInContext(fs.readFileSync(new URL('../web/public/app.js', import.meta.url), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  const submit = selector => element(selector).onsubmit({ preventDefault(){} });
  assert.equal(element('#fetch-models').disabled, true);
  assert.equal(element('#add-model').disabled, true);
  element('#provider-name').value = 'Service'; element('#provider-url').value = 'https://example.com/v1/'; element('#provider-key').value = 'test-secret';
  element('#provider-form').oninput(); await submit('#provider-form');
  const id = Object.keys(saved.providers)[0]; assert.ok(id);
  assert.equal(saved.providers[id].base_url, 'https://example.com/v1');
  assert.equal(element('#provider-key').value, '••••••••');
  assert.equal(element('#fetch-models').disabled, false);
  await element('#fetch-models').onclick(); assert.equal(writes, 1); assert.deepEqual(saved.providers[id].models, []);
  await vm.runInContext("changeProviderModel('alpha')", context);
  assert.deepEqual(saved.providers[id].models, ['alpha']);
  assert.equal(element('#model-catalog').hidden, false);
  assert.match(element('#model-catalog-list').innerHTML, /已添加/);
  element('#provider-model-search').value = 'beta'; element('#provider-model-search').oninput();
  assert.doesNotMatch(element('#model-catalog-list').innerHTML, /alpha/);
  await assert.rejects(vm.runInContext("changeProviderModel('alpha')", context), /已经添加/);
  discoveryError = true; await element('#fetch-models').onclick(); assert.match(element('#catalog-status').textContent, /手动添加/);
  element('#manual-model').onclick(); element('#manual-model-id').value = ' beta '; await submit('#manual-model-form');
  assert.deepEqual(saved.providers[id].models, ['alpha', 'beta']);
  vm.runInContext('editModel()', context);
  element('#model-id').value = 'opponent'; element('#model-name').value = 'Opponent'; element('#model-selection').value = 'beta'; element('#model-default').checked = true;
  element('#model-form').oninput(); await submit('#model-form');
  assert.equal(saved.opponents.opponent.provider_id, id); assert.equal(saved.opponents.opponent.model, 'beta');
  assert.equal(saved.opponents.opponent.base_url, undefined); assert.equal(saved.default_opponent, 'opponent');
  await assert.rejects(vm.runInContext("changeProviderModel('beta',true)", context), /引用/);
  await element('#delete-provider').onclick(); assert.match(element('#provider-status').textContent, /引用/);
  element('#provider-url').value = 'http://external.example'; element('#provider-form').oninput(); await submit('#provider-form');
  assert.match(element('#provider-status').textContent, /未保存/); assert.equal(element('#provider-url').value, 'http://external.example');
  assert.equal(saved.providers[id].base_url, 'https://example.com/v1');
  const remove = () => vm.runInContext("deleteModel('opponent')", context);
  confirmed = true; await remove(); // Unsaved provider edits must be preserved.
  assert.ok(saved.opponents.opponent);
  element('#cancel-provider').onclick();
  assert.match(element('#model-cards').innerHTML, /data-delete-model="opponent"/);
  confirmed = false; await remove(); assert.ok(saved.opponents.opponent);
  confirmed = true;
  activeRecord = { opponent: 'practice', hand: { done: false }, seats: [{}, { opponent: 'opponent' }] };
  await remove(); assert.match(element('#settings-status').textContent, /未完成/); assert.ok(saved.opponents.opponent);
  activeRecord = { opponent: 'opponent', hand: { done: false } };
  await remove(); assert.ok(saved.opponents.opponent);
  activeRecord.hand.done = true;
  saveError = true; await remove(); assert.match(element('#settings-status').textContent, /保存失败/); assert.ok(saved.opponents.opponent);
  saveError = false;
  vm.runInContext("config.player_types=['human','opponent','random'];draftPlayerTypes=['human','opponent','practice']", context);
  const providers = structuredClone(saved.providers);
  await remove();
  assert.equal(saved.opponents.opponent, undefined); assert.equal(saved.default_opponent, 'practice');
  assert.deepEqual(saved.player_types, ['human', 'profile', 'random']);
  assert.equal(vm.runInContext('draftPlayerTypes[1]', context), 'profile');
  assert.deepEqual(saved.providers, providers);
  await vm.runInContext("deleteModel('practice')", context);
  assert.match(element('#settings-status').textContent, /至少/); assert.ok(saved.opponents.practice);
  const beforeLanguage=structuredClone(saved);
  element('#cli-language').value='en';await element('#cli-language').onchange();
  assert.deepEqual(saved,{...beforeLanguage,language:'en'});
  vm.runInContext('renderSettings()',context);assert.equal(element('#cli-language').value,'en');
  saveError=true;element('#cli-language').value='zh';await element('#cli-language').onchange();
  assert.equal(saved.language,'en');assert.equal(element('#cli-language').value,'en');
  assert.match(element('#cli-language-status').textContent,/未保存/);assert.equal(element('#cli-language').disabled,false);
  saveError=false;element('#provider-form').oninput();
  element('#cli-language').value='zh';await element('#cli-language').onchange();
  assert.equal(saved.language,'en');assert.equal(element('#cli-language').value,'en');
  assert.match(element('#cli-language-status').textContent,/取消当前修改/);
  element('#cancel-provider').onclick();element('#cli-language').value='zh';await element('#cli-language').onchange();
  assert.deepEqual(saved,beforeLanguage);
});
