import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const work = new URL('..', import.meta.url).pathname;
const base = process.env.OPENLENS_TEST_TMP || process.env.TMPDIR;
const kit = process.env.TOKEN_RADAR_KIT;
assert(base, 'Set OPENLENS_TEST_TMP or TMPDIR to an isolated path outside the repository');
assert(kit, 'Set TOKEN_RADAR_KIT to the verified official kit');
const input = join(kit, 'input/snapshot.json');

test('offline bootstrap writes deterministic board/data and complete exact model audit without screenshots', async () => {
  const main = await import('../main.ts');
  const temp = mkdtempSync(join(base, 'backend-entry-test-'));
  try {
    const source = join(temp, 'source');
    mkdirSync(join(source, 'dashboard'), {recursive: true});
    // Synthetic frontend fixture, not a screenshot or deliverable UI.
    writeFileSync(join(source, 'dashboard/index.html'), '<!doctype html><title>Fixture</title><script src="../data.js"></script>');
    writeFileSync(join(source, 'dashboard/app.css'), 'body{color:#222}');
    writeFileSync(join(source, 'dashboard/app.js'), 'void window.RADAR;');
    mkdirSync(join(source, 'engine'));
    writeFileSync(join(source, 'engine/research.ts'), readFileSync(join(work, 'engine/research.ts')));
    const a = join(temp, 'one'), b = join(temp, 'two');
    assert.equal(typeof main.buildOutput, 'function');
    const result = main.buildOutput({input, output: a, noDossier: true, sourceDir: source});
    main.buildOutput({input, output: b, noDossier: true, sourceDir: source});
    assert.equal(result.rows, 758);
    for (const file of ['board.json','data.js','dashboard/methodology.txt','dashboard/index.html']) assert.deepEqual(readFileSync(join(a,file)), readFileSync(join(b,file)));
    assert.deepEqual(readFileSync(join(a,'dashboard/methodology.txt')), readFileSync(join(work,'engine/research.ts')));
    assert.ok(!readdirSync(a).includes('dossier.json'));
    assert.ok(!readdirSync(a).includes('screenshots'));
    const context = {window: {}};
    vm.runInNewContext(readFileSync(join(a,'data.js'),'utf8'), context);
    assert.equal(context.window.RADAR.rows.length, 758);
    assert.equal(context.window.RADAR.meta.snapshotSha256, createHash('sha256').update(readFileSync(input)).digest('hex'));
    assert.deepEqual(JSON.parse(readFileSync(join(a,'board.json'))).rows, JSON.parse(JSON.stringify(context.window.RADAR.rows)));
    assert.throws(() => main.buildOutput({input, output: join(temp,'strict'), sourceDir: source}), /genuine screenshots|screenshots/i);
    assert.deepEqual(main.parseArgs(['--input',input,'--output',a,'--no-dossier'], {}), {input,output:a,noDossier:true});
    assert.deepEqual(main.parseArgs([], {MAKEFUN_OUTPUT_DIR:b}), {input:'/input/snapshot.json', output:b, noDossier:false});
    assert.throws(() => main.parseArgs(['--output'], {}), /value/i);
    assert.throws(() => main.parseArgs(['--unknown'], {}), /unknown/i);
  } finally { rmSync(temp,{recursive:true,force:true}); }
});

test('buildOutput rejects symlinked output roots and managed write targets before mutation', async () => {
  const main = await import('../main.ts');
  const temp = mkdtempSync(join(base, 'backend-path-safety-'));
  try {
    const external = join(temp,'external'); mkdirSync(external);
    const linkedOutput = join(temp,'linked-output'); symlinkSync(external,linkedOutput);
    assert.throws(() => main.buildOutput({input,output:linkedOutput,noDossier:true}), /symlink|symbolic|path/i);
    assert.deepEqual(readdirSync(external), [], 'a symlinked output root must remain untouched');

    for (const name of ['board.json','data.js']) {
      const out = join(temp,`out-${name}`); mkdirSync(out);
      const protectedFile = join(temp,`protected-${name}`); writeFileSync(protectedFile,'keep-me');
      symlinkSync(protectedFile,join(out,name));
      assert.throws(() => main.buildOutput({input,output:out,noDossier:true}), /symlink|symbolic|path/i);
      assert.equal(readFileSync(protectedFile,'utf8'),'keep-me',`${name} symlink target must not be overwritten`);
      assert.deepEqual(readdirSync(out),[name],`${name} symlink must be rejected before creating managed output`);
    }
  } finally { rmSync(temp,{recursive:true,force:true}); }
});
