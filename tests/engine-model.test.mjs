import test from 'node:test';
import assert from 'node:assert/strict';
import * as research from '../engine/research.ts';

// Deliberately synthetic fixtures; never production data or exported estimates.
const protocols = Array.from({length: 80}, (_, i) => ({
  slug: `fixture-${i}`, name: `Fixture ${i}`, category: i % 2 ? 'Lending' : 'Dexs', chains: ['Test'],
  gecko_id: `token-${i}`, symbol: `T${i}`, tvl_usd: 1e7 * (i + 1),
  mcap_usd: Math.round(2e7 * (i + 1) * Math.exp((i % 7 - 3) / 5)),
  change_7d: (i % 7 - 3) * 20, listed_at: '2024-01-01',
}));
const snapshot = {as_of: '2026-11-14', source: 'Synthetic test fixture', floor_usd: 5e7, watchlist: [], protocols};
const median = xs => { const a = [...xs].sort((a,b) => a-b); return a.length % 2 ? a[a.length >> 1] : (a[a.length/2-1]+a[a.length/2])/2; };

test('group-level deterministic holdout never trains or selects either candidate', () => {
  assert.equal(typeof research.buildModel, 'function', 'the leakage-free model must exist');
  const model = research.buildModel(snapshot);
  const partitions = model.partitions;
  assert.deepEqual(Object.fromEntries(Object.entries(partitions).map(([k,v]) => [k,v.length])), {train: 48, selection: 16, test: 16});
  assert.equal(new Set(Object.values(partitions).flat().map(g => g.id)).size, 80);
  assert.deepEqual(research.buildModel({...snapshot, protocols: [...protocols].reverse()}).validation, model.validation);
  for (const metric of model.validation.metrics) {
    for (const [field, split] of [['selection','selection'], ['holdout','test']]) {
      const errors = partitions[split].map(g => Math.abs(Math.log(model.predict(g.representative, metric.model) / g.representative.mcap_usd)));
      assert.equal(metric[field].n, errors.length);
      assert.ok(Math.abs(metric[field].medianLogError - median(errors)) < 1e-10);
      assert.ok(Math.abs(metric[field].medianFactorError - Math.exp(median(errors))) < 1e-10);
    }
  }
  const held = new Set(partitions.test.flatMap(g => g.slugs));
  const changed = research.buildModel({...snapshot, protocols: protocols.map(p => held.has(p.slug) ? {...p, mcap_usd: p.mcap_usd * 1e4} : p)});
  assert.equal(changed.validation.selectedModel, model.validation.selectedModel);
  assert.deepEqual(changed.validation.metrics.map(m => m.selection), model.validation.metrics.map(m => m.selection));
  assert.equal(changed.predict(protocols[0]), model.predict(protocols[0]));
  assert.notDeepEqual(changed.validation.metrics.map(m => m.holdout), model.validation.metrics.map(m => m.holdout));
  const [base, extra] = model.validation.metrics;
  const useExtra = extra.selection.n >= 5 && extra.selection.medianLogError < base.selection.medianLogError * 0.95;
  assert.equal(model.validation.selectedModel, (useExtra ? extra : base).model);
  assert.ok(model.errorFactor >= 1 && Number.isFinite(model.errorFactor));
});

test('compileRadar leaves empirical ranges unavailable when no selection groups exist', () => {
  const uncalibrated = {
    as_of: '2026-11-14', source: 'Synthetic test fixture', floor_usd: 1, watchlist: [],
    protocols: [
      {slug:'one',name:'One',category:'Lending',chains:['Test'],tvl_usd:100,mcap_usd:300,gecko_id:'one',symbol:'ONE',listed_at:null,change_7d:null},
      {slug:'two',name:'Two',category:'Dexs',chains:['Test'],tvl_usd:200,mcap_usd:500,gecko_id:'two',symbol:'TWO',listed_at:null,change_7d:null},
    ],
  };
  const result = research.compileRadar(uncalibrated);
  assert.equal(result.validation.split.selection, 0);
  assert.ok(result.rows.every(row => row.rangeLow === null && row.rangeHigh === null));
});

test('ridge prediction and selection calibration match independent numeric reference values', () => {
  const model = research.buildModel(snapshot);
  assert.equal(model.validation.selectedModel,'TVL + growth + tracked time');
  assert.ok(Math.abs(model.predict(protocols[0],'TVL + growth + tracked time') - 14014377.875094643) < 1e-4);
  assert.ok(Math.abs(model.errorFactor - 1.4495795702173129) < 1e-9);
});
