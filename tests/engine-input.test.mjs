import test from 'node:test';
import assert from 'node:assert/strict';
import { compileRadar, buildModel, driversFor, statusFor } from '../engine/research.ts';

const p = {slug:'alpha',name:'Alpha',category:'Lending',chains:['Ethereum'],tvl_usd:1e7,mcap_usd:null,gecko_id:null,symbol:null,listed_at:null,change_7d:null};
const s = {as_of:'2026-11-14',source:'Synthetic fixture',floor_usd:5e7,watchlist:['alpha'],protocols:[p]};

test('compiler rejects inconsistent snapshots rather than silently dropping or inventing records', () => {
  assert.throws(() => compileRadar({...s,protocols:[p,{...p}]}), /duplicate.*slug/i);
  assert.throws(() => compileRadar({...s,watchlist:['missing']}), /watchlist.*missing|unknown.*watchlist/i);
  assert.throws(() => compileRadar({...s,watchlist:['alpha','alpha']}), /duplicate.*watchlist/i);
  assert.throws(() => compileRadar({...s,protocols:[{...p,tvl_usd:0}]}), /tvl/i);
  assert.throws(() => compileRadar({...s,as_of:'2026-02-31'}), /date|as_of/i);
  assert.throws(() => compileRadar({...s,protocols:[{...p,listed_at:'2026-02-31'}]}), /date|listed/i);
  assert.throws(() => compileRadar({...s,protocols:[{...p,chains:['']}]}), /chain/i);
  assert.throws(() => compileRadar({...s,protocols:[{...p,change_7d:Infinity}]}), /growth|change_7d/i);
});

test('missing observations remain missing and unavailable metrics are not invented', () => {
  const model = buildModel(s);
  assert.equal(model.validation.groupCount,0);
  assert.equal(model.errorFactor,null);
  for (const metric of model.validation.metrics) for (const split of ['selection','holdout']) assert.deepEqual(metric[split],{n:0,medianLogError:null,medianFactorError:null});
  const d = driversFor(p,s.as_of);
  assert.equal(d.growth,null); assert.equal(d.listingDays,null);
  assert.equal(d.growthMissing,true); assert.equal(d.ageMissing,true);
  assert.equal(driversFor({...p,listed_at:'2027-01-01'},s.as_of).ageMissing,true);
  assert.equal(driversFor({...p,change_7d:0,listed_at:s.as_of},s.as_of).growthMissing,false);
  assert.equal(driversFor({...p,listed_at:s.as_of},s.as_of).listingDays,0);
  for (const category of ['CEX','CeDeFi','Liquid Staking','Bridge','Stablecoin Wrapper',null]) assert.equal(statusFor({...p,category}),'review');
  assert.equal(statusFor(p),'research');
  assert.equal(statusFor({...p,symbol:'ABC'}),'reference');
  assert.equal(statusFor({...p,mcap_usd:100}),'reference');
  const sentinel = compileRadar({...s,protocols:[{...p,mcap_usd:-1,symbol:'TOK'}]});
  assert.equal(sentinel.rows[0].mcap_usd,-1, 'preserve the official snapshot sentinel verbatim');
  assert.equal(sentinel.validation.groupCount,0, 'nonpositive caps are never training labels');
});
