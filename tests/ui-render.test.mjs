import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const context = {module:{exports:{}},URLSearchParams,Intl,console};
vm.runInNewContext(readFileSync(new URL('../dashboard/app.js',import.meta.url),'utf8'),context);
const ui = context.module.exports;

// Minimal DOM adapter — TESTS ONLY, not browser/screenshot evidence.
class Node {
  constructor(tag='div') { this.tagName=tag; this.children=[]; this.attributes={}; this._text=''; this.dataset={}; this.events={}; this.value=''; this.checked=false; }
  set textContent(value) { this._text=String(value); this.children=[]; }
  get textContent() { return this._text+this.children.map(child=>child.textContent).join(' '); }
  set innerHTML(_) { throw new Error('Unsafe HTML sink used'); }
  append(...nodes) { for (const node of nodes) { node.parent=this; this.children.push(node); } }
  replaceChildren(...nodes) { this._text=''; this.children=[]; this.append(...nodes); }
  setAttribute(key,value) { this.attributes[key]=String(value); if(key.startsWith('data-')) this.dataset[key.slice(5)]=String(value); }
  addEventListener(name,fn) { (this.events[name] ||= []).push(fn); }
  dispatch(name,event={}) { for (const fn of this.events[name] || []) fn({target:this,preventDefault(){},...event}); }
  focus() { this.focused=true; }
  click() { this.dispatch('click'); }
  remove() { if(this.parent) this.parent.children=this.parent.children.filter(node=>node!==this); }
  scrollIntoView() { this.scrolled=true; }
}
const doc = {createElement:tag=>new Node(tag)};
const descendants = node => [node,...node.children.flatMap(descendants)];
const byId = (node,id) => descendants(node).find(child=>child.id===id);
// SYNTHETIC INPUT — TESTS ONLY. No fabricated protocol claims.
const row = {slug:'test-only',name:'<img src=x onerror=alert(1)> TEST ONLY',category:'Lending',chains:['TEST CHAIN'],status:'reference',watchlist:true,rank:9,implied_value_usd:1234,rangeLow:200,rangeHigh:4000,mcap_usd:5432,tvl_usd:300,change_7d:null,drivers:{listingDays:44,growthMissing:true,ageMissing:false},peerCount:1,peers:[{slug:'test-peer',name:'TEST ONLY PEER',tvl_usd:100,mcap_usd:200}],plan:{mode:'read-only',capitalUsd:0,gasUsd:0,activeMinutes:25,monitorDays:7,assumption:'TEST ONLY assumption; not live fees.',risks:['TEST ONLY exit condition','TEST ONLY loss risk']},farm_steps:[1,2,3,4,5].map(i=>`TEST ONLY product-specific action ${i} for test-only.`)};

test('detail renders all five original actions with readable budgets and recorded-token separation using text nodes', () => {
  assert.equal(typeof ui.renderDetail,'function','renderDetail must be implemented');
  const host = new Node();
  ui.renderDetail(doc,host,row);
  assert.equal(byId(host,'detail-name').textContent,row.name);
  const steps = byId(host,'farm-steps');
  assert.equal(steps.tagName,'ol');
  assert.deepEqual(steps.children.map(child=>child.textContent),row.farm_steps);
  assert.ok(host.textContent.includes('Token-recorded reference'));
  for (const label of ['Conditional token value','Recorded token MCAP','Capital at risk','Total gas','Active time','Monitor','Time tracked','not a guaranteed interval','TEST ONLY assumption','TEST ONLY loss risk']) assert.ok(host.textContent.includes(label),label);
  assert.equal(descendants(host).filter(node=>node.tagName==='img').length,0);
  ui.renderDetail(doc,host,null);
  assert.ok(host.textContent.includes('No protocol selected'));
  assert.equal(byId(host,'farm-steps'),undefined);
});

test('detail labels empirical ranges unavailable when calibration is missing', () => {
  const host = new Node();
  ui.renderDetail(doc,host,{...row,rangeLow:null,rangeHigh:null});
  assert.ok(host.textContent.includes('No calibration'));
  assert.ok(host.textContent.includes('range n/a'));
  assert.ok(!host.textContent.includes('Not recorded – Not recorded'));
});

