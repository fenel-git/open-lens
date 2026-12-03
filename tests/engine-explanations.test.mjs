import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel, makePlan } from '../engine/research.ts';

const p = {slug:'fixture',name:'Fixture',category:'CDP',chains:['Test'],tvl_usd:100,mcap_usd:100,gecko_id:'a',symbol:null,listed_at:null,change_7d:null};
test('public explanations describe the implemented log-median estimator and do not claim campaign absence', () => {
  const s = {as_of:'2026-11-14',source:'Synthetic',floor_usd:100,watchlist:[],protocols:[p,{...p,slug:'second',gecko_id:'b',mcap_usd:900}]};
  const model = buildModel(s);
  assert.ok(Math.abs(model.predict(p)-300) < 1e-10);
  assert.match(model.validation.notes.join(' '),/exp\(TRAIN median log\(MCAP\/TVL\)\)/);
  const steps = makePlan(p,'reference').farm_steps.join(' ');
  assert.doesNotMatch(steps,/snapshot confirms no rewards/);
  assert.match(steps,/does not establish rewards or a live campaign/);
});
