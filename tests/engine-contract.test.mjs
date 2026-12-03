import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import * as research from '../engine/research.ts';

const kit = process.env.TOKEN_RADAR_KIT;
assert(kit, 'Set TOKEN_RADAR_KIT to the verified official kit');
const snapshot = JSON.parse(readFileSync(join(kit,'input/snapshot.json'), 'utf8'));

test('compileRadar covers the entire frozen snapshot with ranked conditional values and honest statuses', () => {
  assert.equal(typeof research.compileRadar, 'function', 'the shared RADAR compiler must exist');
  const untouched = JSON.stringify(snapshot);
  const radar = research.compileRadar(snapshot);
  assert.equal(JSON.stringify(snapshot), untouched, 'no input mutation');
  assert.equal(radar.rows.length, 758);
  assert.equal(new Set(radar.rows.map(p => p.slug)).size, 758);
  assert.equal(radar.audit.inputCount, 758);
  assert.equal(radar.audit.watchlistCount, 40);
  assert.equal(radar.audit.coveredCount, 40);
  assert.equal(Object.values(radar.audit.counts).reduce((a,b) => a+b, 0), 758);
  assert.equal(radar.meta.asOf, snapshot.as_of);
  assert.equal(radar.meta.source, snapshot.source);
  assert.equal(radar.meta.floorUsd, snapshot.floor_usd);
  assert.match(radar.meta.disclaimer, /conditional/i);
  assert.ok(new Set(radar.rows.map(p => p.implied_value_usd)).size > 1);
  radar.rows.forEach((row, i) => {
    assert.equal(row.rank, i+1);
    assert.ok(Number.isSafeInteger(row.implied_value_usd) && row.implied_value_usd > 0 && row.implied_value_usd <= 1e14);
    if (i) assert.ok(row.implied_value_usd <= radar.rows[i-1].implied_value_usd);
    const original = snapshot.protocols.find(p => p.slug === row.slug);
    for (const key of Object.keys(original)) assert.deepEqual(row[key], original[key]);
    assert.equal(row.watchlist, snapshot.watchlist.includes(row.slug));
    assert.ok(['research','reference','review'].includes(row.status));
    if (row.status === 'research') assert.ok(!row.gecko_id && !row.symbol && !(row.mcap_usd > 0));
    assert.ok(row.rangeLow > 0 && row.rangeLow <= row.implied_value_usd);
    assert.ok(row.rangeHigh >= row.implied_value_usd);
    assert.ok(row.peerCount >= row.peers.length && row.peers.length <= 5);
    for (const peer of row.peers) {
      assert.notEqual(peer.slug, row.slug);
      assert.ok(peer.mcap_usd > 0 && peer.tvl_usd > 0);
      assert.equal(snapshot.protocols.find(p => p.slug === peer.slug).mcap_usd, peer.mcap_usd);
      const ownGroup = radar.validation.groups.find(g => g.slugs.includes(row.slug));
      if (ownGroup) assert.ok(!ownGroup.slugs.includes(peer.slug));
    }
    assert.equal(row.farm_steps.length, 5);
    for (const step of row.farm_steps) assert.ok(step.length >= 20 && step.length <= 600, `${row.slug}: ${step.length}`);
    if (row.status !== 'research') assert.equal(row.plan.capitalUsd, 0);
    assert.equal(row.drivers.tvl, row.tvl_usd);
    assert.equal(row.drivers.growth, row.change_7d);
  });
  const reverse = research.compileRadar({...snapshot, protocols: [...snapshot.protocols].reverse(), watchlist: [...snapshot.watchlist].reverse()});
  assert.deepEqual(reverse, radar);
  assert.match(radar.validation.notes.join(' '), /survivor bias/i);
  assert.match(radar.validation.notes.join(' '), /not operating age/i);
});
