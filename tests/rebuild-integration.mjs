import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync, lstatSync, existsSync, writeFileSync} from 'node:fs';
import {resolve, join, relative, basename} from 'node:path';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const project = resolve(fileURLToPath(new URL('..', import.meta.url)));
const kit = process.env.TOKEN_RADAR_KIT;
assert(kit, 'Set TOKEN_RADAR_KIT to the verified official kit');
const output = resolve(process.argv[2] || 'out');
assert(existsSync(join(output, 'board.json')), 'The entry has not produced board.json');
const snapshotBytes = readFileSync(join(kit, 'input/snapshot.json'));
const snapshot = JSON.parse(snapshotBytes);
const boardBytes = readFileSync(join(output, 'board.json'));
assert(boardBytes.length <= 8 * 1024 * 1024, 'Board exceeds the official byte cap');
const board = JSON.parse(boardBytes);
assert(Array.isArray(board.rows), 'Board must have a rows array');
const rows = board.rows;
assert(rows.length >= 100 && rows.length <= 4000, 'Board row count is outside the official range');
const inputBySlug = new Map(snapshot.protocols.map(p => [p.slug, p]));
assert.equal(new Set(rows.map(p => p.slug)).size, rows.length, 'Duplicate board slug');
const ranked = [...rows].sort((a, b) => a.rank - b.rank);
for (const [index, row] of ranked.entries()) {
  const input = inputBySlug.get(row.slug);
  assert(input, `Invented protocol: ${row.slug}`);
  assert.equal(row.rank, index + 1, 'Ranks must be contiguous and unique');
  assert(Number.isSafeInteger(row.implied_value_usd) && row.implied_value_usd > 0 && row.implied_value_usd <= 1e14);
  if (index) assert(ranked[index - 1].implied_value_usd >= row.implied_value_usd);
  assert.equal(row.name, input.name);
  assert(Array.isArray(row.farm_steps) && row.farm_steps.length >= 3 && row.farm_steps.length <= 12);
  for (const step of row.farm_steps) assert(typeof step === 'string' && step.trim().length >= 20 && step.trim().length <= 600);
}
assert(new Set(rows.map(p => p.implied_value_usd)).size > 1, 'A constant value board is not a ranking');
for (const slug of snapshot.watchlist) assert(rows.some(p => p.slug === slug), `Watchlist omission: ${slug}`);

const sandbox = {window: {}};
vm.runInNewContext(readFileSync(join(output, 'data.js'), 'utf8'), sandbox, {timeout: 5000});
const radar = JSON.parse(JSON.stringify(sandbox.window.RADAR));
assert(radar && radar.meta && radar.audit && radar.validation, 'Missing research model data');
assert.deepEqual(radar.rows, rows, 'Dashboard and official board rows differ');
assert.equal(radar.meta.asOf, snapshot.as_of);
assert.equal(radar.audit.inputCount, snapshot.protocols.length);
assert.equal(radar.audit.watchlistCount, snapshot.watchlist.length);
assert.equal(radar.audit.coveredCount, snapshot.watchlist.length);
assert.equal(Object.values(radar.audit.counts).reduce((a, b) => a + b, 0), snapshot.protocols.length);
for (const row of rows) {
  assert(['research', 'reference', 'review'].includes(row.status));
  assert.equal(row.watchlist, snapshot.watchlist.includes(row.slug));
  if (row.gecko_id || row.symbol) assert.notEqual(row.status, 'research', 'A recorded token may be a reference or a derivative under review, never a tokenless prospect');
  assert(row.rangeLow > 0 && row.rangeHigh >= row.rangeLow);
  assert(row.plan.capitalUsd >= 0 && row.plan.capitalUsd <= 10);
  assert(row.plan.gasUsd >= 0 && row.plan.gasUsd <= 9);
  assert(row.plan.activeMinutes > 0 && row.plan.monitorDays >= 0);
  assert(typeof row.plan.assumption === 'string' && row.plan.assumption.length > 20);
  assert((typeof row.plan.risks === 'string' && row.plan.risks.trim().length > 20) || (Array.isArray(row.plan.risks) && row.plan.risks.length > 0 && row.plan.risks.every(risk => typeof risk === 'string' && risk.trim().length > 0)), 'Every plan must provide meaningful human-readable risk and exit text');
  assert(Array.isArray(row.peers) && row.peers.every(p => inputBySlug.has(p.slug)));
  if (/^(CDP|Basis Trading|Insurance|Governance Incentives|Risk Curators|RWA|CEX)$/i.test(row.category || '')) {
    assert.equal(row.plan.capitalUsd, 0, 'High-risk categories must be research-only by default');
    assert.equal(row.plan.gasUsd, 0, 'Read-only planning should not invent a gas bill');
  }
}
assert(radar.validation.groupCount > 0 && radar.validation.metrics.length >= 2);
assert(radar.validation.metrics.some(m => m.model === radar.validation.selectedModel));
assert(radar.validation.split.train > 0 && radar.validation.split.selection > 0 && radar.validation.split.test > 0);
for (const metric of radar.validation.metrics) {
  for (const part of ['selection', 'holdout']) {
    assert(metric[part].n > 0);
    assert(Number.isFinite(metric[part].medianLogError) && metric[part].medianLogError >= 0);
    assert(Number.isFinite(metric[part].medianFactorError) && metric[part].medianFactorError >= 1);
  }
}

