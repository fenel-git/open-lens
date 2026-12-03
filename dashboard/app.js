(function(root){
'use strict';
function selectRows(rows,s={}){
 const q=String(s.q||'').trim().toLowerCase(),status=s.status||'research';
 return rows.filter(r=>(status==='all'||r.status===status)&&(!q||`${r.name} ${r.slug}`.toLowerCase().includes(q))&&(!s.category||r.category===s.category)&&(!s.chain||(r.chains||[]).includes(s.chain))&&(!s.watch||r.watchlist)).sort((a,b)=>{
  if(s.sort==='name')return a.name.localeCompare(b.name)||a.slug.localeCompare(b.slug);
  const k={tvl:'tvl_usd',growth:'change_7d'}[s.sort]||'implied_value_usd';
  return(b[k]??-Infinity)-(a[k]??-Infinity)||a.rank-b.rank||a.slug.localeCompare(b.slug);
 });
}
function readHash(hash=''){
 const p=new URLSearchParams(hash.replace(/^#/,'')),pick=(k,allowed,fallback)=>allowed.includes(p.get(k))?p.get(k):fallback;
 return{q:p.get('q')||'',category:p.get('category')||'',chain:p.get('chain')||'',status:pick('status',['research','reference','review','all'],'research'),watch:p.get('watch')==='1',sort:pick('sort',['estimate','tvl','growth','name'],'estimate'),slug:p.get('slug')||'',view:pick('view',['board','method','audit'],'board')};
}
function writeHash(s){const p=new URLSearchParams();for(const k of ['view','status','q','category','chain','sort','slug'])if(s[k])p.set(k,s[k]);if(s.watch)p.set('watch','1');return`#${p}`;}
function resolveSelection(rows,slug){return rows.find(r=>r.slug===slug)||rows[0]||null;}
function moveSelection(rows,slug,key){
 if(!rows.length)return'';
 const at=Math.max(0,rows.findIndex(r=>r.slug===slug));
 return rows[key==='Home'?0:key==='End'?rows.length-1:Math.max(0,Math.min(rows.length-1,at+(key==='ArrowUp'?-1:1)))].slug;
}
function csvCell(value){let s=String(value??'').replace(/\u0000/g,'');if(typeof value==='string'&&(/^[\s\uFEFF]*[=+@-]/.test(s)||/^[\s\uFEFF]*[\t\r\n]/.test(s)))s=`'${s}`;return`"${s.replace(/"/g,'""')}"`;}
function exportCSV(rows){
 const head=['slug','name','global_rank','status','watchlist','category','chains','conditional_estimate_usd','empirical_low_usd','empirical_high_usd','recorded_mcap_usd','tvl_usd','change_7d_pct','plan_mode','capital_assumption_usd','total_gas_assumption_usd','active_minutes','monitor_days','assumption','risks','farm_steps'];
 const lines=rows.map(r=>{const p=r.plan||{};return[r.slug,r.name,r.rank,r.status,r.watchlist,r.category,(r.chains||[]).join('; '),r.implied_value_usd,r.rangeLow,r.rangeHigh,r.mcap_usd,r.tvl_usd,r.change_7d,p.mode,p.capitalUsd,p.gasUsd,p.activeMinutes,p.monitorDays,p.assumption,text(p.risks),(r.farm_steps||[]).join(' | ')];});
 return[head,...lines].map(line=>line.map(csvCell).join(',')).join('\r\n');
}
const statusText={research:'Research · no token recorded',reference:'Token-recorded reference',review:'Review · ambiguous record'};
const number=v=>Number.isFinite(v)?new Intl.NumberFormat('en-US',{maximumFractionDigits:1}).format(v):'Not recorded';
const money=v=>Number.isFinite(v)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:v>=1e6?'compact':'standard',maximumFractionDigits:v>=1e6?2:0}).format(v):'Not recorded';
const percent=v=>Number.isFinite(v)?`${v>0?'+':''}${number(v)}%`:'Not recorded';
const text=v=>Array.isArray(v)?v.join('; '):String(v??'Not available');
function el(doc,tag,cls,value){const n=doc.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=text(value);return n;}
function fact(doc,label,value){const n=el(doc,'div','fact');n.append(el(doc,'dt','',label),el(doc,'dd','',value));return n;}
function renderDetail(doc,host,r){
 const e=(...args)=>el(doc,...args),f=(...args)=>fact(doc,...args);host.replaceChildren();
 if(!r){host.append(e('h2','','No protocol selected'),e('p','muted','Broaden your filters to inspect a record.'));return;}
 const kicker=e('div','detail-kicker');kicker.append(e('span','eyebrow',`RESEARCH NOTE / GLOBAL #${r.rank}`),e('span',`badge ${r.status}`,statusText[r.status]||'Review record'));
 const name=e('h2','',r.name);name.id='detail-name';
 const sub=e('p','detail-sub',`${r.category||'Uncategorized'} · ${(r.chains||[]).join(', ')||'Chain not recorded'}${r.watchlist?' · Watchlist':''}`);
 const range=r.rangeLow==null?'No calibration (range n/a)':`${money(r.rangeLow)} – ${money(r.rangeHigh)} · empirical range`;
 const value=e('section','valuation');value.append(e('p','eyebrow','Conditional token value'),e('p','estimate',money(r.implied_value_usd)),e('p','range',range),e('p','fine','Descriptive; not a guaranteed interval, launch forecast or token price.'));
 const facts=e('dl','detail-facts');facts.append(f('TVL',money(r.tvl_usd)),f('7d TVL change',percent(r.change_7d)),f('Time tracked',r.drivers?.ageMissing?'Not recorded':`${number(r.drivers?.listingDays)} days`),f('Recorded token MCAP',money(r.mcap_usd)));
 const p=r.plan||{},heading=e('div','plan-heading');heading.append(e('h3','','Five-step field plan'),e('span','mode',p.mode||'Not available'));
 const budget=e('dl','budget-grid');budget.append(f('Capital at risk',money(p.capitalUsd)),f('Total gas',money(p.gasUsd)),f('Active time',`${number(p.activeMinutes)} min`),f('Monitor',`${number(p.monitorDays)} days`));
 const steps=e('ol','farm-steps');steps.id='farm-steps';for(const step of r.farm_steps||[])steps.append(e('li','',step));
 const risk=e('section','risk-note');risk.append(e('h3','','Exit & risk'),e('p','',p.risks));
 const peers=e('details','peer-details');peers.append(e('summary','',`Peer group: ${number(r.peerCount)} · recorded comparables`));
 const list=e('ul','peer-list');for(const p of r.peers||[])list.append(e('li','',`${p.name} — TVL ${money(p.tvl_usd)} · recorded MCAP ${money(p.mcap_usd)}`));
 if(!r.peers?.length)list.append(e('li','','No comparable records available.'));
 peers.append(list,e('p','fine','Up to five peers; tracked time is not operating age.'));
 host.append(kicker,name,sub,value,facts,heading,budget,e('p','assumption',p.assumption),steps,risk,peers);
}
function renderEvidence(doc,method,audit,data){
 const e=(...args)=>el(doc,...args),f=(...args)=>fact(doc,...args),v=data.validation||{},a=data.audit||{},m=data.meta||{};
 method.replaceChildren();audit.replaceChildren();
 const notes=(host,title,lines)=>{const section=e('section','evidence-section'),list=e('ul','note-list');for(const line of lines||[])list.append(e('li','',line));section.append(e('h3','',title),list);host.append(section);};
 method.append(e('p','eyebrow','MODEL NOTE / VALIDATION'),e('h2','','A conditional estimate; error stays visible.'),e('p','lead',m.modelLabel),e('p','',v.method));
 const splits=e('dl','evidence-stats');for(const [label,value]of[['Token groups',v.groupCount],['Train groups',v.split?.train],['Selection groups',v.split?.selection],['Holdout groups',v.split?.test]])splits.append(f(label,number(value)));
 method.append(splits,e('h3','',`Selected model: ${v.selectedModel||'Unavailable'}`),e('p','muted','Median factor error: 1× is exact. Holdout evaluates, never tunes. Missing results stay unavailable.'));
 const wrap=e('div','table-scroll');wrap.setAttribute('tabindex','0');wrap.setAttribute('aria-label','Validation metrics; scroll horizontally on small screens');
 const table=e('table','metrics-table'),head=e('thead'),hr=e('tr'),body=e('tbody');
 for(const label of['Model','Selection n','Selection factor','Holdout n','Holdout factor','Holdout log error']){const th=e('th','',label);th.setAttribute('scope','col');hr.append(th);}head.append(hr);
 const metric=(x,s='')=>Number.isFinite(x)?`${x.toFixed(2)}${s}`:'Unavailable';
 for(const item of v.metrics||[]){const tr=e('tr');for(const value of[item.model,number(item.selection?.n),metric(item.selection?.medianFactorError,'×'),number(item.holdout?.n),metric(item.holdout?.medianFactorError,'×'),metric(item.holdout?.medianLogError)])tr.append(e('td','',value));body.append(tr);}
 table.append(head,body);wrap.append(table);method.append(wrap);notes(method,'Validation notes',v.notes);
 notes(method,'Limits of this estimate',[
  'Recorded-token survivor bias; no issuance outcomes, supply, unlocks or allocation. Not token price or FDV.',
  'Listing age is time tracked, not operating age or time without a token. Missingness is not an observation.',
  'Peer-error ranges are descriptive, not guaranteed. TVL can overlap. Rank promises no airdrop.',
  'Verify official terms and exit. Budgets and time are assumptions, not live quotes or rewards.'
 ]);
 const link=e('a','source-link','Read the engine · methodology.txt');link.setAttribute('href','methodology.txt');method.append(link);
 audit.append(e('p','eyebrow','DATA NOTE / PROVENANCE'),e('h2','','One frozen snapshot. Every record accounted for.'),e('p','lead',m.disclaimer));
 const overview=e('dl','evidence-stats');overview.append(f('Input protocols',number(a.inputCount)),f('Board protocols',number(data.rows?.length)),f('Watchlist covered',`${number(a.coveredCount)} / ${number(a.watchlistCount)}`),f('Watchlist TVL floor',money(m.floorUsd)));audit.append(overview);
 const counts=e('dl','status-counts');for(const k of['research','reference','review'])counts.append(f(statusText[k],number(a.counts?.[k])));audit.append(counts);
 const sum=['research','reference','review'].reduce((n,k)=>n+(a.counts?.[k]||0),0);
 notes(audit,'Local consistency checks',[
  `Status total ${number(sum)} / input ${number(a.inputCount)}. ${sum===a.inputCount?'Counts reconcile.':'Counts do not reconcile.'}`,
  `Unique board slugs: ${new Set((data.rows||[]).map(r=>r.slug)).size} / ${data.rows?.length||0}. Filters never rewrite global ranks.`,
  'Watchlist membership comes from the sealed input, not a live campaign. No token recorded is not proof that no token exists.'
 ]);
 const source=e('dl','provenance');source.append(f('Snapshot date',m.asOf),f('Source',m.source),f('Snapshot SHA-256',m.snapshotSha256||'Not supplied'));audit.append(source);notes(audit,'Compiler audit notes',a.notes);
}
function mount(data,doc,win){
 const get=id=>doc.getElementById(id),e=(...args)=>el(doc,...args),fields={query:'q',category:'category',chain:'chain',status:'status',watchlist:'watch',sort:'sort'};
 if(!data||!Array.isArray(data.rows)||!data.rows.length){
  get('data-warning').hidden=false;get('data-warning').textContent='Snapshot unavailable. Build local output with data.js beside dashboard/. No sample data is substituted.';
  get('snapshot-date').textContent='Snapshot unavailable';for(const id of[...Object.keys(fields),'export-csv','open-detail'])get(id).disabled=true;return null;
 }
 let state=readHash(win.location.hash),visible=[],rowNodes=new Map();const tabs=Array.from(doc.querySelectorAll('[data-view]'));
 function populate(id,values,label){const s=get(id);s.replaceChildren();for(const value of['',...Array.from(new Set(values)).filter(Boolean).sort((a,b)=>a.localeCompare(b))]){const o=e('option','',value||label);o.value=value;s.append(o);}}
 populate('category',data.rows.map(r=>r.category),'All categories');populate('chain',data.rows.flatMap(r=>r.chains||[]),'All chains');
 get('snapshot-date').textContent=`Snapshot ${data.meta?.asOf||'date unavailable'} · offline`;get('model-note').textContent=data.meta?.modelLabel||'';
 if(data.meta?.disclaimer)get('disclaimer').textContent=data.meta.disclaimer;
 for(const k of['research','reference','review'])get(`count-${k}`).textContent=number(data.audit?.counts?.[k]);
 get('count-watchlist').textContent=`${number(data.audit?.coveredCount)} / ${number(data.audit?.watchlistCount)}`;
 renderEvidence(doc,get('view-method'),get('view-audit'),data);
 function choose(slug,focus=false){state.slug=slug;render('push');if(focus)rowNodes.get(slug)?.focus();}
 function render(mode='replace'){
  visible=selectRows(data.rows,state);const selected=resolveSelection(visible,state.slug);state.slug=selected?.slug||'';
  for(const[id,k]of Object.entries(fields)){if(id==='watchlist')get(id).checked=state.watch;else get(id).value=state[k];}
  for(const tab of tabs)tab.setAttribute('aria-pressed',String(state.view===tab.dataset.view));
  for(const view of['board','method','audit'])get(`view-${view}`).hidden=state.view!==view;
  get('result-count').textContent=`${visible.length} of ${data.rows.length} protocols`;get('empty-state').hidden=visible.length>0;
  get('export-csv').disabled=!visible.length;get('open-detail').disabled=!selected;
  get('board-caption').textContent=`Snapshot · sorted by ${state.sort} · global ranks unchanged · USD`;
  const body=get('radar-rows');body.replaceChildren();rowNodes=new Map();
  for(const r of visible){
   const tr=e('tr');tr.setAttribute('data-slug',r.slug);tr.tabIndex=r.slug===state.slug?0:-1;tr.setAttribute('aria-selected',String(r.slug===state.slug));
   tr.setAttribute('aria-label',`${r.name}. Rank ${r.rank}. ${statusText[r.status]}. Enter selects.`);
   const name=e('td');name.append(e('strong','protocol-name',r.name),e('span','protocol-meta',`${r.watchlist?'◆ ':''}${r.category||'Uncategorized'} · ${r.status==='reference'?'Token recorded':r.status==='review'?'Review record':'Research'}`));
   const value=e('td','value-cell',money(r.implied_value_usd));value.title=`${number(r.implied_value_usd)} USD conditional estimate`;
   tr.append(e('td','',r.rank),name,value,e('td','tvl-col',money(r.tvl_usd)),e('td',`growth-col ${r.change_7d>0?'positive':r.change_7d<0?'negative':''}`,percent(r.change_7d)));
   tr.addEventListener('click',()=>choose(r.slug,true));
   tr.addEventListener('keydown',event=>{if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();choose(moveSelection(visible,r.slug,event.key),true);}else if(event.key==='Enter'||event.key===' '){event.preventDefault();choose(r.slug,true);}});
   body.append(tr);rowNodes.set(r.slug,tr);
  }
  renderDetail(doc,get('protocol-detail'),selected);const hash=writeHash(state);if(win.location.hash!==hash)win.history[mode==='push'?'pushState':'replaceState'](null,'',hash);
 }
 for(const[id,k]of Object.entries(fields))get(id).addEventListener(id==='query'?'input':'change',()=>{state[k]=id==='watchlist'?get(id).checked:get(id).value;state.slug='';render(id==='query'?'replace':'push');});
 get('reset-filters').addEventListener('click',()=>{state={...readHash(''),view:state.view};render('push');});
 for(const tab of tabs)tab.addEventListener('click',()=>{state.view=tab.dataset.view;render('push');});
 get('open-detail').addEventListener('click',()=>get('protocol-detail').scrollIntoView({block:'start',behavior:'smooth'}));
 get('export-csv').addEventListener('click',()=>{
  if(!visible.length)return;const url=win.URL.createObjectURL(new win.Blob(['\uFEFF',exportCSV(visible)],{type:'text/csv;charset=utf-8'})),link=e('a');
  link.href=url;link.download='open-lens-filtered.csv';doc.body.append(link);link.click();link.remove();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);
 });
 const restore=()=>{state=readHash(win.location.hash);render();};win.addEventListener('hashchange',restore);win.addEventListener('popstate',restore);render();return{render};
}
const api={selectRows,readHash,writeHash,resolveSelection,moveSelection,csvCell,exportCSV,renderDetail,renderEvidence,mount};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.RadarUI=api;
if(root.document){const boot=()=>mount(root.RADAR,root.document,root);if(root.document.readyState==='loading')root.addEventListener('DOMContentLoaded',boot,{once:true});else boot();}
})(globalThis);
