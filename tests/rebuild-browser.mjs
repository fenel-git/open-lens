import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';

const output = resolve(process.argv[2] || 'out');
assert(existsSync(join(output, 'dashboard/index.html')), 'Build the new dashboard before the browser test');
const workspace = process.env.OPENLENS_BROWSER_DIR;
assert(workspace, 'Set OPENLENS_BROWSER_DIR to an isolated directory outside the repository');
const browserDir = resolve(workspace);
mkdirSync(browserDir, {recursive: true});
const profile = mkdtempSync(join(browserDir, 'profile-'));
const downloads = mkdtempSync(join(browserDir, 'downloads-'));
const chromeBin = process.env.CHROMIUM_BIN || '/usr/bin/google-chrome';
const child = spawn(chromeBin, [
  '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--remote-debugging-port=0', '--remote-allow-origins=*',
  '--user-data-dir=' + profile, 'about:blank'
], {stdio: ['ignore', 'ignore', 'pipe']});
let chromeErrors = '';
child.stderr.on('data', chunk => { chromeErrors += chunk; });
const pause = duration => new Promise(done => setTimeout(done, duration));
const report = {scope: 'Real local Chromium integration checks; not an official judge score', checks: {}, runtimeErrors: [], networkRequests: [], screenshots: []};
function parseCSV(text) {
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i+1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\r' && text[i+1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (quoted) throw new Error('Unterminated quoted CSV field');
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}
let socket;
const pending = new Map();
let sequence = 0;
try {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let attempt = 0; attempt < 180 && !existsSync(portFile); attempt++) {
    assert(child.exitCode === null, 'Chromium exited before startup');
    await pause(100);
  }
  assert(existsSync(portFile), 'Chromium did not publish its CDP port');
  const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  assert(Number.isInteger(port) && port > 0);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const tab = targets.find(target => target.type === 'page');
  assert(tab && tab.webSocketDebuggerUrl);
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.fail(Error(JSON.stringify(message.error)));
      else entry.done(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      report.runtimeErrors.push(details.exception?.description || details.text);
    } else if (message.method === 'Network.requestWillBeSent') {
      const url = message.params.request.url;
      if (/^https?:/i.test(url)) report.networkRequests.push(url);
    }
  };
  const send = (method, params = {}) => new Promise((done, fail) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); fail(Error('CDP timeout: ' + method)); }, 15000);
    pending.set(id, {done, fail, timer});
    socket.send(JSON.stringify({id, method, params}));
  });
  const evaluate = async expression => {
    const answer = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    assert(!answer.exceptionDetails, JSON.stringify(answer.exceptionDetails));
    return answer.result.value;
  };
  const settle = () => evaluate('document.fonts.ready.then(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))');
  const setSelect = async (id, value) => evaluate(`(()=>{const element=document.getElementById(${JSON.stringify(id)});if(!element)throw Error('Missing control '+${JSON.stringify(id)});element.value=${JSON.stringify(value)};element.dispatchEvent(new Event('change',{bubbles:true}));return element.value;})()`);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const rowCount = () => evaluate('document.querySelectorAll("#radar-rows tr[data-slug]").length');
  const visible = selector => evaluate(`(()=>{const element=document.querySelector(${JSON.stringify(selector)});return !!element&&getComputedStyle(element).display!=='none'&&element.getBoundingClientRect().height>0;})()`);
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1440, deviceScaleFactor: 1, mobile: false});
  await send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: downloads});
  await send('Page.navigate', {url: pathToFileURL(join(output, 'dashboard/index.html')).href});
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await evaluate('!!window.RADAR && document.querySelectorAll("#radar-rows tr[data-slug]").length>0')) break;
    await pause(100);
  }
  await settle();
  const total = await evaluate('window.RADAR.rows.length');
  const initial = await rowCount();
  assert(total >= 100 && initial >= 100 && initial <= total);
  report.checks.initialRows = initial;
  report.checks.dataRows = total;
  assert.equal(await evaluate('document.querySelector("#status").value'), 'research');
  const saveScreenshot = async filename => {
    await settle();
    const image = await send('Page.captureScreenshot', {
      format: 'jpeg', quality: 86, captureBeyondViewport: false,
      clip: {x: 0, y: 0, width: 1440, height: 1440, scale: 1}
    });
    const bytes = Buffer.from(image.data, 'base64');
    assert(bytes.length <= 524288, 'Screenshot too large');
    const screenshotDir = resolve('screenshots');
    mkdirSync(screenshotDir, {recursive: true});
    writeFileSync(join(screenshotDir, filename), bytes);
    report.screenshots.push({name: filename, bytes: bytes.length, width: 1440, height: 1440});
  };
  await saveScreenshot('1-board.jpg');

  const lending = await evaluate('window.RADAR.rows.find(row=>row.status==="research"&&row.category==="Lending")');
  assert(lending, 'Snapshot must have a lending research row for the detail test');
  await setSelect('category', lending.category);
  const filtered = await rowCount();
  assert(filtered > 0 && filtered < initial);
  await evaluate(`(()=>{const row=[...document.querySelectorAll('#radar-rows tr[data-slug]')].find(element=>element.dataset.slug===${JSON.stringify(lending.slug)});if(!row)throw Error('Lending row not rendered');row.click();})()`);
  await settle();
  assert((await evaluate('document.querySelector("#detail-name").textContent')).includes(lending.name));
  const steps = await evaluate('[...document.querySelectorAll("#farm-steps li")].map(element=>element.textContent)');
  assert.equal(steps.length, 5);
  assert(steps.join(' ').includes(lending.name), 'Farm plan should name the actual protocol');
  const layout = await evaluate(`(()=>{
    const pane=document.querySelector('#protocol-detail').getBoundingClientRect();
    return [...document.querySelectorAll('#farm-steps li')].map(element=>{
      const rect=element.getBoundingClientRect();
      return {top:rect.top,bottom:rect.bottom,font:parseFloat(getComputedStyle(element).fontSize),visible:rect.top>=Math.max(0,pane.top)&&rect.bottom<=Math.min(innerHeight,pane.bottom)};
    });
  })()`);
  assert(layout.every(step => step.visible && step.font >= 13), 'All five steps must be readable inside the screenshot viewport and detail pane: ' + JSON.stringify(layout));
  report.checks.detailPlan = {protocol: lending.name, steps: steps.length, layout};
  await saveScreenshot('2-detail.jpg');

  await evaluate(`(()=>{const search=document.querySelector('#query');search.value=${JSON.stringify(lending.name)};search.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  assert(await rowCount() > 0 && await rowCount() <= filtered);
  report.checks.search = await rowCount();
  const hash = await evaluate('location.hash');
  assert(hash.length > 1, 'Controls must persist route state in the hash');
  await send('Page.reload');
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate('!!window.RADAR&&!!document.querySelector("#query")&&document.querySelectorAll("#radar-rows tr[data-slug]").length>0')) break;
    await pause(100);
  }
  await settle();
  assert.equal(await evaluate('document.querySelector("#category").value'), lending.category);
  assert.equal(await evaluate('document.querySelector("#query").value'), lending.name);
  report.checks.routeReload = true;
  await evaluate('document.querySelector("#query").value="";document.querySelector("#query").dispatchEvent(new Event("input",{bubbles:true}))');
  const nameSort = await evaluate('[...document.querySelector("#sort").options].find(option=>/name/i.test(option.value+" "+option.textContent))?.value');
  assert(nameSort, 'Name sort option missing');
  await setSelect('sort', nameSort);
  const renderedNames = await evaluate('[...document.querySelectorAll("#radar-rows tr[data-slug]")].map(element=>window.RADAR.rows.find(row=>row.slug===element.dataset.slug).name)');
  assert.deepEqual(renderedNames, [...renderedNames].sort((a, b) => a.localeCompare(b, 'en')));
  report.checks.nameSort = true;
  const expectedCsvRows = await evaluate(`([...document.querySelectorAll('#radar-rows tr[data-slug]')].map(el=>{const r=window.RADAR.rows.find(row=>row.slug===el.dataset.slug);return {slug:r.slug,name:r.name,rank:r.rank,farm_steps:r.farm_steps.join(' | ')};}))`);
  await click('#export-csv');
  let downloaded;
  for (let attempt = 0; attempt < 100; attempt++) {
    downloaded = readdirSync(downloads).find(name => name.endsWith('.csv'));
    if (downloaded) break;
    await pause(100);
  }
  assert(downloaded, 'No CSV download observed');
  const csv = readFileSync(join(downloads, downloaded), 'utf8');
  assert(csv.includes(lending.name) && /farm/i.test(csv));
  const parsedCsv = parseCSV(csv), header = parsedCsv.shift();
  if (header?.length) header[0] = header[0].replace(/^\uFEFF/,'');
  const slugColumn = header.indexOf('slug'), nameColumn = header.indexOf('name');
  const rankColumn = header.indexOf('global_rank'), stepsColumn = header.indexOf('farm_steps');
  assert([slugColumn,nameColumn,rankColumn,stepsColumn].every(i=>i>=0), 'CSV is missing required columns');
  assert.equal(parsedCsv.length, expectedCsvRows.length, 'CSV must contain every visible filtered row and no stale/extra rows');
  assert.deepEqual(parsedCsv.map(row=>row[slugColumn]), expectedCsvRows.map(row=>row.slug));
  assert.deepEqual(parsedCsv.map(row=>row[nameColumn]), expectedCsvRows.map(row=>row.name));
  assert.deepEqual(parsedCsv.map(row=>row[rankColumn]), expectedCsvRows.map(row=>String(row.rank)));
  assert.deepEqual(parsedCsv.map(row=>row[stepsColumn]), expectedCsvRows.map(row=>row.farm_steps));
  report.checks.csv = {bytes: Buffer.byteLength(csv), file: downloaded, rows: parsedCsv.length};

  await setSelect('category', '');
  await evaluate('document.querySelector("#watchlist").checked=true;document.querySelector("#watchlist").dispatchEvent(new Event("change",{bubbles:true}))');
  const watchlistRows = await rowCount();
  const expectedWatchlist = await evaluate('window.RADAR.rows.filter(row=>row.watchlist&&row.status==="research").length');
  assert.equal(watchlistRows, expectedWatchlist);
  assert(watchlistRows > 0 && watchlistRows < initial);
  report.checks.watchlistFilter = watchlistRows;
  const firstWatchlist = await evaluate('document.querySelector("#radar-rows tr[data-slug]").dataset.slug');
  await click(`#radar-rows tr[data-slug="${firstWatchlist}"]`);
  await saveScreenshot('3-filtered.jpg');

  await click('[data-view="method"]');
  assert(await visible('#view-method'));
  assert(/hold.?out|held.?out|selection|median|factor/i.test(await evaluate('document.querySelector("#view-method").textContent')));
  report.checks.methodView = true;
  await click('[data-view="audit"]');
  assert(await visible('#view-audit'));
  const audit = await evaluate('document.querySelector("#view-audit").textContent');
  const auditWatchlist = await evaluate('window.RADAR.audit.watchlistCount');
  assert(audit.includes(String(total)) && audit.includes(String(auditWatchlist)), JSON.stringify({total,auditWatchlist,auditText:audit.slice(0,2500)}));
  report.checks.auditView = true;
  await click('[data-view="board"]');
  await setSelect('category', '');
  await evaluate('document.querySelector("#watchlist").checked=false;document.querySelector("#watchlist").dispatchEvent(new Event("change",{bubbles:true}))');
  await setSelect('status', 'reference');
  const references = await rowCount();
  assert(references > 0);
  report.checks.referenceRows = references;
  await setSelect('status', 'research');
  await setSelect('category', 'Lending');
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
  await evaluate('document.querySelector("#farm-steps li:last-child").scrollIntoView({block:"end",inline:"nearest"})');
  await settle();
  const lastStep = await evaluate('(()=>{const rect=document.querySelector("#farm-steps li:last-child").getBoundingClientRect();return {top:rect.top,bottom:rect.bottom,visible:rect.top>=0&&rect.bottom<=innerHeight};})()');
  assert(lastStep.visible, JSON.stringify(lastStep));
  report.checks.lastStepAt900px = lastStep;
  await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
  await settle();
  const mobileWidth = await evaluate('document.documentElement.scrollWidth');
  assert(mobileWidth <= 391, 'Mobile page overflows horizontally: ' + mobileWidth);
  report.checks.mobileWidth = mobileWidth;
  assert.deepEqual(report.runtimeErrors, []);
  assert.deepEqual(report.networkRequests, []);
  const reportPath = process.env.OPENLENS_BROWSER_REPORT || join(browserDir, 'browser-report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ok: true, report: reportPath, checks: report.checks, screenshots: report.screenshots}));
} catch (error) {
  const failure = {message: error.message, runtimeErrors: report.runtimeErrors, networkRequests: report.networkRequests, chromeExited: child.exitCode, chromeDiagnosticBytes: chromeErrors.length};
  writeFileSync(join(browserDir, 'browser-failure.json'), JSON.stringify(failure, null, 2) + '\n');
  throw error;
} finally {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  socket?.close();
  child.kill('SIGTERM');
}