test('method and audit views report supplied metrics and missingness rather than inventing validation results', () => {
  assert.equal(typeof ui.renderEvidence,'function','renderEvidence must be implemented');
  const method = new Node(); const audit = new Node();
  const data = {meta:{asOf:'TEST ONLY DATE',source:'TEST ONLY SOURCE',snapshotSha256:'TEST ONLY DIGEST',modelLabel:'TEST ONLY MODEL',floorUsd:50,disclaimer:'TEST ONLY disclaimer'},rows:[row],audit:{inputCount:1,watchlistCount:1,coveredCount:1,counts:{research:0,reference:1,review:0},notes:['TEST ONLY audit note']},validation:{method:'TEST ONLY group method',groupCount:10,split:{train:6,selection:2,test:2},selectedModel:'TEST ONLY baseline',metrics:[{model:'TEST ONLY baseline',selection:{n:2,medianLogError:0.75,medianFactorError:2.12},holdout:{n:2,medianLogError:0.85,medianFactorError:2.34}},{model:'TEST ONLY missing',selection:null,holdout:{n:0,medianLogError:null,medianFactorError:null}}],notes:['TEST ONLY validation note']}};
  ui.renderEvidence(doc,method,audit,data);
  for (const label of ['TEST ONLY group method','TEST ONLY baseline','2.34×','Unavailable','TEST ONLY validation note','survivor bias','time tracked']) assert.ok(method.textContent.includes(label),label);
  for (const label of ['TEST ONLY SOURCE','TEST ONLY DIGEST','TEST ONLY audit note','1 / 1','Token-recorded reference']) assert.ok(audit.textContent.includes(label),label);
  assert.ok(!method.textContent.includes('null×'));
  assert.ok(!method.textContent.includes('0.00×'));
});

test('offline app wires the shared RADAR interface, filters, row keyboard selection, tabs, hash restoration and CSV download', async () => {
  assert.equal(typeof ui.mount,'function','mount must be implemented');
  const html = readFileSync(new URL('../dashboard/index.html',import.meta.url),'utf8');
  const css = readFileSync(new URL('../dashboard/app.css',import.meta.url),'utf8');
  assert.ok(html.includes('src="../data.js"'));
  assert.ok(!/https?:\/\//.test(html+css));
  const body = new Node('body');
  for (const match of html.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/g)) { const n=new Node(match[1]); n.id=match[2]; body.append(n); }
  const tabs = ['board','method','audit'].map(view=>{const n=new Node('button'); n.dataset.view=view; body.append(n); return n;});
  const d = {body,createElement:tag=>new Node(tag),getElementById:id=>byId(body,id),querySelectorAll:()=>tabs};
  const blobs=[]; const winEvents={};
  const win = {location:{hash:''},history:{replaceState(_a,_b,hash){win.location.hash=hash;},pushState(_a,_b,hash){win.location.hash=hash;}},addEventListener(name,fn){winEvents[name]=fn;},Blob,URL:{createObjectURL(blob){blobs.push(blob);return 'blob:test-only';},revokeObjectURL(){}},setTimeout(fn){fn();}};
  const research = {...row,slug:'test-research',name:'TEST ONLY RESEARCH',status:'research',rank:2};
  const research2 = {...research,slug:'test-research-two',name:'TEST ONLY SECOND',rank:3,watchlist:false};
  const data = {meta:{asOf:'TEST ONLY DATE',modelLabel:'TEST ONLY MODEL'},rows:[row,research,research2],audit:{inputCount:3,counts:{research:2,reference:1,review:0},watchlistCount:2,coveredCount:2},validation:{metrics:[],notes:[]}};
  const app = ui.mount(data,d,win);
  const get = id=>d.getElementById(id);
  assert.equal(get('radar-rows').children.length,2);
  assert.equal(get('detail-name').textContent,'TEST ONLY RESEARCH');
  assert.equal(get('farm-steps').children.length,5);
  get('radar-rows').children[0].click();
  assert.equal(get('radar-rows').children[0].focused,true,'row click must retain keyboard focus after DOM refresh');
  get('radar-rows').children[0].dispatch('keydown',{key:'ArrowDown'});
  assert.equal(get('detail-name').textContent,'TEST ONLY SECOND');
  get('query').value='not-a-match'; get('query').dispatch('input');
  assert.equal(get('radar-rows').children.length,0);
  assert.equal(get('empty-state').hidden,false);
  assert.ok(get('protocol-detail').textContent.includes('No protocol selected'));
  assert.equal(get('export-csv').disabled,true);
  get('query').value=''; get('query').dispatch('input');
  get('watchlist').checked=true; get('watchlist').dispatch('change');
  assert.equal(get('radar-rows').children.length,1);
  get('status').value='reference'; get('status').dispatch('change');
  assert.equal(get('detail-name').textContent,row.name);
  tabs[1].click();
  assert.equal(get('view-method').hidden,false);
  assert.equal(get('view-board').hidden,true);
  win.location.hash='#view=audit&status=research&slug=test-research-two'; winEvents.hashchange();
  assert.equal(get('view-audit').hidden,false);
  assert.equal(get('detail-name').textContent,'TEST ONLY SECOND');
  assert.equal(get('watchlist').checked,false);
  tabs[0].click(); get('export-csv').click();
  assert.equal(blobs.length,1);
  assert.ok((await blobs[0].text()).includes('TEST ONLY SECOND'));
  get('open-detail').click(); assert.equal(get('protocol-detail').scrolled,true);
  assert.equal(typeof app.render,'function');
});