function regularTree(directory) {
  const files = [];
  for (const name of readdirSync(directory).sort()) {
    assert(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name), `Unsafe output name: ${name}`);
    const path = join(directory, name);
    const info = lstatSync(path);
    assert(!info.isSymbolicLink(), 'Output must not contain symlinks');
    if (info.isDirectory()) files.push(...regularTree(path));
    else { assert(info.isFile()); files.push(path); }
  }
  return files;
}
const dashboard = join(output, 'dashboard');
const files = regularTree(dashboard);
assert(existsSync(join(dashboard, 'index.html')) && files.some(p => p.endsWith('.css')) && files.some(p => p.endsWith('.js')));
assert(files.length <= 400);
const dashboardBytes = files.reduce((sum, path) => sum + statSync(path).size, 0);
assert(dashboardBytes < 64000, 'Dashboard source must fit whole in the dossier text budget');
for (const path of files) {
  const text = readFileSync(path, 'utf8');
  if (path.endsWith('.css')) assert(!/https?:\/\//i.test(text), 'CSS must be offline');
  if (path.endsWith('.html')) assert(!/<[^>]+\s[\w:-]+\s*=\s*["'][^"']*https?:\/\//i.test(text), 'HTML attributes must be offline');
  if (path.endsWith('.js')) assert(!/(?:\bimport\s*\(\s*|\b(?:import|export)[^;\n]*?\bfrom\s*|\brequire\s*\(\s*)["']https?:\/\//.test(text), 'Remote JavaScript import');
}
assert.equal(readFileSync(join(project, 'vendor/makefun-board.ts')).equals(readFileSync(join(kit, 'starter/vendor/makefun-board.ts'))), true, 'Official vendor builder changed');
const screenshots = regularTree(join(output, 'screenshots'));
assert(screenshots.length >= 3 && screenshots.length <= 4);
function imageDimensions(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    assert(bytes.length >= 24); return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'Screenshot is neither PNG nor JPEG');
  let offset = 2;
  while (offset < bytes.length - 3) {
    assert.equal(bytes[offset++], 255);
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if ([0xd8,0x01,0xd0,0xd1,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7].includes(marker)) continue;
    assert(![0xd9,0xda].includes(marker), 'No JPEG dimensions before image stream');
    const length = bytes.readUInt16BE(offset);
    assert(length >= 2 && offset + length <= bytes.length);
    if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
      return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
    }
    offset += length;
  }
  assert.fail('No valid image dimensions');
}
const imageReport = screenshots.map(path => {
  const bytes = readFileSync(path); assert(bytes.length <= 524288);
  const [width, height] = imageDimensions(bytes);
  assert(Math.max(width, height) <= 1440 && Math.min(width, height) >= 800);
  return {file: relative(output, path), bytes: bytes.length, width, height};
});
const {buildDossier} = await import('../vendor/makefun-board.ts');
const dossierBytes = readFileSync(join(output, 'dossier.json'));
assert(dossierBytes.length <= 1572864);
assert(dossierBytes.equals(Buffer.from(buildDossier(output, {text_max_bytes: 65536}))), 'Dossier differs from unchanged official builder');
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const outputFiles = regularTree(output);
const report = {
  scope: 'Local contract verification, not a server judge score',
  rows: rows.length, watchlistCovered: snapshot.watchlist.length,
  inputSha256: createHash('sha256').update(snapshotBytes).digest('hex'),
  dashboardBytes, dossierBytes: dossierBytes.length,
  images: imageReport, selectedModel: radar.validation.selectedModel,
  validation: radar.validation, counts: radar.audit.counts,
  outputHashes: Object.fromEntries(outputFiles.map(path => [relative(output, path), digest(path)]))
};
const reportPath = process.env.OPENLENS_GATE_REPORT || resolve(output, '..', basename(output) + '-local-checks.json');
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ok: true, report: reportPath, rows: report.rows, covered: report.watchlistCovered, dashboardBytes, dossierBytes: report.dossierBytes, images: imageReport, selectedModel: report.selectedModel}));
