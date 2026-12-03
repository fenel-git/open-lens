import test from 'node:test';
import assert from 'node:assert/strict';
import { groupReferences } from '../engine/research.ts';

const record = (slug, extra = {}) => ({slug, name: slug, category: 'Lending', chains: ['Ethereum'], tvl_usd: 100, mcap_usd: 200, gecko_id: null, symbol: null, listed_at: null, change_7d: null, ...extra});

test('token identities join transitively, case-insensitively, without summing overlapping TVL', () => {
  const rows = [
    record('small', {gecko_id: 'Token-A', symbol: 'ALPHA'}),
    record('largest', {gecko_id: 'token-a', symbol: 'BETA', tvl_usd: 500}),
    record('bridge-identity', {symbol: 'beta', gecko_id: 'Token-B', mcap_usd: null}),
    record('third', {gecko_id: 'TOKEN-B', tvl_usd: 400}),
    record('separate', {gecko_id: 'other', tvl_usd: 300}),
    record('unpriced', {gecko_id: 'unpriced', mcap_usd: null}),
    record('zero-cap', {symbol: 'ZERO', mcap_usd: 0}),
  ];
  const groups = groupReferences(rows);
  assert.equal(groups.length, 2);
  const joined = groups.find(g => g.slugs.includes('small'));
  assert.deepEqual(joined.slugs, ['bridge-identity', 'largest', 'small', 'third']);
  assert.equal(joined.representative.slug, 'largest');
  assert.equal(joined.representative.tvl_usd, 500);
  assert.deepEqual(groupReferences([...rows].reverse()), groups);
});
