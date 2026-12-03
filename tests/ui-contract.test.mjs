import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../dashboard/index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../dashboard/app.css',import.meta.url),'utf8');
const js=readFileSync(new URL('../dashboard/app.js',import.meta.url),'utf8');

test('offline dashboard stays within its 28 KiB source budget and exposes stable labeled integration hooks',()=>{
  const bytes=Buffer.byteLength(html+css+js);
  assert.ok(bytes<=28*1024,`Dashboard source ${bytes} exceeds 28672 byte UI budget`);
  for(const id of ['query','category','chain','status','watchlist','sort']) {
    assert.ok(html.includes(`id="${id}"`),id);
    assert.ok(html.includes(`for="${id}"`),`${id} label`);
  }
  for(const id of ['radar-rows','protocol-detail','export-csv','view-board','view-method','view-audit']) assert.ok(html.includes(`id="${id}"`),id);
  for(const view of ['board','method','audit']) assert.ok(html.includes(`data-view="${view}"`),view);
  assert.ok(html.indexOf('src="../data.js"')<html.indexOf('src="app.js"'));
  assert.ok(!/https?:\/\/|@import|url\(/.test(css+html),'No outbound resources or font imports');
  assert.ok(!/innerHTML|insertAdjacentHTML|\beval\(|\bfetch\(|WebSocket/.test(js),'No unsafe HTML or network APIs');
  assert.ok(!/from\s*['"]https?:|import\s*\(['"]https?:|require\(['"]https?:/.test(js));
});
