/* =========================================================
   FireSight: one map for prevention and response.
   Prevent = ward risk (hybrid model on 554 real reported fires) + risky places + past fires.
   Detect  = live fires (simulated incidents raised in sim.js).
   Both chips off = plain map.
   ========================================================= */
(function(){
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mob = () => innerWidth < 760;
const pct = x => Math.round(x*100)+'%';
const rr = x => (x>=1?'+':'')+Math.round((x-1)*100)+'%';
const cap = s => s ? s[0].toUpperCase()+s.slice(1) : s;

/* ---------- colours (original FireSight palette) ---------- */
const THEMES = {
  dark:{bg:'#0B1320', rest:'#22324A', wardLine:'#2A3B58', sel:'#FFFFFF', roadMain:'#4A5C78', road:'#34445C', stroke:'#0B1320', place:'#C9D4E3'},
  light:{bg:'#EEF1F5', rest:'#D3DBE6', wardLine:'#A9B6C8', sel:'#0F1B2D', roadMain:'#9AA8BB', road:'#B9C4D2', stroke:'#FFFFFF', place:'#526177'}};
let theme = (()=>{ try{ const t=localStorage.getItem('fs_theme'); if(t==='light'||t==='dark') return t; }catch(e){} return matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'; })();
document.documentElement.dataset.theme = theme;
const TC = () => THEMES[theme];
const TIER_C = ['#22324A','#F0B93B','#EE7F2D','#E23B3B'];
TIER_C[0] = TC().rest;
const REACH_C = ['#2BA36B','#F0B93B','#EE7F2D','#E23B3B'];
const tierOf = r => r<=15?3:r<=30?2:r<=75?1:0;
const reachOf = m => m>15?3:m>10?2:m>6?1:0;

/* ---------- settings (kept in this browser only) ---------- */
const DEFAULTS = {map:'carto', cartoKey:'cb1_5hye_1_a89dee326542c5737d01b22d', notifyUrl:'api/notify', demoKey:'',
  confPhoto:0.25, confCctv:0.40, l2:38, l3:62, data:{ward_model:'', wards:'', places:'', past_fires:'', pois:'', roads_main:''}};
const settings = (()=>{ let s={}; try{ s=JSON.parse(localStorage.getItem('fs_settings')||'{}'); }catch(e){} return {...DEFAULTS, ...s, data:{...DEFAULTS.data, ...(s.data||{})}}; })();
function saveSettings(patch){ Object.assign(settings, patch); try{ localStorage.setItem('fs_settings', JSON.stringify(settings)); }catch(e){} }
const state = {show:{prevent:true, detect:true}, colour:'fires', places:true, past:false, selWard:null};
const data = {};
const FS = window.FS = {state, data, $, $$, esc, reduce, mob, toast, setShow, openWard, closeSheet, cap, settings, saveSettings};

/* ---------- map ---------- */
const map = new maplibregl.Map({
  container:'map',
  style:{version:8, sources:{}, layers:[{id:'bg',type:'background',paint:{'background-color':TC().bg}}]},
  center:[78.455,17.405], zoom:mob()?10.2:11, maxZoom:18, attributionControl:false
});
FS.map = map; window.map = map;
map.addControl(new maplibregl.NavigationControl({showCompass:false}), 'bottom-right');
map.addControl(new maplibregl.GeolocateControl({positionOptions:{enableHighAccuracy:true}, trackUserLocation:false, showAccuracyCircle:true, fitBoundsOptions:{maxZoom:15.5}}), 'bottom-right');

/* ---------- boot ---------- */
let done=0; const steps=$$('#bootSteps li'); steps[0].classList.add('on');
function step(k){ const li=$(`#bootSteps li[data-k="${k}"]`); if(!li||li.classList.contains('ok')) return; li.classList.add('ok'); done++; $('#bootBar').style.width=(done/steps.length*100)+'%'; const nx=li.nextElementSibling; nx&&nx.classList.add('on'); }
const load = (name,k) => fetch(settings.data[name] || `data/${name}.json`).then(r=>{ if(!r.ok) throw new Error(`${name}.json returned ${r.status}`); return r.json(); }).then(j=>{ k&&step(k); return j; });
FS.load = load;
Promise.all([
  Promise.all([load('ward_model'), load('wards')]).then(x=>{ step('w'); return x; }),
  Promise.all([load('places'), load('past_fires')]).then(x=>{ step('p'); return x; }),
  load('pois','s')
]).then(([[wm,wg],[pl,pf],pois])=>{
  Object.assign(data,{wm,wg,pl,pf,pois});
  wm.byId = Object.fromEntries(wm.wards.map(w=>[w.id,w]));
  map.loaded() ? init() : map.on('load', init);
}).catch(e=>{ $('#boot .boot-sub').textContent='Could not load map data ('+e.message+'). Reload the page to try again.'; $('#boot').classList.add('err'); });

// Street map providers, tried in order if one keeps failing:
// 1 CARTO dark (free key, restricted to our site), 2 Esri dark grey (no key), 3 OSM toned down.
// Each has streets under the risk colours and names on top. The CARTO key is a public map key, not a secret.
const carto = n => [`https://basemaps.cartocdn.com/rastertiles/${n}/{z}/{x}/{y}@2x.png?key=${encodeURIComponent(settings.cartoKey||'')}`];
const esri = n => [`https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/${n}/MapServer/tile/{z}/{y}/{x}`];
const PROVIDERS_BY = {
  dark:[
  {attr:'© OpenStreetMap contributors © CARTO', max:19, base:carto('dark_nolabels'), labels:carto('dark_only_labels'), paint:{'raster-contrast':0.2,'raster-brightness-min':0.04}},
  {attr:'Esri, HERE, Garmin, © OpenStreetMap contributors', max:16, base:esri('World_Dark_Gray_Base'), labels:esri('World_Dark_Gray_Reference'), paint:{'raster-contrast':0.15}},
  {attr:'© OpenStreetMap contributors', max:19, base:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], labels:null, paint:{'raster-saturation':-0.9,'raster-brightness-max':0.42,'raster-contrast':0.1,'raster-opacity':0.9}}],
  light:[
  {attr:'© OpenStreetMap contributors © CARTO', max:19, base:carto('light_nolabels'), labels:carto('light_only_labels'), paint:{}},
  {attr:'Esri, HERE, Garmin, © OpenStreetMap contributors', max:16, base:esri('World_Light_Gray_Base'), labels:esri('World_Light_Gray_Reference'), paint:{}},
  {attr:'© OpenStreetMap contributors', max:19, base:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], labels:null, paint:{'raster-saturation':-0.6,'raster-opacity':0.9}}]};
let PROVIDERS = PROVIDERS_BY[theme];
let prov=-1, fails=0, ok=0;
function useProvider(i){
  ['base','labels'].forEach(id=>{ if(map.getLayer(id)) map.removeLayer(id); if(map.getSource(id)) map.removeSource(id); });
  prov=i; fails=0; ok=0; const P=PROVIDERS[i];
  map.addSource('base',{type:'raster',tileSize:256,maxzoom:P.max,attribution:P.attr,tiles:P.base});
  map.addLayer({id:'base',type:'raster',source:'base',paint:P.paint}, 'wardfill');
  if(P.labels){ map.addSource('labels',{type:'raster',tileSize:256,maxzoom:P.max,tiles:P.labels}); map.addLayer({id:'labels',type:'raster',source:'labels'}, 'past'); }
}
const START = {carto:0, esri:1, osm:2};
function basemap(){
  useProvider(START[settings.map]||0);
  map.on('sourcedata',e=>{ if(e.sourceId==='base' && e.tile) ok++; });
  map.on('error',e=>{
    if(!e.sourceId || (e.sourceId!=='base'&&e.sourceId!=='labels') || prov>=PROVIDERS.length-1) return;
    if(++fails>=4 && ok<5) useProvider(prov+1);
  });
}
// main roads drawn from our own OSM extract (same graph the simulator routes on)
function roadLines(){
  load('roads_main').then(j=>{
    const X=i=>78+j.lon[i]/1e5, Y=i=>17+j.lat[i]/1e5, F=[];
    for(let i=0,k=0;i<j.e.length;i+=4,k++){ const a=j.e[i], b=j.e[i+1], c=j.classes[j.e[i+3]], mid=(j.pts[k]||[]).map(q=>[78+q[0]/1e5,17+q[1]/1e5]);
      F.push({type:'Feature',geometry:{type:'LineString',coordinates:[[X(a),Y(a)],...mid,[X(b),Y(b)]]},properties:{c}}); }
    map.getSource('roadnet').setData({type:'FeatureCollection',features:F});
  }).catch(()=>{});
}

function init(){
  const {wg,pl,pf,pois} = data;
  map.addSource('roadnet',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({id:'roadnet',type:'line',source:'roadnet',layout:{'line-cap':'round','line-join':'round'},paint:{
    'line-color':['match',['get','c'],['motorway','trunk','primary'],TC().roadMain,TC().road],
    'line-opacity':['interpolate',['linear'],['zoom'],12,0.9,15,0.25,16,0],
    'line-width':['interpolate',['linear'],['zoom'],10,['match',['get','c'],['motorway','trunk'],1.4,'primary',1,0.5],16,['match',['get','c'],['motorway','trunk'],6,'primary',4.5,2.5]]}});
  map.addSource('wards',{type:'geojson',data:wg,promoteId:'id'});
  map.addLayer({id:'wardfill',type:'fill',source:'wards',paint:{'fill-color':wardColour(),
    'fill-opacity':['interpolate',['linear'],['zoom'],10,['case',['boolean',['feature-state','sel'],false],0.66,['boolean',['feature-state','hov'],false],0.56,0.42],
                    13,['case',['boolean',['feature-state','sel'],false],0.4,['boolean',['feature-state','hov'],false],0.32,0.24],
                    15.5,['case',['boolean',['feature-state','sel'],false],0.16,['boolean',['feature-state','hov'],false],0.12,0.07]]}});
  map.addLayer({id:'wardline',type:'line',source:'wards',paint:{
    'line-color':['case',['boolean',['feature-state','sel'],false],TC().sel,TC().wardLine],
    'line-width':['case',['boolean',['feature-state','sel'],false],2.2,0.6]}});
  map.moveLayer('roadnet','wardline');
  // past fires (real, from news)
  map.addSource('past',{type:'geojson',data:pf});
  map.addLayer({id:'past',type:'circle',source:'past',layout:{visibility:'none'},paint:{
    'circle-color':'#FF6B5E','circle-opacity':.85,'circle-stroke-color':TC().stroke,'circle-stroke-width':1,
    'circle-radius':['interpolate',['linear'],['zoom'],10,2.2,15,6]}});
  // risky places in the top 35 wards
  map.addSource('places',{type:'geojson',data:pl});
  map.addLayer({id:'places',type:'circle',source:'places',minzoom:12,paint:{
    'circle-color':['case',['get','shed'],'#9B7BEA',['<=',['get','r'],5],'#FFD27A',TC().place],
    'circle-radius':['interpolate',['linear'],['zoom'],12,['case',['<=',['get','r'],5],4,2.2],16,['case',['<=',['get','r'],5],8,5]],
    'circle-stroke-color':TC().stroke,'circle-stroke-width':1,
    'circle-opacity':['interpolate',['linear'],['zoom'],12,0,12.6,0.95]}});
  // fire stations (always useful context)
  map.addSource('stations',{type:'geojson',data:{type:'FeatureCollection',features:pois.fire.map(s=>({type:'Feature',geometry:{type:'Point',coordinates:s.ll},properties:{n:s.n}}))}});
  map.addLayer({id:'stations',type:'circle',source:'stations',paint:{'circle-color':'#47C4E8','circle-radius':['interpolate',['linear'],['zoom'],10,3.5,15,7],'circle-stroke-color':'#06202A','circle-stroke-width':1.5}});
  basemap(); roadLines();
  renderRiskCard(); renderLegend(); bind(); applyShow();
  FS.ready = true; document.dispatchEvent(new Event('fs-ready'));
  setTimeout(()=>{ $('#boot').classList.add('gone'); setTimeout(()=>$('#boot')&&$('#boot').remove(),600); }, reduce?0:300);
}

/* ---------- light / dark ---------- */
function setTheme(t){
  theme=t; document.documentElement.dataset.theme=t; try{ localStorage.setItem('fs_theme',t); }catch(e){}
  const b=$('#themeBtn'); if(b){ b.setAttribute('aria-pressed',String(t==='light')); b.title=t==='light'?'Switch to dark map':'Switch to light map'; }
  if(!map.getLayer('wardfill')) return;
  const C=TC(); TIER_C[0]=C.rest;
  map.setPaintProperty('bg','background-color',C.bg);
  map.setPaintProperty('wardfill','fill-color',wardColour());
  map.setPaintProperty('wardline','line-color',['case',['boolean',['feature-state','sel'],false],C.sel,C.wardLine]);
  map.setPaintProperty('roadnet','line-color',['match',['get','c'],['motorway','trunk','primary'],C.roadMain,C.road]);
  map.setPaintProperty('past','circle-stroke-color',C.stroke);
  map.setPaintProperty('places','circle-color',['case',['get','shed'],'#9B7BEA',['<=',['get','r'],5],'#FFD27A',C.place]);
  map.setPaintProperty('places','circle-stroke-color',C.stroke);
  PROVIDERS=PROVIDERS_BY[t]; useProvider(prov<0 ? (START[settings.map]||0) : prov);
  renderLegend(); if(state.selWard) openWard(state.selWard); renderRiskCard();
}
FS.setTheme = setTheme;

/* ---------- settings panel ---------- */
const DATA_INFO = [
  ['ward_model','Ward risk model','Hybrid model on 554 reported fires, 2016 to 2025 (news: TOI, Telangana Today, Hans India, NewsMeter)'],
  ['wards','Ward boundaries','GHMC wards, OpenStreetMap (ODbL)'],
  ['places','Risky places','OpenStreetMap places + shed-like buildings from GHSL / Open Buildings'],
  ['past_fires','Past fires','559 fires geocoded from news reports'],
  ['pois','Fire stations, police, hospitals, schools','OpenCity 2018 (fire stations) + OpenStreetMap'],
  ['roads_main','Roads for routing','OpenStreetMap main roads']];
function openSettings(){
  const S=settings, el=$('#settings');
  el.innerHTML=`<header class="dhead"><div><h2>Settings</h2><p>Saved in this browser only. Phone numbers and alert service keys live on the server.</p></div><button class="x" data-close aria-label="Close">×</button></header>
  <div class="dbody">
    <section class="sset"><h3>Street map</h3>
      <div class="field"><label for="sMap">Map provider</label><select class="inp" id="sMap">
        <option value="carto" ${S.map==='carto'?'selected':''}>CARTO (needs a free key)</option><option value="esri" ${S.map==='esri'?'selected':''}>Esri grey canvas (no key)</option><option value="osm" ${S.map==='osm'?'selected':''}>OpenStreetMap (no key)</option></select></div>
      <div class="field"><label for="sCarto">CARTO API key</label><input class="inp mono" id="sCarto" value="${esc(S.cartoKey)}" autocomplete="off" spellcheck="false"><small class="muted">Free at carto.com/basemaps/apikey. Restrict it to this site's address.</small></div>
    </section>
    <section class="sset"><h3>Alerts</h3>
      <div class="field"><label for="sNotify">Alert service address</label><input class="inp mono" id="sNotify" value="${esc(S.notifyUrl)}" spellcheck="false"></div>
      <div class="field"><label for="sKey">Demo key</label><input class="inp" id="sKey" type="password" value="${esc(S.demoKey)}" autocomplete="off"><small class="muted">Only if DEMO_KEY is set on the server.</small></div>
      <button class="btn small" id="sTest">Test alert service</button> <span id="sTestOut" class="muted"></span>
      <p class="note">Twilio, WhatsApp and Telegram keys and the phone numbers for each role are set as environment variables in Vercel, never here, so they are not exposed in the browser.</p>
    </section>
    <section class="sset"><h3>Fire detector</h3>
      <div class="row2"><div class="field"><label for="sConfP">Photo confidence</label><input class="inp" id="sConfP" type="number" min="0.05" max="0.95" step="0.05" value="${S.confPhoto}"></div>
      <div class="field"><label for="sConfC">CCTV confidence</label><input class="inp" id="sConfC" type="number" min="0.05" max="0.95" step="0.05" value="${S.confCctv}"></div></div>
      <small class="muted">Lower finds more fires but more false alarms. Tested best: 0.25 for photos, 0.40 for CCTV.</small>
    </section>
    <section class="sset"><h3>Incident levels</h3>
      <div class="row2"><div class="field"><label for="sL2">Level 2 from (points)</label><input class="inp" id="sL2" type="number" min="10" max="90" value="${S.l2}"></div>
      <div class="field"><label for="sL3">Level 3 from (points)</label><input class="inp" id="sL3" type="number" min="20" max="95" value="${S.l3}"></div></div>
    </section>
    <section class="sset"><h3>Data sources</h3>
      ${DATA_INFO.map(([k,n,src])=>`<div class="field"><label for="sD_${k}">${n}</label><small class="muted">${src}</small><input class="inp mono" id="sD_${k}" placeholder="data/${k}.json (built in)" value="${esc(S.data[k])}" spellcheck="false"></div>`).join('')}
      <p class="note">To use your own data, give a web address to a JSON file in the same format. Leave empty for the built-in file. The page reloads to use them. Rebuild the built-in files with scripts/build-firesight-data.py.</p>
    </section>
  </div>
  <footer class="dfoot"><button class="btn primary" id="sSave">Save</button><button class="btn ghost" id="sReset">Reset to defaults</button></footer>`;
  el.classList.add('open'); el.setAttribute('aria-hidden','false');
  const close=()=>{ el.classList.remove('open'); el.setAttribute('aria-hidden','true'); };
  el.querySelector('[data-close]').onclick=close;
  el.querySelector('#sTest').onclick=async()=>{ const out=$('#sTestOut'); out.textContent='Checking…';
    try{ const r=await fetch(el.querySelector('#sNotify').value,{cache:'no-store'}); const j=await r.json();
      const roles=Object.entries(j.roles||{}).filter(([,v])=>v.length).map(([k,v])=>`${k.toLowerCase()} (${v.join(', ')})`);
      out.textContent = j.service ? `Connected. ${roles.length?'Set up: '+roles.join('; '):'No phones set yet.'}${j.keyRequired?' Needs a demo key.':''}` : 'Reached, but it is not the alert service.'; }
    catch(e){ out.textContent='Not reachable. Alerts will be logged only.'; } };
  el.querySelector('#sReset').onclick=()=>{ try{ localStorage.removeItem('fs_settings'); }catch(e){} location.reload(); };
  el.querySelector('#sSave').onclick=()=>{
    const v=id=>el.querySelector(id).value.trim(), num=(id,lo,hi,d)=>{ const x=parseFloat(v(id)); return isFinite(x)?Math.min(hi,Math.max(lo,x)):d; };
    const before=JSON.stringify([settings.map,settings.cartoKey,settings.data]);
    const l2=num('#sL2',10,90,38), l3=Math.max(l2+1, num('#sL3',20,95,62));
    saveSettings({map:v('#sMap'), cartoKey:v('#sCarto'), notifyUrl:v('#sNotify')||'api/notify', demoKey:el.querySelector('#sKey').value,
      confPhoto:num('#sConfP',0.05,0.95,0.25), confCctv:num('#sConfC',0.05,0.95,0.4), l2, l3,
      data:Object.fromEntries(DATA_INFO.map(([k])=>[k, v('#sD_'+k)]))});
    FS.resetBackend && FS.resetBackend();
    if(JSON.stringify([settings.map,settings.cartoKey,settings.data])!==before){ toast('Saved. Reloading to use the new map or data…'); setTimeout(()=>location.reload(),900); }
    else { toast('Settings saved', null, true); close(); }
  };
}

/* ---------- show / hide (chips) ---------- */
function setShow(k, on){ state.show[k]=on; applyShow(); }
function applyShow(){
  const {prevent, detect} = state.show;
  document.body.classList.toggle('show-prevent', prevent); document.body.classList.toggle('show-detect', detect);
  $$('.chip[data-show]').forEach(b=>b.setAttribute('aria-pressed', String(state.show[b.dataset.show])));
  if(!map.getLayer('wardfill')) return;
  const v = on => on?'visible':'none';
  ['wardfill','wardline'].forEach(l=>map.setLayoutProperty(l,'visibility',v(prevent)));
  map.setLayoutProperty('places','visibility',v(prevent&&state.places));
  map.setLayoutProperty('past','visibility',v(prevent&&state.past));
  map.setLayoutProperty('stations','visibility',v(prevent||detect));
  if(!prevent && state.selWard) closeSheet();
  document.dispatchEvent(new CustomEvent('fs-show',{detail:{...state.show}}));
}

/* ---------- colouring ---------- */
function wardColour(){
  if(state.colour==='reach') return ['step',['get','resp'],REACH_C[0],6,REACH_C[1],10,REACH_C[2],15,REACH_C[3]];
  if(state.colour==='new') return ['step',['get','trank'],TIER_C[3],16,TIER_C[2],31,TIER_C[1],76,TIER_C[0]];
  return ['step',['get','rank'],TIER_C[3],16,TIER_C[2],31,TIER_C[1],76,TIER_C[0]];
}
const LEGENDS = {
  fires:{t:'Expected fires a year, ranked', rows:[[TIER_C[3],'Top 15 wards'],[TIER_C[2],'16 to 30'],[TIER_C[1],'31 to 75'],[TIER_C[0],'The rest']]},
  new:{t:'Risk from places alone, no fire history', rows:[[TIER_C[3],'Top 15 wards'],[TIER_C[2],'16 to 30'],[TIER_C[1],'31 to 75'],[TIER_C[0],'The rest']]},
  reach:{t:'Fire tender drive time to the ward', rows:[[REACH_C[3],'Over 15 min'],[REACH_C[2],'10 to 15 min'],[REACH_C[1],'6 to 10 min'],[REACH_C[0],'Under 6 min']]},
};
function renderLegend(){
  const L=LEGENDS[state.colour];
  $('#legend').innerHTML=`<h3>${L.t}</h3>${L.rows.map(([c,t])=>`<div class="lg"><i style="background:${c}"></i>${t}</div>`).join('')}
    <div class="lg-pts">${state.places?`<span><i class="pt" style="background:#FFD27A"></i>Riskiest places</span><span><i class="pt" style="background:#9B7BEA"></i>Shed or godown</span>`:''}
    ${state.past?`<span><i class="pt" style="background:#FF6B5E"></i>Past fire</span>`:''}<span><i class="pt" style="background:#47C4E8"></i>Fire station</span></div>`;
}
function setColour(c){ state.colour=c; map.setPaintProperty('wardfill','fill-color',wardColour()); renderLegend();
  $$('#colourSeg button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.c===c))); }

/* ---------- risk card ---------- */
const SHORT = {'godown/warehouse':'Godowns','small manufacturing unit':'Small factories','scrap/plastic godown':'Scrap godowns','chemical/pharma factory':'Chemical units',
  'other factory':'Factories','shop':'Shops','shopping complex/mall':'Shopping complexes','restaurant/hotel/bakery':'Restaurants','office/IT building':'Offices',
  'hospital/clinic':'Hospitals','school/college/coaching':'Schools','hostel':'Hostels','cinema/function hall':'Function halls','fuel station':'Fuel stations',
  'transformer/substation':'Transformers','apartment':'Apartments','independent house':'Houses','slum/informal housing':'Informal housing','shed-like building':'Shed-like building'};
FS.SHORT = SHORT;
const typeName = t => SHORT[t] || cap(t);
function renderRiskCard(){
  const wm=data.wm, t=wm.test, top=wm.wards.slice(0,6);
  $('#riskGist').textContent = `Highest: ${wm.wards.slice(0,3).map(w=>w.name).join(', ')}`;
  const sigF = wm.factors.filter(f=>f.sig);
  const rates = wm.rates.filter(r=>!r.low && r.group==='per mapped place').sort((a,b)=>b.rate-a.rate);
  $('#riskPin').innerHTML=`
    <div class="seg small full" id="colourSeg" role="group" aria-label="Colour wards by">
      <button data-c="fires" aria-pressed="true">Expected fires</button><button data-c="reach" aria-pressed="false">Tender reach</button><button data-c="new" aria-pressed="false">Places only</button></div>
    <div class="stats">
      <div><b>${wm.fires_used}</b><span>real fires the model learned from, 2016 to 2025</span></div>
      <div><b>${pct(t.hybrid[0])}</b><span>of 2024–25 fires were in its top 30 wards</span></div>
      <div><b>${wm.osmania.hit} of ${wm.osmania.of}</b><span>fire-dept hotspots in its top 35</span></div>
    </div>
    <h2 class="mt">Highest risk wards</h2>
    <div id="wardTop">${top.map(w=>`<button class="toprow" data-w="${w.id}"><span><b>${esc(w.name)}</b><small>${w.exp.toFixed(1)} fires a year · tender ${Math.round(w.resp)} min</small></span><em style="background:${TIER_C[tierOf(w.rank)]};color:#111">#${w.rank}</em></button>`).join('')}</div>
    <div class="toggles">
      <label class="tg"><input type="checkbox" id="tgPlaces" ${state.places?'checked':''}><span>Riskiest places</span></label>
      <label class="tg"><input type="checkbox" id="tgPast" ${state.past?'checked':''}><span>Past fires (${data.pf.features.length})</span></label>
    </div>
    <details class="how"><summary>How a ward is scored</summary>
      <p class="note"><b>1. What kind of places are there.</b> From 619 fires read in the news, the model learned how often each kind of place burns. Per place a year:</p>
      <div class="rates">${rates.slice(0,5).map(r=>`<div><span>${typeName(r.t)}</span><b>${(r.rate*1000).toFixed(1)}</b><small>per 1,000</small></div>`).join('')}</div>
      <p class="note">Godowns, scrap yards and factories burn most for their size, but the map hardly shows where they are, so the model also looks for large low sheds.</p>
      <p class="note"><b>2. The area around them.</b> ${sigF.map(f=>`${f.name.toLowerCase()} ${rr(f.rr)}`).join(', ')} per step above the city average.</p>
      <p class="note"><b>3. Its own fire history.</b> Wards with many reported fires lean on their history, others lean on steps 1 and 2. Colour by <i>Places only</i> to see the score without history: this is the version that works in a new city.</p>
      <p class="note"><b>4. Tender reach</b> is not in the score: it is shown next to it, so a risky ward far from a station stands out.</p>
      <p class="note"><b>How good is it.</b> Trained on 2016 to 2023, tested on 2024 to 2025. Top 30 wards held ${pct(t.hybrid[0])} of the fires (range ${pct(t.hybrid[1][0])} to ${pct(t.hybrid[1][1])}). Past fires alone: ${pct(t.past_fires[0])}. Places only: ${pct(t.type_only[0])}. Picking at random: 20%.</p>
      <p class="note">Fires come from news reports, not fire department records, so small fires are under-counted. Wards, places and roads © OpenStreetMap contributors (ODbL). Fire stations: OpenCity 2018. Building data: GHSL / JRC R2023A.</p>
    </details>`;
  $$('#colourSeg button').forEach(b=>b.onclick=()=>setColour(b.dataset.c));
  $$('#wardTop .toprow').forEach(el=>el.onclick=()=>{ openWard(el.dataset.w,true); if(mob()) setCollapsed($('#riskCard'),true); });
  $('#tgPlaces').onchange=e=>{ state.places=e.target.checked; applyShow(); renderLegend(); };
  $('#tgPast').onchange=e=>{ state.past=e.target.checked; applyShow(); renderLegend(); };
}
function setCollapsed(sec,c){ sec.classList.toggle('collapsed',c); sec.querySelector('.phead').setAttribute('aria-expanded',String(!c)); }
FS.setCollapsed = setCollapsed;

/* ---------- ward sheet ---------- */
function selectWard(id){ if(state.selWard) map.setFeatureState({source:'wards',id:state.selWard},{sel:false}); state.selWard=id; if(id) map.setFeatureState({source:'wards',id},{sel:true}); }
function bounds(geom){ let a=[180,90,-180,-90]; const walk=c=>{ if(typeof c[0]==='number') a=[Math.min(a[0],c[0]),Math.min(a[1],c[1]),Math.max(a[2],c[0]),Math.max(a[3],c[1])]; else c.forEach(walk); }; walk(geom.coordinates); return [[a[0],a[1]],[a[2],a[3]]]; }
FS.fitPad = () => mob() ? {top:80,bottom:Math.round(innerHeight*.5),left:30,right:30} : {top:90,bottom:60,left:450,right: document.body.classList.contains('drawer-open')?560:360};
function openWard(id, fly){
  const w=data.wm.byId[id]; if(!w) return; selectWard(id);
  if(fly){ const f=data.wg.features.find(x=>x.properties.id===id); map.fitBounds(bounds(f.geometry),{padding:FS.fitPad(),maxZoom:14.2,duration:reduce?0:1200}); }
  const tier=tierOf(w.rank), lvl=['Lower','Medium','High','Highest'][tier];
  const osm=data.wm.osmania.rows.find(r=>String(r.ward_no)===String(w.no));
  const reach = w.resp>15?['bad','Slow']:w.resp>10?['warn','Slowish']:['ok','Good'];
  const sens = [w.schools&&`${w.schools} school${w.schools>1?'s':''}`, w.hosp&&`${w.hosp} hospital${w.hosp>1?'s':''}`].filter(Boolean);
  const haz = [w.fuel&&`${w.fuel} fuel station${w.fuel>1?'s':''}`, w.power&&`${w.power} substation${w.power>1?'s':''}`, w.sheds&&`${w.sheds} shed-like building${w.sheds>1?'s':''}`].filter(Boolean);
  $('#sheet').innerHTML=`
   <div class="sh-head"><div class="score" style="--c:${TIER_C[tier]}"><b>#${w.rank}</b><span>of ${data.wm.wards.length}</span></div>
     <div><h2>${esc(w.name)}</h2><p>${lvl} risk · GHMC ward ${w.no}</p></div>
     <button class="x" aria-label="Close" data-close>×</button></div>
   <div class="facts three">
     <div><span>Expected fires</span><b>${w.exp.toFixed(1)} a year</b></div>
     <div><span>Fire tender</span><b class="${reach[0]}">${Math.round(w.resp)} min</b></div>
     <div><span>Reported since 2016</span><b>${w.obs}</b></div>
   </div>
   <h3>Riskiest places here</h3>
   ${w.places.length?`<div class="plist">${w.places.map((p,i)=>`<button class="prow" data-i="${i}"><i class="pt" style="background:${p.t==='shed-like building'?'#9B7BEA':'#FFD27A'}"></i><span><b>${esc(p.n||typeName(p.t))}</b><small>${esc(p.n?typeName(p.t):placeWhy(p))}</small></span></button>`).join('')}</div>`
     :`<p class="why none">No mapped places stand out. The risk comes from the area itself.</p>`}
   <details class="dsec"><summary>Why this ward</summary>
     ${w.why.length?w.why.map(t=>`<p class="why m">${esc(cap(t))}</p>`).join(''):''}
     ${w.types.length?`<p class="why m">Most expected fires come from ${w.types.slice(0,3).map(t=>typeName(t.t).toLowerCase()).join(', ')}${w.types.some(t=>t.low)?' (rough: these are hard to count from maps)':''}</p>`:''}
     <p class="why m">${w.own>.6?`Leans mostly on its own fire history (${w.obs} reported fires)`:`Few fires reported here, so the score leans on its places and area`}</p>
     ${osm?`<p class="why g">Also named a very high risk ward in the Osmania University study of 2017 to 2024 fire department records</p>`:''}
     <p class="note">Without fire history it would rank #${w.trank}.</p>
   </details>
   <details class="dsec"><summary>Response and sensitive sites</summary>
     <div class="kvs">
       <div class="kv"><span>Fire tender from the nearest station</span><b>About ${Math.round(w.resp)} min by road</b> <small class="muted">${reach[1]}</small></div>
       ${sens.length?`<div class="kv"><span>Need early warning in a fire</span><b>${sens.join(', ')}</b></div>`:''}
       ${haz.length?`<div class="kv"><span>Can make a fire worse</span><b>${haz.join(', ')}</b></div>`:''}
     </div>
     <p class="note">Drive time is estimated on OSM roads at typical city speeds, from the ward's centre.</p>
   </details>
   <div class="sheet-cta"><button class="btn full" data-sim>Simulate a fire in this ward</button></div>`;
  $('#sheet [data-close]').onclick=closeSheet;
  $('#sheet [data-sim]').onclick=()=>{ closeSheet(); FS.startSim && FS.startSim(w.ctr); };
  $$('#sheet .prow').forEach(b=>b.onclick=()=>{ const p=w.places[+b.dataset.i]; map.flyTo({center:p.ll,zoom:16.2,duration:reduce?0:1200}); placePopup(p.ll, {t:p.t,n:p.n||'',why:p.why.join('; ')}); });
  $('#sheet').classList.add('open'); document.body.classList.add('sheet-open');
}
function placeWhy(p){ const s=(p.why&&p.why[1])||''; return s.replace(/,\s*~.*/,'').replace(/m2/,'m²'); }
function closeSheet(){ $('#sheet').classList.remove('open'); document.body.classList.remove('sheet-open'); selectWard(null); }

/* ---------- popups ---------- */
const pop = new maplibregl.Popup({closeButton:true,offset:10,className:'card-pop',maxWidth:'300px'});
function placePopup(ll, p){
  const reasons = String(p.why||'').split(/;\s*/).filter(Boolean).slice(0,3);
  pop.setLngLat(ll).setHTML(`<b>${esc(p.n||typeName(p.t))}</b><small>${esc(p.n?typeName(p.t):'Shed-like building, from footprint and height')}</small>
    <ul>${reasons.map(r=>`<li>${esc(cap(r.replace(/ - .*/,'')))}</li>`).join('')}</ul>`).addTo(map);
}
function pastPopup(ll, p){
  pop.setLngLat(ll).setHTML(`<b>${esc(typeName(p.t))} fire</b><small>${esc(p.d)}${p.c&&p.c!=='unknown'?' · '+esc(p.c):''}</small>
    ${p.h?`<p>${esc(p.h)}</p>`:''}${p.u?`<a href="${esc(p.u)}" target="_blank" rel="noopener">News report</a>`:''}`).addTo(map);
}

/* ---------- events ---------- */
function bind(){
  $$('.chip[data-show]').forEach(b=>b.onclick=()=>setShow(b.dataset.show, !state.show[b.dataset.show]));
  $('#themeBtn').onclick=()=>setTheme(theme==='light'?'dark':'light'); setTheme(theme);
  $('#setBtn').onclick=openSettings;
  $$('.float.card > .phead').forEach(b=>b.onclick=()=>setCollapsed(b.parentElement, !b.parentElement.classList.contains('collapsed')));
  const tip=new maplibregl.Popup({closeButton:false,offset:10,className:'tip'}); let hov=null;
  map.on('mousemove','wardfill',e=>{
    if(FS.picking) return;
    const id=e.features[0].properties.id; map.getCanvas().style.cursor='pointer';
    if(hov!==id){ hov&&map.setFeatureState({source:'wards',id:hov},{hov:false}); hov=id; map.setFeatureState({source:'wards',id},{hov:true}); }
    const w=data.wm.byId[id];
    tip.setLngLat(e.lngLat).setHTML(`${esc(w.name)}<span class="mono"> #${w.rank}</span>`).addTo(map);
  });
  map.on('mouseleave','wardfill',()=>{ hov&&map.setFeatureState({source:'wards',id:hov},{hov:false}); hov=null; map.getCanvas().style.cursor=''; tip.remove(); });
  ['places','past','stations'].forEach(l=>{ map.on('mouseenter',l,()=>map.getCanvas().style.cursor='pointer'); map.on('mouseleave',l,()=>map.getCanvas().style.cursor=''); });
  map.on('click',e=>{
    if(FS.picking){ FS.picking(e.lngLat); return; }
    const hit=map.queryRenderedFeatures(e.point,{layers:['places','past','stations'].filter(l=>map.getLayoutProperty(l,'visibility')!=='none')})[0];
    if(hit){ const p=hit.properties, ll=hit.geometry.coordinates;
      if(hit.layer.id==='places') return placePopup(ll,p);
      if(hit.layer.id==='past') return pastPopup(ll,p);
      return pop.setLngLat(ll).setHTML(`<b>${esc(p.n)}</b><small>Fire station</small>`).addTo(map); }
    if(state.show.prevent){ const f=map.queryRenderedFeatures(e.point,{layers:['wardfill']})[0]; if(f) return openWard(f.properties.id); }
    closeSheet();
  });
  addEventListener('keydown',e=>{ if(e.key==='Escape' && $('#settings').classList.contains('open') && !$('#modal').classList.contains('show')){ $('#settings').classList.remove('open'); $('#settings').setAttribute('aria-hidden','true'); e.stopImmediatePropagation(); } });
  addEventListener('keydown',e=>{ if(e.key==='Escape' && $('#sheet').classList.contains('open') && !$('#modal').classList.contains('show') && !document.body.classList.contains('drawer-open')) closeSheet(); });
  if(mob()) setCollapsed($('#riskCard'), true);
}

/* ---------- toast ---------- */
let tt=null;
function toast(text, onClick, ok){
  const t=$('#toast'); t.textContent=text; t.classList.toggle('okt',!!ok); t.classList.add('show');
  t.style.pointerEvents=onClick?'auto':'none'; t.style.cursor=onClick?'pointer':''; t.onclick=onClick?()=>{ t.classList.remove('show'); onClick(); }:null;
  clearTimeout(tt); tt=setTimeout(()=>t.classList.remove('show'), onClick?6000:3200);
}

/* ---------- ward lookup for a point ---------- */
FS.wardAt = function(ll){
  const [x,y]=ll;
  const inRing=(r)=>{ let c=false; for(let i=0,j=r.length-1;i<r.length;j=i++){ const [xi,yi]=r[i],[xj,yj]=r[j]; if(((yi>y)!==(yj>y)) && x<(xj-xi)*(y-yi)/(yj-yi)+xi) c=!c; } return c; };
  for(const f of data.wg.features){ const g=f.geometry, polys=g.type==='Polygon'?[g.coordinates]:g.coordinates;
    for(const p of polys){ if(inRing(p[0]) && !p.slice(1).some(inRing)) return data.wm.byId[f.properties.id]; } }
  return null;
};
})();
