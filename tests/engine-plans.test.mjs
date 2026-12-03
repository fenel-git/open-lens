import test from 'node:test';
import assert from 'node:assert/strict';
import * as research from '../engine/research.ts';

const p = category => ({slug: 'named-protocol', name: 'Named Protocol', category, chains: ['Ethereum'], tvl_usd: 1e8, change_7d: null, mcap_usd: null, listed_at: null, gecko_id: null, symbol: null});

test('five named product-specific actions default complex products to zero-risk-budget research', () => {
  assert.equal(typeof research.makePlan, 'function', 'five-step safe plans must exist');
  const families = [
    ['CDP', /collateral ratio/i, /peg/i, /liquidation/i],
    ['Basis Trading', /funding/i, /basis/i, /settlement/i],
    ['Insurance', /exclusions/i, /claim terms/i],
    ['Governance Incentives', /actual official live campaign/i, /eligibility/i],
    ['Risk Curators', /mandate/i, /host vault/i],
    ['Onchain Capital Allocator', /mandate/i, /host vault/i],
    ['RWA', /redemption/i, /jurisdiction/i],
    ['CEX', /custod/i, /withdrawal/i],
    ['CeDeFi', /custod/i],
    ['Liquid Staking', /slashing/i],
    ['Unknown product', /unverified/i],
  ];
  for (const [category, ...terms] of families) {
    const result = research.makePlan(p(category), 'research');
    assert.equal(result.plan.mode, 'read-only', category);
    assert.equal(result.plan.capitalUsd, 0, category);
    assert.equal(result.plan.gasUsd, 0, category);
    assert.equal(result.farm_steps.length, 5);
    const text = result.farm_steps.join(' ');
    for (const term of terms) assert.match(text, term, category);
    for (const step of result.farm_steps) {
      assert.ok(step.includes('Named Protocol'));
      assert.ok(step.length >= 20 && step.length <= 600);
      assert.equal(step, step.trim());
    }
    assert.ok(result.plan.activeMinutes > 0 && result.plan.monitorDays > 0);
    assert.match(result.plan.assumption, /assumption|assumed/i);
    assert.ok(result.plan.risks.length > 10);
  }
  for (const category of ['Lending', 'Dexs']) {
    const result = research.makePlan(p(category), 'research');
    assert.equal(result.plan.mode, 'conditional');
    assert.ok(result.plan.capitalUsd <= 10 && result.plan.gasUsd <= 9);
    assert.match(result.farm_steps.join(' '), /verify|verified/i);
    assert.match(result.farm_steps.join(' '), /exit|withdraw/i);
    assert.match(result.farm_steps.join(' '), /skip/i);
    if (category === 'Lending') {
      assert.match(result.farm_steps.join(' '), /actually offers a live official supply market/i);
      assert.match(result.farm_steps.join(' '), /no borrowing|do not borrow/i);
    } else {
      assert.match(result.farm_steps.join(' '), /slippage/i);
      assert.match(result.farm_steps.join(' '), /pool.*route|route.*pool/i);
    }
    for (const status of ['reference', 'review']) assert.equal(research.makePlan(p(category), status).plan.capitalUsd, 0);
  }
});
