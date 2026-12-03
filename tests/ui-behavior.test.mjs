import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// SYNTHETIC INPUT — TESTS ONLY. Not protocol data or evidence.
const rows = [
  { slug:'test-beta', name:'Test Beta', category:'Dexs', chains:['Base'], status:'research', watchlist:true, rank:3, implied_value_usd:30, tvl_usd:20, change_7d:null },
  { slug:'test-alpha', name:'Test Alpha', category:'Lending', chains:['Ethereum','Base'], status:'reference', watchlist:false, rank:1, implied_value_usd:90, tvl_usd:50, change_7d:4 },
  { slug:'test-gamma', name:'Test Gamma', category:'Dexs', chains:['Solana'], status:'research', watchlist:false, rank:2, implied_value_usd:60, tvl_usd:10, change_7d:-2 },
  { slug:'test-delta', name:'Test Delta', category:null, chains:[], status:'review', watchlist:true, rank:4, implied_value_usd:10, tvl_usd:5, change_7d:1 }
];
const source = new URL('../dashboard/app.js', import.meta.url);
function loadUI() {
  if (!existsSync(source)) return {};
  const context = { module:{exports:{}}, URLSearchParams, Intl, console };
  vm.runInNewContext(readFileSync(source,'utf8'), context, { filename:fileURLToPath(source) });
  return context.module.exports;
}
const ui = loadUI();
const slugs = value => Array.from(value, row => row.slug);

test('research selection combines filters without rewriting global ranks', () => {
  assert.equal(typeof ui.selectRows,'function','selectRows must be implemented');
  assert.deepEqual(slugs(ui.selectRows(rows,{})),['test-gamma','test-beta']);
  assert.deepEqual(slugs(ui.selectRows(rows,{status:'all',q:'  TEST-ALP ',chain:'Base',category:'Lending'})),['test-alpha']);
  assert.deepEqual(slugs(ui.selectRows(rows,{watch:true,category:'Dexs',chain:'Base'})),['test-beta']);
  assert.deepEqual(slugs(ui.selectRows(rows,{status:'all',sort:'growth'})),['test-alpha','test-delta','test-gamma','test-beta']);
  assert.deepEqual(slugs(ui.selectRows(rows,{status:'all',sort:'tvl'})),['test-alpha','test-beta','test-gamma','test-delta']);
  assert.deepEqual(slugs(ui.selectRows(rows,{status:'all',sort:'name'})),['test-alpha','test-beta','test-delta','test-gamma']);
  assert.equal(ui.selectRows(rows,{q:'does-not-exist'}).length,0);
  assert.deepEqual(rows.map(row=>row.rank),[3,1,2,4]);
});

test('hash route restores filters, selected slug and evidence view safely', () => {
  assert.equal(typeof ui.readHash,'function','readHash must be implemented');
  const state = {q:'test / & <x>',category:'Dexs',chain:'Base',status:'all',watch:true,sort:'growth',slug:'test-beta',view:'method'};
  assert.deepEqual(JSON.parse(JSON.stringify(ui.readHash(ui.writeHash(state)))),state);
  assert.equal(ui.readHash('').status,'research');
  const bad = ui.readHash('#status=tokenless&sort=price&view=wallet&watch=maybe');
  assert.equal(bad.status,'research');
  assert.equal(bad.sort,'estimate');
  assert.equal(bad.view,'board');
  assert.equal(bad.watch,false);
  assert.doesNotThrow(()=>ui.readHash('#q=%E0%A4%A'));
  const visible = ui.selectRows(rows,{});
  assert.equal(ui.resolveSelection(visible,'test-alpha').slug,'test-gamma');
  assert.equal(ui.resolveSelection([], 'test-alpha'),null);
  assert.equal(ui.moveSelection(visible,'test-gamma','ArrowDown'),'test-beta');
  assert.equal(ui.moveSelection(visible,'test-beta','ArrowUp'),'test-gamma');
  assert.equal(ui.moveSelection(visible,'test-gamma','End'),'test-beta');
  assert.equal(ui.moveSelection(visible,'test-beta','Home'),'test-gamma');
});

test('CSV export preserves filtered ranks and five steps while neutralizing spreadsheet formulas', () => {
  assert.equal(typeof ui.exportCSV,'function','exportCSV must be implemented');
  const dangerous = ['=SUM(1,2)','+cmd','-cmd','@sum','  =cmd','\tcmd','\rname','\uFEFF=cmd',' \tcmd'];
  for (const value of dangerous) assert.ok(ui.csvCell(value).startsWith('"\''),value);
  assert.equal(ui.csvCell('a"b'),'"a""b"');
  assert.equal(ui.csvCell(-2),'"-2"');
  const row = {...rows[0],name:'=TEST()',farm_steps:[1,2,3,4,5].map(i=>`TEST ONLY step ${i}`),plan:{mode:'read-only',capitalUsd:0,gasUsd:0,activeMinutes:20,monitorDays:7,assumption:'TEST ONLY',risks:'TEST ONLY risk'}};
  const csv = ui.exportCSV([row]);
  assert.equal(csv.split('\r\n').length,2);
  assert.ok(csv.includes('"\'=TEST()"'));
  assert.ok(csv.includes('TEST ONLY step 5'));
  assert.ok(csv.includes('"global_rank"'));
  assert.ok(csv.includes('"test-beta","\'=TEST()","3"'));
  assert.equal(ui.exportCSV([]).split('\r\n').length,1);
});
