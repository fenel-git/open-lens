import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { compileRadar } from './engine/research.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = dirname(fileURLToPath(import.meta.url));
const VENDOR_SHA256 = '9ca51b6e5cd84fe46cb0efa61e2ea99365a1fb0e21f2b75e6007f977f0dc326e';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
interface Options { input: string; output: string; noDossier?: boolean; sourceDir?: string }

export function parseArgs(args: string[], env: Record<string, string | undefined>) {
  const options = {input: '/input/snapshot.json', output: env.MAKEFUN_OUTPUT_DIR || '/output', noDossier: false};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--no-dossier') options.noDossier = true;
    else if (arg === '--input' || arg === '--output') {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} needs a path value`);
      options[arg === '--input' ? 'input' : 'output'] = value;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

/** Traverse only plain regular source files; copy no symlinks or hidden directories. */
function plainFiles(dir: string): {relative: string; size: number}[] {
  if (!lstatSync(dir).isDirectory()) throw new Error(`Not a directory: ${dir}`);
  const files: {relative: string; size: number}[] = [];
  const walk = (sub: string) => {
    for (const entry of readdirSync(join(dir, sub), {withFileTypes: true})) {
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(entry.name)) throw new Error(`Unsafe artifact name: ${entry.name}`);
      const rel = join(sub, entry.name), stat = lstatSync(join(dir, rel));
      if (stat.isDirectory()) walk(rel);
      else if (stat.isFile()) files.push({relative: rel, size: stat.size});
      else throw new Error(`Artifact must be a plain regular file: ${rel}`);
    }
  };
  walk('');
  return files.sort((a,b) => a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0);
}

/** Reject symlinks in every existing path component before writing outside the source tree. */
function pathWithoutSymlinks(path: string, label: string): string {
  const absolute = resolve(path), parts = absolute.slice(sep.length).split(sep).filter(Boolean);
  let current: string = sep;
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]);
    let info;
    try { info = lstatSync(current); }
    catch (error) {
      if ((error as {code?: string}).code === 'ENOENT') break;
      throw error;
    }
    if (info.isSymbolicLink()) throw new Error(`${label} path must not contain symlinks`);
    if (i < parts.length - 1 && !info.isDirectory()) throw new Error(`${label} parent path must be a directory`);
  }
  return absolute;
}

/** Validate every managed destination before any cleanup or write. */
function validateOutputTargets(output: string) {
  const outputInfo = (() => { try { return lstatSync(output); } catch (error) { if ((error as {code?: string}).code === 'ENOENT') return null; throw error; } })();
  if (outputInfo && !outputInfo.isDirectory()) throw new Error('Output must be a directory');
  const expected: Record<string, 'directory'|'file'> = {
    dashboard: 'directory', screenshots: 'directory', 'dossier.json': 'file', 'board.json': 'file', 'data.js': 'file',
  };
  for (const [name, kind] of Object.entries(expected)) {
    const path = join(output,name);
    let info;
    try { info = lstatSync(path); }
    catch (error) { if ((error as {code?: string}).code === 'ENOENT') continue; throw error; }
    if (info.isSymbolicLink()) throw new Error(`Managed output target must not be a symlink: ${name}`);
    if (kind === 'directory' ? !info.isDirectory() : !info.isFile()) throw new Error(`Managed output target has the wrong type: ${name}`);
  }
}

/** Structural image checks cannot prove browser provenance; capture/review is a separate human gate. */
export function inspectScreenshot(input: Uint8Array) {
  const bytes = Buffer.from(input);
  if (bytes.length > 512 * 1024) throw new Error('Screenshot exceeds the 512 KiB size cap');
  let width = 0, height = 0;
  const dimensions = () => {
    if (Math.min(width,height) < 800 || Math.max(width,height) > 1440) throw new Error(`Screenshot image dimensions ${width}x${height} must have short side >=800 and long side <=1440`);
  };
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    let at = 8, ended = false, header: Buffer | null = null;
    const idat: Buffer[] = [];
    const crc = (data: Uint8Array) => {
      let n = 0xffffffff;
      for (const b of data) { n ^= b; for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0); }
      return (n ^ 0xffffffff) >>> 0;
    };
    while (at < bytes.length) {
      if (at + 12 > bytes.length) throw new Error('Truncated PNG chunk');
      const length = bytes.readUInt32BE(at), end = at + length + 12;
      if (end > bytes.length) throw new Error('Truncated PNG data');
      const type = bytes.toString('ascii',at+4,at+8), data = bytes.subarray(at+8,at+8+length);
      if (crc(bytes.subarray(at+4,end-4)) !== bytes.readUInt32BE(end-4)) throw new Error('PNG CRC mismatch');
      if (!header && type !== 'IHDR') throw new Error('PNG must begin with IHDR');
      if (type === 'IHDR') {
        if (header || length !== 13) throw new Error('Invalid PNG IHDR');
        header = data; width = data.readUInt32BE(0); height = data.readUInt32BE(4); dimensions();
      } else if (type === 'IDAT') idat.push(data);
      else if (type === 'IEND') {
        if (length !== 0 || end !== bytes.length) throw new Error('Invalid PNG ending');
        ended = true;
      }
      at = end;
    }
    if (!ended || !header || !idat.length) throw new Error('Incomplete PNG image data');
    const depth = header[8], color = header[9], interlace = header[12];
    const channels = ({0:1,2:3,3:1,4:2,6:4} as Record<number,number>)[color];
    const depths = color === 0 ? [1,2,4,8,16] : color === 3 ? [1,2,4,8] : [8,16];
    if (!channels || !depths.includes(depth) || header[10] || header[11] || interlace > 1) throw new Error('Unsupported or invalid PNG encoding');
    const passes = interlace ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]];
    const rowBytes: number[] = [];
    for (const [x,y,dx,dy] of passes) {
      const w = Math.max(0,Math.ceil((width-x)/dx)), h = Math.max(0,Math.ceil((height-y)/dy));
      if (w && h) for (let i = 0; i < h; i++) rowBytes.push(1 + Math.ceil(w * depth * channels / 8));
    }
    const expected = rowBytes.reduce((sum,n) => sum+n,0);
    let raw: Buffer;
    try { raw = inflateSync(Buffer.concat(idat),{maxOutputLength:expected}); }
    catch { throw new Error('PNG image data is incomplete or invalid'); }
    if (raw.length !== expected) throw new Error('Incomplete PNG pixel rows');
    let cursor = 0;
    for (const size of rowBytes) { if (raw[cursor] > 4) throw new Error('Invalid PNG row filter'); cursor += size; }
    return {format:'png',width,height};
  }
  if (bytes[0] === 255 && bytes[1] === 216) {
    let at = 2, scanned = false, ended = false, frameComponents = 0;
    while (at < bytes.length) {
      if (bytes[at++] !== 255) throw new Error('Invalid JPEG marker');
      while (bytes[at] === 255) at++;
      const marker = bytes[at++];
      if (marker === 217) { ended = at === bytes.length; break; }
      if (marker === 0 || marker === 216) throw new Error('Invalid JPEG marker sequence');
      if (marker === 1 || marker >= 208 && marker <= 215) continue;
      if (at + 2 > bytes.length) throw new Error('Truncated JPEG segment');
      const length = bytes.readUInt16BE(at);
      if (length < 2 || at + length > bytes.length) throw new Error('Incomplete JPEG segment');
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) {
        if (length < 11) throw new Error('Incomplete JPEG frame');
        frameComponents = bytes[at+7];
        if (frameComponents < 1 || frameComponents > 4 || length !== 8 + 3 * frameComponents) throw new Error('Invalid JPEG frame components');
        height = bytes.readUInt16BE(at+3); width = bytes.readUInt16BE(at+5); dimensions();
      }
      at += length;
      if (marker === 218) {
        if (!frameComponents || length < 8) throw new Error('Incomplete JPEG scan header');
        const scanComponents = bytes[at-length+2];
        if (scanComponents < 1 || scanComponents > frameComponents || length !== 6 + 2 * scanComponents) throw new Error('Invalid JPEG scan header');
        let scanData = false;
        while (at < bytes.length) {
          if (bytes[at] !== 255) { scanData = true; at++; continue; }
          if (bytes[at+1] === 0) { scanData = true; at += 2; continue; }
          if (bytes[at+1] >= 208 && bytes[at+1] <= 215) { at += 2; continue; }
          break;
        }
        if (!scanData) throw new Error('JPEG scan contains no image data');
        scanned = true;
      }
    }
    if (!ended || !scanned || !width || !height) throw new Error('Incomplete JPEG image or missing scan');
    return {format:'jpeg',width,height};
  }
  throw new Error('Screenshot must be a whole PNG or JPEG image');
}

export function buildOutput(options: Options) {
  const source = realpathSync(options.sourceDir ?? ROOT), output = pathWithoutSymlinks(options.output,'Output');
  const within = (root: string, path: string) => { const rel = relative(root,path); return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !rel.startsWith(sep)); };
  if (within(realpathSync(ROOT), output) || within(source, output) || output === sep) throw new Error('Output must be outside the source repository, not a filesystem root');
  validateOutputTargets(output);
  if (sha256(readFileSync(join(ROOT, 'vendor/makefun-board.ts'))) !== VENDOR_SHA256) throw new Error('Official vendor digest mismatch');
  const snapshotBytes = readFileSync(options.input);
  const compiled = compileRadar(JSON.parse(snapshotBytes.toString('utf8')));
  const radar = {...compiled,meta:{...compiled.meta,snapshotSha256:sha256(snapshotBytes)}};
  if (radar.rows.length < 100 || radar.rows.length > 4000) throw new Error('Board needs 100–4000 snapshot rows');
  const files = plainFiles(join(source,'dashboard'));
  if (!files.some(f => f.relative === 'index.html') || !files.some(f => f.relative.endsWith('.css')) || !files.some(f => f.relative.endsWith('.js'))) throw new Error('Dashboard needs index.html, CSS and JS');
  const modelSource = readFileSync(join(source,'engine/research.ts'));
  const sourceBytes = files.reduce((sum,f) => sum + f.size, 0) + modelSource.length;
  if (sourceBytes >= 64000 || files.length + 1 > 400) throw new Error(`Dashboard + methodology exceeds source budget: ${sourceBytes} bytes`);
  const shots = join(source,'screenshots');
  if (!options.noDossier && (!existsSync(shots) || plainFiles(shots).length !== 3)) throw new Error('Normal execution requires 3 genuine screenshots; use --no-dossier only to bootstrap their capture');
  if (!options.noDossier) for (const file of plainFiles(shots)) {
    if (file.relative.includes(sep) || !/\.(png|jpe?g)$/i.test(file.relative)) throw new Error('Screenshots must be 3 top-level PNG/JPEG files');
    inspectScreenshot(readFileSync(join(shots,file.relative)));
  }
  mkdirSync(output,{recursive:true});
  pathWithoutSymlinks(output,'Output');
  validateOutputTargets(output);
  // Clear managed artifacts only, so a bootstrap cannot leave a stale dossier beside new data.
  for (const name of ['dashboard','screenshots','dossier.json']) rmSync(join(output,name),{recursive:true,force:true});
  cpSync(join(source,'dashboard'),join(output,'dashboard'),{recursive:true});
  writeFileSync(join(output,'dashboard/methodology.txt'),modelSource);
  const board = JSON.stringify({rows: radar.rows});
  if (Buffer.byteLength(board) > 8 * 1024 * 1024) throw new Error('Board exceeds 8 MiB');
  writeFileSync(join(output,'board.json'),board + '\n');
  const safeJson = JSON.stringify(radar).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  writeFileSync(join(output,'data.js'),`window.RADAR=${safeJson};\n`);
  let dossierBytes = 0;
  if (!options.noDossier) {
    cpSync(shots,join(output,'screenshots'),{recursive:true});
    const dossier = buildDossier(output,{text_max_bytes:65536,screenshots:{max:3,max_bytes:512*1024},dashboard:{max_files:400,max_bytes:4*1024*1024}});
    if (dossier.length > 1.5 * 1024 * 1024) throw new Error('Dossier exceeds competition limit of 1.5 MiB');
    if (JSON.parse(Buffer.from(dossier).toString('utf8')).text.includes('[Cut at ')) throw new Error('Dossier source was truncated; reduce dashboard source');
    writeFileSync(join(output,'dossier.json'),dossier);
    dossierBytes = dossier.length;
  }
  return {rows: radar.rows.length, covered: radar.audit.coveredCount, model: radar.validation.selectedModel, sourceBytes, dossierBytes, bootstrap: Boolean(options.noDossier)};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { console.log(JSON.stringify(buildOutput(parseArgs(process.argv.slice(2),process.env)))); }
  catch (error) { console.error(`Open Lens: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
