// ==UserScript==
// @name         BrickLink Order Optimiser
// @namespace    local.bricklink.optimiser
// @version      0.2.1
// @description  Compare seller quotes opened normally on BrickLink's Wanted List Buy page.
// @match        https://www.bricklink.com/v2/wanted/buy.page*
// @run-at       document-start
// @inject-into  page
// @sandbox      raw
// @grant        none
// ==/UserScript==

(function () {
  'use strict';
  const SCALE=10000;
  const priceInt=v=>Math.max(0,Math.round(Number(v)*SCALE));
  const rowKey=(no,color)=>JSON.stringify([String(no),Number(color)]);
  const sum=(arr,fn)=>arr.reduce((a,v)=>a+fn(v),0);
  const sig=target=>JSON.stringify(Object.keys(target).sort().map(k=>[k,target[k].qty]));
  const keysSig=target=>JSON.stringify(Object.keys(target).sort());

  function parseQuote(payload) {
    const result=payload?.result;
    if(payload?.returnCode!==0 || !Array.isArray(result?.stores) ||
       result.stores.length!==1 || !Array.isArray(result.missing_items)) return null;
    const s=result.stores[0];
    if(!Array.isArray(s.invOrders)) return null;
    const target={}, offers=[], seen=new Set();
    function add(no,color,name,qty) {
      if(!Number.isInteger(qty)||qty<0||!no||!Number.isFinite(Number(color))) throw Error('Unexpected part data');
      const key=rowKey(no,color);
      const p=target[key]??=( {no:String(no),color:Number(color),name:String(name||no),qty:0} );
      p.qty+=qty;
      return key;
    }
    for(const r of s.invOrders) {
      const qty=sum(r.filledFI||[],x=>Number(x.qty));
      if(!Array.isArray(r.filledFI)) throw Error('Missing requested quantities');
      const key=add(r.itemNoFull,r.colorID,r.itemName,qty);
      const raw=Number(r.unitCostRaw), available=Number(r.invQty), bulk=Math.max(1,Number(r.invBulk));
      if(!Number.isFinite(raw)||raw<0||!Number.isInteger(available)||available<0||!Number.isInteger(bulk)) throw Error('Unexpected price or stock');
      if(!seen.has(r.invID) && available>0) {
        seen.add(r.invID);
        offers.push({key,id:r.invID,price:priceInt(raw),available,bulk,
          condition:r.invNew==='N'?'N':r.invNew==='U'?'U':'X',
          tier:[1,2,3].some(n=>Number(r['invTierQty'+n])>0)});
      }
    }
    for(const m of result.missing_items) add(m.strItemNo,m.idColor,m.strItemname,Number(m.qtyUnavailable));
    for(const k of Object.keys(target)) if(target[k].qty===0) delete target[k];
    if(!Object.keys(target).length || !Number.isFinite(Number(result.part_price_raw))) return null;
    return {target,store:{id:String(s.idStore), name:String(s.strStoreName||'Seller '+s.idStore),
      currency:String(s.strStoreCurrencySign),min:priceInt(s.mMinBuy||0),
      quoted:priceInt(result.part_price_raw),matched:Number(result.total_items),
      lots:Number(result.total_lots),offers,captured:new Date().toISOString()}};
  }

  // Allocate the cheapest available units of one part. Model seller pack sizes
  // with a bounded dynamic program only where a bulk restriction exists.
  function allocatePart(need,offers) {
    if(!offers.length) return {filled:0,purchases:[]};
    if(offers.every(o=>o.bulk===1)) {
      let left=need;const purchases=[];
      const sorted=offers.slice().sort((a,b)=>a.price-b.price||a.condition.localeCompare(b.condition)||a.store.localeCompare(b.store));
      for(const o of sorted) {
        const qty=Math.min(left,o.available);
        if(qty>0)purchases.push({offer:o,qty});
        left-=qty;
        if(!left)break;
      }
      return {filled:need-left,purchases};
    }
    const dp=new Array(need+1).fill(null);dp[0]={cost:0,purchases:[]};
    for(const o of offers) {
      const next=dp.slice();
      for(let n=0;n<need;n++)if(dp[n]) {
        const max=Math.min(Math.floor(o.available/o.bulk)*o.bulk,Math.ceil((need-n)/o.bulk)*o.bulk);
        for(let qty=o.bulk;qty<=max;qty+=o.bulk) {
          const fill=Math.min(need,n+qty),cost=dp[n].cost+qty*o.price;
          if(!next[fill]||cost<next[fill].cost)next[fill]={cost,purchases:[...dp[n].purchases,{offer:o,qty}]};
        }
      }
      for(let n=0;n<=need;n++)dp[n]=next[n];
    }
    for(let n=need;n>=0;n--)if(dp[n])return {filled:n,purchases:dp[n].purchases};
    return {filled:0,purchases:[]};
  }

  function evaluator(target,stores,shipping,newOnly) {
    const keys=Object.keys(target), index=new Map(stores.map(s=>[s.id,s]));
    const byStore=new Map(stores.map(s=>[s.id,new Map()]));
    for(const s of stores)for(const o of s.offers) {
      if(newOnly&&o.condition!=='N')continue;
      const arr=byStore.get(s.id).get(o.key)||[];
      arr.push({...o,store:s.id});byStore.get(s.id).set(o.key,arr);
    }
    return function evaluate(ids,details=false) {
      const plan=new Map(),missing=[];let pieces=0,bought=0,price=0,tiers=false;
      for(const key of keys) {
        const p=target[key]; const offers=[];
        for(const id of ids)offers.push(...(byStore.get(id).get(key)||[]));
        const {filled,purchases}=allocatePart(p.qty,offers);pieces+=filled;
        if(filled<p.qty&&details)missing.push({...p,qty:p.qty-filled});
        for(const {offer,qty} of purchases) {
          let row=plan.get(offer.store);
          if(!row){row={store:index.get(offer.store),price:0,qty:0,lines:[]};plan.set(offer.store,row);}
          row.price+=qty*offer.price;row.qty+=qty;price+=qty*offer.price;bought+=qty;
          if(offer.tier)tiers=true;
          if(details)row.lines.push({...p,qty,condition:offer.condition,cost:qty*offer.price});
        }
      }
      let postage=0,topUp=0;
      for(const row of plan.values()) {
        row.shipping=shipping[row.store.id]??shipping.default;
        row.topup=Math.max(0,row.store.min-row.price);
        postage+=row.shipping;topUp+=row.topup;
      }
      return {ids:[...plan.keys()].sort(),pieces,bought,price,postage,topUp,total:price+postage+topUp,tiers,plan:details?[...plan.values()]:undefined,missing};
    };
  }

  // Keep the first accepted wanted quantities. Seller quotes can include extra
  // units to satisfy bulk packs, or return more than one lot for a given part.
  function normaliseQuote(q,target) {
    if(!target)return q;
    const store={...q.store,offers:q.store.offers.filter(o=>Object.hasOwn(target,o.key))};
    const plan=evaluator(target,[store],{default:0},false)([store.id]);
    return {target,store:{...store,matched:plan.pieces,quoted:plan.price}};
  }

  function compare(a,b) {return b.pieces-a.pieces||a.total-b.total||a.ids.length-b.ids.length||a.price-b.price;}

  function combinationCount(n,k,cap=4000) {
    let c=1;
    for(let j=1;j<=Math.min(k,n-k);j++){
      c=c*(n-j+1)/j;
      if(c>cap)return Infinity;
    }
    return Math.round(c);
  }
  function* combinations(ids,k,start=0,prefix=[]) {
    if(!k){yield prefix;return;}
    for(let i=start;i<=ids.length-k;i++)yield* combinations(ids,k-1,i+1,[...prefix,ids[i]]);
  }

  // Enumerate all subsets for affordable search depths, otherwise explore promising subsets.
  async function optimise(target,stores,shipping,newOnly,maxStores,onProgress=()=>{}) {
    const evaluate=evaluator(target,stores,shipping,newOnly);
    const bestByN=new Map(), seen=new Set(), beamSize=16;
    let beam=[[]],checked=0,exhaustive=true;
    const ids=stores.map(s=>s.id).sort();
    const pause=()=>new Promise(r=>setTimeout(r,0));
    function* expand() {
      for(const base of beam)for(const id of ids)if(!base.includes(id))yield [...base,id].sort();
    }
    for(let n=1;n<=Math.min(maxStores,ids.length);n++) {
      const candidates=[];
      const full=combinationCount(ids.length,n)<=4000;
      if(!full)exhaustive=false;
      for(const set of full?combinations(ids,n):expand()) {
        const key=set.join(',');
        if(seen.has(key))continue;
        seen.add(key);
        const score=evaluate(set);
        const candidate={...score,set};
        candidates.push(candidate);checked++;
        const count=score.ids.length;
        if(count>0&&(!bestByN.has(count)||compare(score,bestByN.get(count))<0))bestByN.set(count,candidate);
        if(checked%35===0){onProgress(checked,n);await pause();}
      }
      if(!candidates.length)break;
      candidates.sort(compare);
      const byCost=candidates.slice().sort((a,b)=>a.total/Math.max(1,a.pieces)-b.total/Math.max(1,b.pieces)||compare(a,b));
      beam=[...new Map([...candidates.slice(0,beamSize),...byCost.slice(0,8)].map(x=>[x.set.join(','),x.set])).values()];
    }
    const ranked=[...bestByN.values()].sort(compare).map(x=>evaluate(x.ids,true));
    return {ranked,checked,exhaustive};
  }

  function recommendations(ranked,savingPerOrder) {
    if(!ranked.length)return null;
    const highest=Math.max(...ranked.map(r=>r.pieces));
    const equalCoverage=ranked.filter(r=>r.pieces===highest);
    const cheapest=equalCoverage.slice().sort(compare)[0];
    const fewest=equalCoverage.slice().sort((a,b)=>a.ids.length-b.ids.length||a.total-b.total)[0];
    // This convenience preference affects only the ranking. Never include it in actual cost.
    const score=r=>r.total+Math.max(0,r.ids.length-1)*savingPerOrder;
    const balanced=equalCoverage.slice().sort((a,b)=>score(a)-score(b)||a.ids.length-b.ids.length||compare(a,b))[0];
    return {cheapest,fewest,balanced,highest};
  }

  function diagnostics(state,counters) {
    // An explicit allowlist. No raw HAR, headers, cookies, URLs, request payloads,
    // wanted-list record IDs, account identifiers or inventory IDs are exported.
    const part=p=>({no:String(p.no),color:Number(p.color),name:String(p.name),qty:Number(p.qty)});
    const stores=Object.values(state.stores||{}).map(s=>({
      id:String(s.id),name:String(s.name),currency:String(s.currency),min:Number(s.min),
      quoted:Number(s.quoted),matched:Number(s.matched),lots:Number(s.lots),
      offers:s.offers.map(o=>({key:String(o.key),price:Number(o.price),available:Number(o.available),
        bulk:Number(o.bulk),condition:String(o.condition),tier:Boolean(o.tier)}))
    }));
    return {scriptVersion:'0.2.1',scale:SCALE,counters:{xhr:Number(counters.xhr),fetch:Number(counters.fetch),accepted:Number(counters.accepted),rejected:Number(counters.rejected),parseErrors:Number(counters.parseErrors)},target:Object.values(state.target||{}).map(part),stores,
      preferences:{postage:Number(state.postage),maxStores:Number(state.maxStores),newOnly:Boolean(state.newOnly),savingPerOrder:Number(state.savingPerOrder),
      postageOverrides:Object.fromEntries(stores.map(s=>[s.id,state.overrides[s.id]===''||state.overrides[s.id]===undefined?null:Number(state.overrides[s.id])]))}};
  }

  function xml(lines) {
    const qtys=new Map();
    for(const l of lines){const key=JSON.stringify([l.no,l.color,l.condition]);qtys.set(key,(qtys.get(key)||0)+l.qty);}
    const escape=s=>String(s).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
    return '<INVENTORY>\n'+[...qtys].map(([k,q])=>{const [part,color,condition]=JSON.parse(k);return '  <ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>'+escape(part)+'</ITEMID><COLOR>'+color+'</COLOR><MINQTY>'+q+'</MINQTY><CONDITION>'+escape(condition||'X')+'</CONDITION><NOTIFY>N</NOTIFY></ITEM>';}).join('\n')+'\n</INVENTORY>\n';
  }

  if(typeof module==='object'&&module.exports){module.exports={parseQuote,evaluator,allocatePart,optimise,compare,recommendations,diagnostics,normaliseQuote,keysSig,xml,sig};return;}
  const PATH='/ajax/renovate/wanted/getStoreItems.ajax';
  const STORAGE='bl-order-optimiser-v1';
  let state={target:null,stores:{},postage:'12.50',overrides:{},maxStores:5,newOnly:false,savingPerOrder:'10.00'};
  try {const saved=JSON.parse(localStorage.getItem(STORAGE)||'null');if(saved&&saved.stores&&saved.overrides)state={...state,...saved};}catch{}
  const counters={xhr:0,fetch:0,accepted:0,rejected:0,parseErrors:0};
  let message='', panel=null, root=null, results=null, busy=false, epoch=0;
  function save(){try{localStorage.setItem(STORAGE,JSON.stringify(state));}catch{message='Browser storage is full. Current quotes are available until reload.';}}
  let pendingQuote=null;
  function acceptQuote(q,notice='') {
    const existing=Object.values(state.stores)[0];
    if(existing&&existing.currency!==q.store.currency){counters.rejected++;message='Different currency received. Capture quotes using a single display currency.';update();return;}
    const accepted=normaliseQuote(q,state.target);
    state.target=accepted.target;state.stores[accepted.store.id]=accepted.store;
    counters.accepted++;pendingQuote=null;results=null;epoch++;
    message='Captured '+accepted.store.name+' ('+accepted.store.matched+' required pieces).'+(notice?' '+notice:'');
    save();update();
  }
  function safeCapture(data) {
    try {
      const q=parseQuote(data);if(!q){counters.rejected++;message='The pricing response did not contain a single usable store quote.';update();return;}
      if(state.target&&keysSig(state.target)!==keysSig(q.target)){
        // Different part/color keys require manual review, but can still supply
        // useful stock to the existing wanted list without changing that list.
        pendingQuote=q;
        message='This seller returned a different part selection. Use matching stock if this is still the same wanted list; your original quantities will stay unchanged.';
        update();return;
      }
      const adjusted=state.target&&sig(state.target)!==sig(q.target);
      acceptQuote(q,adjusted?'Used your saved wanted quantities to account for seller quantity differences.':'');
    }catch(error){counters.parseErrors++;message='Unable to read this quote: '+error.message;update();}
  }
  function matches(url){try {const u=new URL(url,location.href);return u.origin===location.origin&&u.pathname===PATH;}catch{return false;}}
  // Passive observers only. The script never issues any BrickLink requests.
  const tracked=new WeakSet(),origOpen=XMLHttpRequest.prototype.open,origSend=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open=function(method,url,...args){
    const returned=origOpen.call(this,method,url,...args);
    if(matches(url))tracked.add(this);else tracked.delete(this);
    return returned;
  };
  XMLHttpRequest.prototype.send=function(...args){
    if(tracked.has(this))this.addEventListener('load',()=>{
      counters.xhr++;
      if(this.status!==200){counters.rejected++;update();return;}
      try{safeCapture(this.responseType==='json'?this.response:JSON.parse(this.responseText));}catch{counters.parseErrors++;update();}
    },{once:true});
    return origSend.apply(this,args);
  };
  const origFetch=window.fetch;
  if(origFetch)window.fetch=function(input,...args){
    const promise=origFetch.call(this,input,...args);
    if(matches(typeof input==='string'||input instanceof URL?input:input?.url)){
      promise.then(r=>{counters.fetch++;if(r.ok)return r.clone().json().then(safeCapture);counters.rejected++;update();}).catch(()=>{counters.parseErrors++;update();});
    }
    return promise;
  };

  const money=(n,sign=Object.values(state.stores)[0]?.currency||'AU $')=>sign+(n/SCALE).toFixed(2);
  function el(tag,text,cls){const a=document.createElement(tag);if(text!==undefined)a.textContent=text;if(cls)a.className=cls;return a;}
  function append(p,...ch){p.append(...ch);return p;}
  function btn(label,fn,cls){const b=el('button',label,cls);b.type='button';b.addEventListener('click',fn);return b;}
  function table(headers,rows){const t=el('table'),head=el('tr');headers.forEach(x=>head.append(el('th',x)));t.append(append(el('thead'),head));const body=el('tbody');rows.forEach(r=>{const row=el('tr');r.forEach(x=>row.append(append(el('td'),x instanceof Node?x:document.createTextNode(x))));body.append(row);});t.append(body);return t;}
  function download(name,contents){
    const url=URL.createObjectURL(new Blob([contents],{type:name.endsWith('.json')?'application/json':'application/xml'}));const a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  async function calculate(){
    if(busy||!state.target)return;
    const stores=Object.values(state.stores);
    const shipping={default:priceInt(state.postage)};
    for(const [id,v] of Object.entries(state.overrides))if(v!==''&&Number.isFinite(Number(v)))shipping[id]=priceInt(v);
    busy=true;results=null;const started=epoch;
    message='Comparing captured quotes…';update();
    try{
      const out=await optimise(state.target,stores,shipping,state.newOnly,Math.max(1,Math.min(8,Math.floor(Number(state.maxStores)||5))),(count,n)=>{
        if(!panel.hidden)message='Comparing '+count+' combinations (up to '+n+' stores)…';
        const status=root.querySelector('#bl-status');if(status)status.textContent=message;
      });
      if(started===epoch){results=out;message='Compared '+out.checked+' candidate combinations. '+(out.exhaustive?'All store subsets tested within the selected limit.':'Large search: promising combinations tested.');}
      else{message='Quotes changed during calculation. Run Compare again.';}
    }catch(e){message='Comparison failed: '+e.message;}
    busy=false;update();
  }
  function input(value,change,min=0,max=undefined){const i=el('input');i.type='number';i.value=value;i.min=min;i.step='0.01';if(max!==undefined)i.max=max;i.addEventListener('change',()=>{change(i.value);save();results=null;epoch++;update();});return i;}
  function drawResult(result,container){
    const totalWanted=sum(Object.values(state.target),x=>x.qty);
    container.replaceChildren();
    if(!result)return;
    container.append(el('h3',result.pieces===totalWanted?'Complete proposed order':'Incomplete proposed order'));
    container.append(el('p',money(result.total)+' estimated total · '+result.pieces+' / '+totalWanted+' required pieces','summary'));
    container.append(el('p',money(result.price)+' parts + '+money(result.postage)+' estimated postage + '+money(result.topUp)+' minimum-order shortfalls.','muted'));
    if(result.bought>result.pieces)container.append(el('p',(result.bought-result.pieces)+' extra pieces due to pack sizes.','muted'));
    if(result.tiers)container.append(el('p','Some quotes use quantity-tiered pricing. Verify the final unit rates.','warning'));
    if(result.topUp)container.append(el('p','At least one seller falls below their minimum order. Additional items may be required.','warning'));
    for(const r of result.plan){
      const detail=el('details'),summary=el('summary',r.store.name+' · '+r.qty+' pcs · '+money(r.price));detail.append(summary);
      detail.append(btn('Download store XML',()=>download('bricklink-'+r.store.id+'.xml',xml(r.lines)),'accent'));
      const lines=r.lines.slice().sort((a,b)=>b.cost-a.cost);
      detail.append(table(['Part','Colour ID','Qty','Cost'],lines.map(l=>[l.name,l.color,l.qty,money(l.cost)])));
      container.append(detail);
    }
    if(result.missing.length){
      const detail=el('details');detail.append(el('summary','Missing '+sum(result.missing,x=>x.qty)+' pieces'));
      detail.append(btn('Download missing-parts XML',()=>download('bricklink-missing.xml',xml(result.missing.map(p=>({...p,condition:'X'}))))));
      detail.append(table(['Part','Colour ID','Qty'],result.missing.map(p=>[p.name,p.color,p.qty])));container.append(detail);
    }
  }
  function update(){
    if(!root)return;
    const stores=Object.values(state.stores),total=state.target?sum(Object.values(state.target),x=>x.qty):0;
    root.querySelector('#bl-toggle').textContent='Optimiser · '+stores.length+' stores';
    const content=root.querySelector('#bl-content');content.replaceChildren();
    const status=el('p',message||'Click Select on a seller, then cancel the dialog. Repeat for other sellers.','status');status.id='bl-status';
    content.append(el('p',(total?total+' required pieces · ':'')+stores.length+' captured stores','summary'),status);
    if(pendingQuote){
      const pending=pendingQuote;
      content.append(append(el('div',undefined,'actions'),btn('Use matching stock from '+pending.store.name,()=>acceptQuote(pending,'Only matching parts were kept; wanted list unchanged.'),'accent'),btn('Ignore quote',()=>{pendingQuote=null;message='Quote ignored.';update();})));
    }
    const toolbar=el('div',undefined,'controls'),postage=input(state.postage,v=>state.postage=Math.max(0,Number(v)||0).toFixed(2));
    const convenience=input(state.savingPerOrder,v=>state.savingPerOrder=Math.max(0,Number(v)||0).toFixed(2));
    convenience.title='Minimum extra savings needed to justify one more seller, after estimated postage.';
    const max=input(state.maxStores,v=>state.maxStores=Math.max(1,Math.min(8,Math.floor(Number(v)||5))),1,8);max.step=1;
    const cb=el('input');cb.type='checkbox';cb.checked=state.newOnly;cb.addEventListener('change',()=>{state.newOnly=cb.checked;save();results=null;epoch++;update();});
    toolbar.append(append(el('label'),el('span','Default postage per store'),postage),append(el('label'),el('span','Max stores'),max),append(el('label'),el('span','Saving needed for extra seller'),convenience),append(el('label',undefined,'check'),cb,el('span','New parts only')));
    content.append(toolbar);
    if(stores.length){
      const rows=stores.sort((a,b)=>b.matched-a.matched||a.quoted-b.quoted).map(s=>{
        const override=input(state.overrides[s.id]??'',v=>state.overrides[s.id]=v===''?'':Math.max(0,Number(v)||0).toFixed(2));
        override.placeholder=state.postage;
        override.title='Override default estimated postage';
        const remove=btn('Remove',()=>{delete state.stores[s.id];delete state.overrides[s.id];if(!Object.keys(state.stores).length)state.target=null;results=null;epoch++;save();update();});
        return [s.name,s.matched+' / '+total,money(s.quoted,s.currency),money(s.min,s.currency),override,remove];
      });
      content.append(table(['Seller','Matched','Parts estimate','Min buy','Postage est.',''],rows));
    }
    const actions=el('div',undefined,'actions'),run=btn(busy?'Comparing…':'Compare sellers',calculate,'accent');run.disabled=busy||!stores.length;
    actions.append(run,btn('Download safe diagnostics',()=>download('bricklink-diagnostics.json',JSON.stringify(diagnostics(state,counters),null,2))),btn('Clear quotes',()=>{if(confirm('Clear saved local quotes?')){state.target=null;state.stores={};state.overrides={};pendingQuote=null;results=null;epoch++;message='Quotes cleared.';save();update();}}));
    content.append(actions,el('p','Quotes are captured during your normal Select clicks. Postage is user-entered. The extra-seller saving affects recommendations only. Minimum buys and quantity-tier prices may need checkout verification. Diagnostics include part and seller quotes, never session data.','muted'));
    if(results?.ranked.length){
      content.append(el('h3','Proposed combinations'));
      const detail=el('div'), rec=recommendations(results.ranked,priceInt(state.savingPerOrder));
      const {cheapest,fewest,balanced,highest}=rec;
      const cards=el('div',undefined,'recommendations');
      const describe=(label,r)=>{
        const c=el('div',undefined,'recommendation');
        c.append(el('div',label,'recommendation-label'),el('div',money(r.total),'recommendation-price'),el('div',r.ids.length+' seller'+(r.ids.length===1?'':'s')+' · '+r.pieces+' / '+total+' pieces','muted'),btn('View stores',()=>drawResult(r,detail)));
        return c;
      };
      cards.append(describe('Lowest cost',cheapest),describe('Recommended',balanced),describe('Fewest sellers',fewest));
      content.append(cards);
      if(highest<total)content.append(el('p','No captured combination fills the whole list. Recommendations prioritise maximum coverage.','warning'));
      else content.append(el('p','The fewest-seller option costs '+money(fewest.total-cheapest.total)+' more than the lowest-cost complete option.','muted'));
      const rows=results.ranked.slice().sort((a,b)=>a.ids.length-b.ids.length).map(r=>{
        const tags=[r===cheapest?'Lowest cost':'',r===balanced?'Recommended':'',r===fewest?'Fewest sellers':''].filter(Boolean);
        const names=append(el('div'),el('div',r.plan.map(p=>p.store.name).join(' + ')));
        if(tags.length)names.append(el('div',tags.join(' · '),'tag'));
        return [r.ids.length,names,r.pieces+' / '+total,money(r.total),r.pieces===highest?money(r.total-cheapest.total):'—',btn('View',()=>drawResult(r,detail))];
      });
      content.append(table(['Stores','Sellers','Filled','Est. total','Above lowest',''],rows));
      content.append(detail);drawResult(balanced,detail);
    }
  }
  function mount(){
    if(root||!document.body)return;
    const host=el('div');host.id='bricklink-local-optimiser';document.body.append(host);root=host.attachShadow({mode:'open'});
    const style=el('style',`
      :host {all:initial;font:13px/1.45 Arial,sans-serif;color:#171717;position:fixed;bottom:14px;right:14px;z-index:2147483647}
      *{box-sizing:border-box}button,input{font:inherit}button{cursor:pointer;border:1px solid #c8ced5;border-radius:5px;background:#fff;padding:7px 10px;color:#19314f}button:hover{background:#f2f6fa}button:disabled{opacity:.5;cursor:default}
      #bl-toggle,.accent{background:#23486c;color:white;border-color:#23486c}#bl-toggle:hover,.accent:hover{background:#365f86}#bl-toggle{display:block;margin-left:auto;font-weight:bold;box-shadow:0 2px 8px #0003}
      #bl-panel{width:min(850px,calc(100vw - 28px));max-height:76vh;overflow:auto;background:white;border:1px solid #c6ced8;border-radius:9px;box-shadow:0 8px 35px #0004;margin-bottom:10px}
      .header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #d9dfe6;position:sticky;top:0;background:white;z-index:1}
      h2{font-size:17px;margin:0}h3{font-size:15px;margin:15px 0 6px}p{margin:7px 0}.summary{font-weight:bold;font-size:14px}.muted{color:#526170;font-size:12px}.warning{color:#8e5508}.status{background:#f0f5fa;padding:8px;border-radius:4px}
      #bl-content{padding:13px 16px}.controls{display:flex;flex-wrap:wrap;gap:14px;align-items:end;margin:12px 0}.controls label{display:flex;flex-direction:column;gap:4px}.controls .check{flex-direction:row;align-items:center;padding-bottom:6px}
      input[type=number]{width:86px;padding:6px;border:1px solid #c8ced5;border-radius:4px;color:#171717;background:white}table{width:100%;border-collapse:collapse;margin:8px 0;font-size:12px}th,td{text-align:left;padding:7px 5px;border-bottom:1px solid #e0e5eb}th{background:#f6f8fb;color:#41516a}td button{font-size:12px}.actions{display:flex;gap:8px;margin-top:12px}details{border:1px solid #d6dfe7;border-radius:4px;padding:8px;margin:8px 0}summary{cursor:pointer;font-weight:bold}details button{margin-top:8px}
      .recommendations{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin:8px 0 12px}.recommendation{border:1px solid #c6d2df;border-radius:6px;padding:10px;background:#f7fafc}.recommendation-label{font-weight:bold;color:#213d5a}.recommendation-price{font-size:21px;font-weight:bold;margin:4px 0}.recommendation button{margin-top:7px;font-size:12px}.tag{color:#225a49;font-size:11px;font-weight:bold}
      [hidden]{display:none!important}
    `);
    panel=el('section');panel.id='bl-panel';panel.hidden=true;
    const header=append(el('div',undefined,'header'),el('h2','BrickLink Order Optimiser'),btn('Close',()=>{panel.hidden=true;}));
    const content=el('div');content.id='bl-content';panel.append(header,content);
    const toggle=btn('Optimiser',()=>{panel.hidden=!panel.hidden;update();});toggle.id='bl-toggle';root.append(style,panel,toggle);update();
  }
  if(document.body)mount();else document.addEventListener('DOMContentLoaded',mount,{once:true});
})();
