import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Hand, publicRecord, rankHand, compare } from '../src/engine.js';

test('settlement selects five winning cards, including kickers, ties and side pots', () => {
  for (const [board, holes, totals] of [
    ['Ac Jc 2d Kd Kh', ['9s 7d', '8d 6c'], [20,20]],
    ['As 2s 3s 4s 9d', ['5s Kh', 'Ad Ac'], [20,20]],
    ['As Ks Qs Js Ts', ['2d 3d', '4c 5c'], [20,20]],
    ['Ac Ad Kc Qd 2s', ['Ah As', 'Ks Kh', 'Qs Jh'], [20,40,40]],
  ]) {
    const h = new Hand({players:holes.length});
    h.board = board.split(' '); h.hole = holes.map(s=>s.split(' ')); h.total = totals;
    h.finish(holes.map((_,p)=>p), 'showdown');
    const record = publicRecord({hand:h.dump()});
    for (const [p,cards] of record.hand.result.best_cards.entries()) {
      assert.equal(cards.length,h.result.winners.includes(p)?5:0);
      if(cards.length) {
        assert.equal(new Set(cards).size,5);
        assert.ok(cards.every(c=>[...h.board,...h.hole[p]].includes(c)));
        assert.equal(compare(rankHand(cards),rankHand([...h.board,...h.hole[p]])),0);
      }
    }
    assert.equal(h.result.best_cards,undefined, 'presentation leaves stored record untouched');
    if(board==='Ac Jc 2d Kd Kh')assert.ok(record.hand.result.best_cards[0].includes('9s'));
    if(board==='As Ks Qs Js Ts')assert.deepEqual(record.hand.result.best_cards,[h.board,h.board]);
    if(totals.length===3)assert.deepEqual(record.hand.result.winners,[0,1]);
  }
  const folded = new Hand(); folded.act({action:'fold'});
  assert.equal(publicRecord({hand:folded.dump()}).hand.result.best_cards,undefined);
  assert.equal(publicRecord({hand:new Hand().dump()}).hand.result,null);
});

test('settlement markup highlights winning cards only at the final step', () => {
  const source = fs.readFileSync(new URL('../web/public/app.js',import.meta.url),'utf8');
  const context = vm.createContext({});
  vm.runInContext(source.slice(0,source.indexOf('function renderOpponents')),context);
  vm.runInContext(`
    globalThis.h={done:true,bb:20,result:{kind:'showdown',winners:[0,1],net:[0,0],hands:['同花顺','同花顺'],best_cards:[['As','Ks','Qs','Js','Ts'],['As','Ks','Qs','Js','Ts']],pots:[{amount:40,winners:[0,1]}]}};
  `,context);
  assert.equal(vm.runInContext('winningCards(h,0,false).length',context),0);
  assert.equal(vm.runInContext('winningCards(h,0).length',context),5);
  assert.match(vm.runInContext("cardHTML('As',false,true)",context),/winning-card/);
  assert.doesNotMatch(vm.runInContext("cardHTML('??',false,true)",context),/winning-card/);
  const html = vm.runInContext('settlementHTML(h)',context);
  assert.match(html,/本手结算/); assert.match(html,/你 获胜/); assert.match(html,/AI 1 获胜/);
  assert.match(html,/主池 2 BB → 你、AI 1/);
  assert.equal((vm.runInContext('settlementHTML(h,false)',context).match(/class="mini-card /g)||[]).length,5);
});
