/* =========================================================
   FireSight: simulate a fire, check it, respond.
   1 Place  2 Photos  3 Details  4 Check and raise.
   Photos are checked on this device by the fire detector (YOLO11n) and by
   trust signals (camera data, time, place, re-use). No fire in any photo = no incident.
   Responders, schools and hospitals are real (OpenCity 2018 + OSM); drive times are estimates.
   Nothing is sent without an officer confirming each action.
   ========================================================= */
(function(){
'use strict';
const FS = window.FS, {$, $$, esc, reduce, toast, map, data, cap} = FS;
const wait = ms => new Promise(r=>setTimeout(r, reduce?0:ms));
const pad = n => String(n).padStart(2,'0');
const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const DAY = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const when = d => `${DAY[d.getDay()]} ${d.getDate()} ${d.toLocaleString('en-IN',{month:'short'})}, ${hhmm(d)}`;
const fmtM = m => m<1000 ? `${Math.round(m/10)*10} m` : `${(m/1000).toFixed(1)} km`;
const metres = (a,b) => { const k=Math.PI/180, x=(b[0]-a[0])*k*Math.cos((a[1]+b[1])/2*k), y=(b[1]-a[1])*k; return Math.hypot(x,y)*6371000; };

/* ---------- icons ---------- */
const ICON = {
  truck:'<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  route:'<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8 18h6a3.5 3.5 0 0 0 0-7h-4a3.5 3.5 0 0 1 0-7h6"/>',
  megaphone:'<path d="M4 10v4h3l7 4V6L7 10H4z"/><path d="M17.5 9.5a3.5 3.5 0 0 1 0 5"/>',
  alert:'<path d="M12 3 2.5 20h19L12 3z"/><path d="M12 10v4.5M12 17.2v.3"/>',
  cross:'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/>',
  amb:'<path d="M3 16V9h10v7M13 11h4l3 3v2h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="16.5" cy="17.5" r="1.8"/><path d="M8 10.5v3M6.5 12h3"/>',
  shield:'<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3z"/>',
  bolt:'<path d="M13 3 5 13.5h6L10 21l9-11h-6l1-7z"/>',
  check:'<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.6L16.5 9"/>',
  school:'<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  gas:'<path d="M8 3h8v3H8zM6 6h12v15H6z"/><path d="M10 11h4"/>',
  flask:'<path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3"/>',
  fuel:'<path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M14 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V8l-3-3"/>',
  wind:'<path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7"/>',
  traffic:'<rect x="8" y="3" width="8" height="16" rx="2.5"/><circle cx="12" cy="7" r="1.3"/><circle cx="12" cy="11" r="1.3"/><circle cx="12" cy="15" r="1.3"/>',
  pin:'<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.4"/>',
  img:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
};
const svg = (k, c='currentColor') => `<svg viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

/* =========================================================
   Roads: Dijkstra on OSM main roads (loaded on first use)
   ========================================================= */
let RD = null;
async function roads(){
  if(RD) return RD;
  const j = await FS.load('roads_main');
  const n = j.lon.length, lon = new Float64Array(n), lat = new Float64Array(n);
  for(let i=0;i<n;i++){ lon[i]=78+j.lon[i]/1e5; lat[i]=17+j.lat[i]/1e5; }
  const E = [], adj = Array.from({length:n},()=>[]), sp = j.classes.map(c=>j.speed_kmh[c]);
  for(let i=0;i<j.e.length;i+=4){ const a=j.e[i], b=j.e[i+1], L=j.e[i+2], c=j.e[i+3], k=E.length;
    E.push({a,b,L,c,t:L/(sp[c]*1000/60)}); adj[a].push(k); adj[b].push(k); }
  RD = {n, lon, lat, E, adj, pts:j.pts, junc:new Set(j.junctions), classes:j.classes};
  return RD;
}
function nearestNode(ll){
  const R=RD, c=Math.cos(ll[1]*Math.PI/180)**2; let best=-1, bd=Infinity;
  for(let i=0;i<R.n;i++){ const dx=R.lon[i]-ll[0], dy=R.lat[i]-ll[1], d=dx*dx*c+dy*dy; if(d<bd){bd=d;best=i;} }
  return {i:best, m:Math.sqrt(bd)*111320};
}
function dijkstra(src){
  const R=RD, dist=new Float64Array(R.n).fill(Infinity), via=new Int32Array(R.n).fill(-1);
  const h=[]; const push=(d,i)=>{ h.push([d,i]); let k=h.length-1; while(k){ const p=(k-1)>>1; if(h[p][0]<=h[k][0]) break; [h[p],h[k]]=[h[k],h[p]]; k=p; } };
  const pop=()=>{ const top=h[0], last=h.pop(); if(h.length){ h[0]=last; let k=0; for(;;){ const l=2*k+1, r=l+1; let m=k; if(l<h.length&&h[l][0]<h[m][0]) m=l; if(r<h.length&&h[r][0]<h[m][0]) m=r; if(m===k) break; [h[m],h[k]]=[h[k],h[m]]; k=m; } } return top; };
  dist[src]=0; push(0,src);
  while(h.length){ const [d,x]=pop(); if(d>dist[x]) continue;
    for(const k of R.adj[x]){ const e=R.E[k], y=e.a===x?e.b:e.a, nd=d+e.t; if(nd<dist[y]){ dist[y]=nd; via[y]=k; push(nd,y); } } }
  return {dist, via};
}
// path from node `to` back to the Dijkstra source, as coordinates from `to` to the source
function pathFrom(sp, to){
  const R=RD, out=[[R.lon[to],R.lat[to]]], nodes=[to]; let x=to, guard=0;
  while(sp.via[x]>=0 && guard++<20000){ const k=sp.via[x], e=R.E[k], y=e.a===x?e.b:e.a;
    let p=(R.pts[k]||[]).map(q=>[78+q[0]/1e5, 17+q[1]/1e5]); if(e.a!==x) p=p.reverse();
    out.push(...p, [R.lon[y],R.lat[y]]); nodes.push(y); x=y; }
  return {coords:out, nodes};
}
function distToLine(p, line){
  let best=Infinity; const k=Math.cos(p[1]*Math.PI/180)*111320, K=111320;
  for(let i=0;i<line.length-1;i++){ const ax=(line[i][0]-p[0])*k, ay=(line[i][1]-p[1])*K, bx=(line[i+1][0]-p[0])*k, by=(line[i+1][1]-p[1])*K;
    const dx=bx-ax, dy=by-ay, L=dx*dx+dy*dy, t=L?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/L)):0; best=Math.min(best, Math.hypot(ax+t*dx, ay+t*dy)); }
  return best;
}

/* =========================================================
   Photo checks: fire detector + trust signals
   ========================================================= */
function readExif(buf){
  try{
    const v=new DataView(buf); if(v.getUint16(0)!==0xFFD8) return null;
    let o=2;
    while(o<v.byteLength-4){ const m=v.getUint16(o), len=v.getUint16(o+2);
      if(m===0xFFE1 && v.getUint32(o+4)===0x45786966){ return tiff(v, o+10); }
      if((m&0xFF00)!==0xFF00) break; o+=2+len; }
  }catch(e){}
  return null;
  function tiff(v, t){
    const le=v.getUint16(t)===0x4949, u16=p=>v.getUint16(p,le), u32=p=>v.getUint32(p,le);
    const str=(p,n)=>{ let s=''; for(let i=0;i<n;i++){ const c=v.getUint8(p+i); if(!c) break; s+=String.fromCharCode(c);} return s.trim(); };
    const ifd=(p)=>{ const out={}, n=u16(p); for(let i=0;i<n;i++){ const e=p+2+i*12, tag=u16(e), type=u16(e+2), cnt=u32(e+4), vo=e+8;
        const at = (type===2&&cnt>4)||(type===5)||(type===3&&cnt>2)||(type===4&&cnt>1) ? t+u32(vo) : vo;
        if(type===2) out[tag]=str(at,cnt); else if(type===3) out[tag]=u16(at); else if(type===4) out[tag]=u32(at);
        else if(type===5) out[tag]=Array.from({length:cnt},(_,j)=>u32(at+j*8)/(u32(at+j*8+4)||1)); }
      return out; };
    const r={}, i0=ifd(t+u32(t+4));
    r.make=i0[0x010F]; r.model=i0[0x0110]; r.software=i0[0x0131]; r.dt=i0[0x0132];
    if(i0[0x8769]){ const ex=ifd(t+i0[0x8769]); r.dto=ex[0x9003]||ex[0x9004]; }
    if(i0[0x8825]){ const g=ifd(t+i0[0x8825]); const dms=a=>a&&a[0]+a[1]/60+a[2]/3600;
      const la=dms(g[2]), lo=dms(g[4]); if(la&&lo) r.gps=[(g[3]==='W'?-1:1)*lo,(g[1]==='S'?-1:1)*la]; }
    return r;
  }
}
const exifDate = s => { const m=/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(s||''); return m?new Date(+m[1],m[2]-1,+m[3],+m[4],+m[5],+m[6]):null; };
function dhash(src){
  return new Promise(res=>{ const img=new Image(); img.onload=()=>{ const c=document.createElement('canvas'); c.width=9; c.height=8; const x=c.getContext('2d',{willReadFrequently:true});
      x.drawImage(img,0,0,9,8); let d; try{ d=x.getImageData(0,0,9,8).data; }catch(e){ return res(null); }
      let bits=''; for(let y=0;y<8;y++) for(let xx=0;xx<8;xx++){ const i=(y*9+xx)*4, j=i+4; bits+=(d[i]+d[i+1]+d[i+2])>(d[j]+d[j+1]+d[j+2])?'1':'0'; }
      res(bits); }; img.onerror=()=>res(null); img.src=src; });
}
const ham = (a,b) => { let n=0; for(let i=0;i<a.length;i++) if(a[i]!==b[i]) n++; return n; };
let SEEN=[]; try{ SEEN=JSON.parse(localStorage.getItem('fs_seen_photos')||'[]'); }catch(e){}
const remember = (h,id) => { if(!h) return; SEEN.push({h,id}); SEEN=SEEN.slice(-200); try{ localStorage.setItem('fs_seen_photos',JSON.stringify(SEEN)); }catch(e){} };

function colourCheck(src){
  return new Promise(res=>{ const img=new Image(); img.onload=()=>{ const c=document.createElement('canvas'), w=160, h=Math.max(1,Math.round(img.height/img.width*160)); c.width=w; c.height=h;
      const x=c.getContext('2d'); x.drawImage(img,0,0,w,h); let d; try{ d=x.getImageData(0,0,w,h).data; }catch(e){ return res(null); }
      let f=0,sm=0,n=w*h; for(let i=0;i<d.length;i+=4){ const r=d[i],g=d[i+1],b=d[i+2]; if(r>170&&r>g&&g>b&&r-b>70&&g>50) f++; else if(Math.abs(r-g)<18&&Math.abs(g-b)<18&&r>55&&r<175) sm++; }
      res({model:false, fire:f/n*100, smoke:Math.min(60,sm/n*100), boxes:[]}); }; img.onerror=()=>res(null); img.src=src; });
}
function annotate(src, vis){
  if(!vis||!vis.model||!vis.boxes.length) return Promise.resolve(src);
  return new Promise(res=>{ const img=new Image(); img.onload=()=>{ const c=document.createElement('canvas'); c.width=img.naturalWidth; c.height=img.naturalHeight; const x=c.getContext('2d'); x.drawImage(img,0,0);
    const lw=Math.max(2,Math.round(c.width/220)), fs=Math.max(12,Math.round(c.width/45)); x.font=`600 ${fs}px IBM Plex Sans, sans-serif`; x.lineWidth=lw;
    for(const b of vis.boxes){ const col=b.cls===1?'#FF5A1F':'#9AA6B8'; x.strokeStyle=col; x.strokeRect(b.x1,b.y1,b.x2-b.x1,b.y2-b.y1);
      const t=`${b.label} ${(b.score*100).toFixed(0)}%`, tw=x.measureText(t).width+8, ty=Math.max(0,b.y1-fs-6); x.fillStyle=col; x.fillRect(b.x1,ty,tw,fs+6); x.fillStyle='#fff'; x.fillText(t,b.x1+4,ty+fs); }
    try{ res(c.toDataURL('image/jpeg',.88)); }catch(e){ res(src); } }; img.onerror=()=>res(src); img.src=src; });
}
// How much of the photo outside the fire is plain dark background with no detail (stock flame images, graphics)
function scene(src, boxes){
  return new Promise(res=>{ const img=new Image(); img.onload=()=>{ const W=160, H=Math.max(1,Math.round(img.height/img.width*160)), k=W/img.naturalWidth;
      const c=document.createElement('canvas'); c.width=W; c.height=H; const x=c.getContext('2d',{willReadFrequently:true}); x.drawImage(img,0,0,W,H);
      let d; try{ d=x.getImageData(0,0,W,H).data; }catch(e){ return res(null); }
      const inBox=(px,py)=>boxes.some(b=>px>=b.x1*k&&px<=b.x2*k&&py>=b.y1*k&&py<=b.y2*k);
      const lum=i=>0.299*d[i]+0.587*d[i+1]+0.114*d[i+2], warm=i=>d[i]>150&&d[i]>d[i+1]&&d[i+1]>=d[i+2]&&d[i]-d[i+2]>60;
      let n=0, dark=0, detail=0;
      for(let py=0;py<H;py++) for(let px=0;px<W-1;px++){ const i=(py*W+px)*4; if(inBox(px,py)||warm(i)) continue; n++;
        const L=lum(i); if(L<28) dark++; else if(Math.abs(L-lum(i+4))>10) detail++; }
      res(n<W*H*0.08 ? {dark:1, detail:0, n} : {dark:dark/n, detail:detail/n, n}); };
    img.onerror=()=>res(null); img.src=src; });
}
const STOCK = /istock|shutterstock|getty|adobestock|stock[-_ ]?(photo|image)|dreamstime|123rf|depositphotos|alamy|pexels|unsplash|pixabay|freepik|vecteezy|canva|wallpaper|pngtree|clipart/i;
async function checkPhoto(ph, pin){
  // 1. fire detector (falls back to a colour check, clearly labelled, if the model cannot load)
  let vis = null;
  if(window.FireDetector){ try{ vis = await FireDetector.detect(ph.src, ph.demo ? (+FS.settings.confCctv||FireDetector.CONF_CCTV) : (+FS.settings.confPhoto||FireDetector.CONF)); }catch(e){ vis=null; } }
  if(!vis) vis = await colourCheck(ph.src);
  ph.vis = vis;
  if(!vis) ph.fire = 'error';
  else if(vis.model){ const f=vis.boxes.some(b=>b.cls===1), s=vis.boxes.some(b=>b.cls===0); ph.fire = f?'fire':s?'smoke':'none'; ph.shown = await annotate(ph.src, vis); }
  else ph.fire = vis.fire>3 ? 'maybe' : 'none';
  ph.scene = (ph.fire==='fire'||ph.fire==='smoke') ? await scene(ph.src, (ph.vis&&ph.vis.boxes)||[]) : null;
  ph.hash = await dhash(ph.src);
  trustOf(ph, pin);
}
function trustOf(ph, pin){
  // Trust starts low and is earned: in-app camera, camera data, a recent time and a location
  //    near the pin each add to it; red flags then cut it. Photo points in the level = detector points x trust.
  const T=[]; const now=Date.now(); let t=0.35, cut=1;
  if(ph.demo){ t=1; T.push(['ok',`Simulated CCTV feed ${ph.demo}`]); T.push(['ok','Camera position is the pinned spot']); }
  else {
    const ex=ph.exif, cam=ex&&(ex.make||ex.model);
    if(ph.live){ t+=0.25; T.push(['ok','Taken with the in-app camera just now (+25)']); }
    if(cam){ t+=0.2; T.push(['ok',`Camera data: ${[ex.make,ex.model].filter(Boolean).join(' ')} (+20)`]); }
    else if(!ph.live) T.push(['warn', ph.mime==='image/png' ? 'PNG with no camera data: often a screenshot or web image' : 'No camera data: downloaded, forwarded or screenshot']);
    const dt=ex&&exifDate(ex.dto||ex.dt);
    if(ph.live) t+=0.15;
    else if(dt){ const mins=(now-dt)/60000;
      if(mins<-10){ cut*=0.3; T.push(['bad','Photo time is in the future: phone clock wrong or edited']); }
      else if(mins<=120){ t+=0.15; T.push(['ok',`Taken ${mins<1?'just now':Math.round(mins)+' min ago'} (+15)`]); }
      else { cut*=0.7; T.push(['warn',`Taken ${mins<2880?Math.round(mins/60)+' hours':Math.round(mins/1440)+' days'} ago, may be an old photo`]); } }
    if(ex&&ex.gps){ const d=metres(ex.gps, pin);
      if(d<=300){ t+=0.25; T.push(['ok',`Photo location is ${fmtM(d)} from the pin (+25)`]); }
      else if(d<=2000){ t+=0.05; T.push(['warn',`Photo location is ${fmtM(d)} from the pin`]); }
      else { cut*=0.2; T.push(['bad',`Photo was taken ${fmtM(d)} away from the pin`]); } }
    if(ph.devGps){ const d=metres(ph.devGps, pin);
      if(d<=300){ t+=0.15; T.push(['ok',`Reporter's phone is ${fmtM(d)} from the pin (+15)`]); }
      else if(d<=2000) T.push(['warn',`Reporter's phone is ${fmtM(d)} from the pin`]);
      else { cut*=0.5; T.push(['bad',`Reporter's phone is ${fmtM(d)} away from the pin`]); } }
    if(ex&&ex.software&&/photoshop|gimp|snapseed|canva|picsart|lightroom|facetune|editor/i.test(ex.software)){ cut*=0.7; T.push(['warn',`Edited in ${ex.software}`]); }
    if(ph.name&&STOCK.test(ph.name)){ cut*=0.2; T.push(['bad',`File name looks like a stock or web image (${ph.name.slice(0,40)})`]); }
  }
  const sc=ph.scene;
  if(sc && !ph.demo && sc.dark>0.5 && sc.detail<0.06){ cut*=0.5; T.push(['warn','No surroundings visible: only flames on a plain dark background, like a stock image']); }
  if(!ph.demo && !ph.devGps && !(ph.exif&&ph.exif.gps)) T.push(['warn','Your location is off, so this photo cannot be checked against where you are']);
  if(ph.hash){ const hit=SEEN.find(s=>ham(s.h,ph.hash)<=5); if(hit){ cut*=0.2; T.push(['bad',`Same photo as an earlier report${hit.id?' ('+hit.id+')':''}`]); } }
  ph.trust = T; ph.weight = Math.max(0.05, Math.min(1,t)*cut);
}

/* =========================================================
   Demo camera frames (generated drawings, labelled as such)
   ========================================================= */
const rng = seed => () => { seed=(seed*1664525+1013904223)>>>0; return seed/4294967296; };
function frame(level, seed, cam, stamp, growth, night, noFire){
  const R=rng(seed), W=640, H=360, g=Math.max(.35,growth)*level;
  let s=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${night?'#0A1220':'#7E8EA3'}"/><stop offset="1" stop-color="${night?'#1C2638':'#C9D1DB'}"/></linearGradient>
  <linearGradient id="fl" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#FFF3B0"/><stop offset=".35" stop-color="#FFB627"/><stop offset=".75" stop-color="#F2542D"/><stop offset="1" stop-color="#B3201F" stop-opacity=".2"/></linearGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="#FF9A3C" stop-opacity="${night?.75:.45}"/><stop offset="1" stop-color="#FF9A3C" stop-opacity="0"/></radialGradient>
  <filter id="blur"><feGaussianBlur stdDeviation="14"/></filter><filter id="soft"><feGaussianBlur stdDeviation="1.2"/></filter></defs>
  <rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  let x=-10;
  while(x<W){ const w=60+R()*90, h=120+R()*150, isT=x<300&&x+w>300, bw=isT?150:w, bh=isT?200:h, bx=isT?245:x;
    s+=`<rect x="${bx}" y="${H-40-bh}" width="${bw}" height="${bh}" fill="${night?'#151C28':'#4A5363'}"/>`;
    for(let wy=H-40-bh+14; wy<H-56; wy+=22) for(let wx=bx+10; wx<bx+bw-14; wx+=18) if(R()<(night?.32:.12)) s+=`<rect x="${wx}" y="${wy}" width="8" height="11" fill="${night?'#E9C46A':'#8FA3B8'}" opacity="${night?.65:.5}"/>`;
    x=isT?400:x+w+4; }
  s+=`<rect y="${H-40}" width="${W}" height="40" fill="${night?'#0E131B':'#3B4250'}"/>`;
  if(!noFire){ const cx=320, base=H-40-120+30*R();
    s+=`<circle cx="${cx}" cy="${base}" r="${90+g*45}" fill="url(#glow)"/>`;
    for(let i=0;i<5+level*4;i++){ const sx=cx-60-g*10+R()*(120+g*20), sy=base-60-R()*(60+g*40), sr=30+R()*25+g*12; s+=`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="${night?'#3A3F49':'#5B6170'}" opacity="${.35+R()*.3}" filter="url(#blur)"/>`; }
    for(let i=0;i<4+level*4;i++){ const fx=cx-50-g*8+R()*(100+g*16), fh=30+R()*40+g*22, fw=8+R()*10+g*3; s+=`<path d="M${fx} ${base+20} Q${fx-fw} ${base+20-fh*.5} ${fx+R()*6-3} ${base+20-fh} Q${fx+fw} ${base+20-fh*.5} ${fx} ${base+20}Z" fill="url(#fl)" filter="url(#soft)" opacity="${.75+R()*.25}"/>`; } }
  s+=`<rect width="${W}" height="${H}" fill="none" stroke="#000" stroke-opacity=".3" stroke-width="18"/><circle cx="22" cy="22" r="5" fill="#E23B3B"/><text x="34" y="27" font-family="IBM Plex Mono,monospace" font-size="13" fill="#fff" font-weight="600">REC  ${cam}</text>
  <text x="${W-14}" y="${H-12}" text-anchor="end" font-family="IBM Plex Mono,monospace" font-size="13" fill="#fff">${stamp}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(s);
}

/* =========================================================
   Place types, people estimate, severity
   ========================================================= */
const TYPES = [
  ['apartment','Apartment block',6],['independent house','Independent house',2],['slum/informal housing','Informal housing',1],
  ['shop','Shop',2],['shopping complex/mall','Shopping complex or mall',4],['restaurant/hotel/bakery','Restaurant or hotel',2],
  ['hospital/clinic','Hospital or clinic',4],['school/college/coaching','School, college or coaching centre',3],['hostel','Hostel',4],
  ['office/IT building','Office or IT building',6],['cinema/function hall','Cinema or function hall',2],['godown/warehouse','Godown or warehouse',1],
  ['scrap/plastic godown','Scrap or plastic godown',1],['small manufacturing unit','Small manufacturing unit',1],['chemical/pharma factory','Chemical or pharma factory',2],
  ['other factory','Other factory',2],['fuel station','Fuel station',1],['transformer/substation','Transformer or substation',1],['vehicle','Vehicle',1],['open land','Open land or garbage',1]];
const TNAME = Object.fromEntries(TYPES.map(t=>[t[0],t[1]]));
const HAZ = {'chemical/pharma factory':14,'fuel station':14,'scrap/plastic godown':11,'godown/warehouse':9,'small manufacturing unit':8,'other factory':8,'hospital/clinic':8,
  'shopping complex/mall':7,'cinema/function hall':7,'slum/informal housing':7,'school/college/coaching':6,'hostel':6,'restaurant/hotel/bakery':5,'transformer/substation':5,
  'apartment':4,'shop':4,'office/IT building':3,'independent house':2,'vehicle':1,'open land':0};
const RESID = new Set(['apartment','independent house','slum/informal housing','hostel']);
const tflags = t => { const h=t.getHours(), d=t.getDay(), m=h*60+t.getMinutes();
  return {h, night:h>=22||h<6, school: d>=1&&d<=6 && m>=8*60 && m<=16*60+30, dismissal: d>=1&&d<=6 && m>=15*60 && m<=16*60+45,
          rush: d>=1&&d<=6 && ((h>=8&&h<11)||(h>=17&&h<21)), evening: h>=18&&h<23}; };
function peopleEstimate(type, floors, t){
  const f=Math.max(1,floors||1), {night, school, evening}=tflags(t);
  const day = !night;
  const E = {'apartment':f*4*3.5*(night?.9:.45), 'independent house':5*(night?.9:.5), 'slum/informal housing':30*(night?.9:.6), 'shop':day?4+f*3:1,
    'shopping complex/mall':day?(evening?160:110)*Math.sqrt(f):4, 'restaurant/hotel/bakery':evening?45:day?25:4, 'hospital/clinic':40*f, 'school/college/coaching':school?300:4,
    'hostel':night?60:25, 'office/IT building':day&&!evening?50*f:3, 'cinema/function hall':evening?300:day?120:5, 'godown/warehouse':day?6:1, 'scrap/plastic godown':day?5:1,
    'small manufacturing unit':day?20:3, 'chemical/pharma factory':day?40:10, 'other factory':day?35:8, 'fuel station':6, 'transformer/substation':0, 'vehicle':2, 'open land':0};
  return Math.round(E[type] ?? 10);
}
function assess(inc){
  const conf = p => p.fire==='fire'||p.fire==='smoke'||p.fire==='maybe';
  const raw = p => p.vis ? Math.min(30, p.vis.fire*1.6 + p.vis.smoke*0.4) * (p.fire==='smoke'?0.6:1) : 0;
  const scored = inc.photos.filter(conf).map(p=>({p, v:raw(p)*(p.weight||1)})).sort((a,b)=>b.v-a.v);
  const best = scored[0] && scored[0].p;
  const nFire = inc.photos.filter(p=>p.fire==='fire').length, nTrusted = inc.photos.filter(p=>p.fire==='fire' && (p.weight||1)>=0.7).length;
  let visual = scored.length ? Math.min(30, scored[0].v + (nTrusted>1?5:0)) : 0;
  const lowTrust = best && (best.weight||1) < 0.7;
  const tf=tflags(inc.t), p=inc.people;
  const life = Math.min(40, Math.log1p(p)/Math.log1p(200)*24 + Math.min(11,(inc.floors||1)*1.6) + (inc.trapped?12:0) + (tf.night&&RESID.has(inc.type)?4:0));
  const spread = Math.min(25, (HAZ[inc.type]??4) + (inc.hazmat?6:0) + (inc.near.fuel.some(f=>f.d<150)?5:0) + (inc.festival?3:0) + (inc.access>60?4:0));
  const score = Math.round(visual+life+spread);
  const S=FS.settings, L2=+S.l2||38, L3=+S.l3||62;
  let level = score>=L3?3:score>=L2?2:1; const floor=[];
  const l3ok = p>=50 || inc.trapped || inc.hazmat || (HAZ[inc.type]??0)>=8 || (inc.floors||1)>=5;
  if(level===3 && !l3ok){ level=2; floor.push('Kept at level 2: no sign of many people, trapped people or a hazardous place. Raise it if you know more'); }
  if(inc.trapped && level<2){ level=2; floor.push('People trapped: at least level 2'); }
  if(['chemical/pharma factory','fuel station'].includes(inc.type) && level<2){ level=2; floor.push(`${TNAME[inc.type]}: at least level 2`); }
  if(inc.hazmat && level<2){ level=2; floor.push('Gas cylinders or chemicals stored: at least level 2'); }
  const why=[];
  if(best && best.vis.model) why.push(nFire?`Fire detector: flames in ${nFire} of ${inc.photos.length} photo${inc.photos.length>1?'s':''}, up to ${best.vis.fire.toFixed(0)}% of the frame`:`Fire detector: smoke only, no flames seen`);
  else if(best) why.push('Photo colour check only: the fire detector could not load');
  if(lowTrust) why.push('Photo counts less: it failed some trust checks');
  why.push(`About ${p} people inside at ${hhmm(inc.t)}${inc.floors>1?`, ${inc.floors} floors`:''}`);
  if(inc.trapped) why.push('People reported trapped');
  if((HAZ[inc.type]??0)>=8) why.push(`${TNAME[inc.type]}: fire spreads fast or burns hot here`);
  if(inc.hazmat) why.push('Gas cylinders or chemicals on site');
  const nf=inc.near.fuel.find(f=>f.d<150); if(nf) why.push(`Fuel station ${fmtM(nf.d)} away`);
  if(inc.access>60) why.push(`No main road within ${fmtM(inc.access)}: tenders may struggle to get close`);
  if(tf.night&&RESID.has(inc.type)) why.push('Night: people may be asleep');
  return {score, level, why: why.slice(0,6), floor, parts:{visual:Math.round(visual), life:Math.round(life), spread:Math.round(spread)}};
}

/* =========================================================
   Responders and what is nearby
   ========================================================= */
async function locate(inc){
  await roads();
  const f=nearestNode(inc.ll); inc.access=f.m;
  const sp=dijkstra(f.i), walk=m=>m/(12*1000/60);
  const eta = ll => { const n=nearestNode(ll); return sp.dist[n.i] + walk(n.m) + walk(f.m); };
  const P=data.pois;
  inc.stations = P.fire.map(s=>{ const n=nearestNode(s.ll); return {...s, node:n.i, eta: sp.dist[n.i]+walk(n.m)+walk(f.m)+1, d:metres(s.ll,inc.ll)}; }).sort((a,b)=>a.eta-b.eta);
  const near = (arr, r) => arr.map(x=>({...x, d:metres(x.ll,inc.ll)})).filter(x=>x.d<=r).sort((a,b)=>a.d-b.d);
  inc.hosp = near(P.hospital, 6000).slice(0,8).map(h=>({...h, eta:eta(h.ll)})).sort((a,b)=>a.eta-b.eta).slice(0,4);
  inc.police = near(P.police, 8000).slice(0,4).map(h=>({...h, eta:eta(h.ll)})).sort((a,b)=>a.eta-b.eta);
  inc.near = {school:near(P.school,500), hosp:near(P.hospital,300), fuel:near(P.fuel,250), power:near(P.power,150)};
  // route from the first station
  const s0=inc.stations[0], path=pathFrom(sp, s0.node);
  inc.route = {coords:[s0.ll, ...path.coords, inc.ll], junc: path.nodes.filter(n=>RD.junc.has(n)).map(n=>[RD.lon[n],RD.lat[n]]), eta:s0.eta, from:s0.n};
  const along = P.school.filter(s=>metres(s.ll,inc.ll)<4000).map(s=>({...s, r:distToLine(s.ll, inc.route.coords)})).filter(s=>s.r<=150 && metres(s.ll,inc.ll)>500);
  inc.near.routeSchool = along;
}

/* =========================================================
   Actions: by level, time and date
   ========================================================= */
function plan(inc){
  const L=inc.level, tf=tflags(inc.t), A=[], st=inc.stations, n=Math.min(st.length, L);
  const ladder = inc.floors>=4;
  A.push({k:'dispatch', ic:'truck', req:true, title:`Dispatch ${n} fire station${n>1?'s':''}`,
    sub: st.slice(0,n).map(s=>`${s.n} ${Math.round(s.eta)} min`).join(' · '),
    why: [`Level ${L} needs ${n} station${n>1?'s':''}`, ladder?`${inc.floors} floors: bring a hydraulic platform`:''].filter(Boolean).join('. '),
    to:st.slice(0,n).map(s=>['Fire officer', s.n])});
  const amb = L>=3?2:(L>=2||inc.trapped)?1:0;
  A.push({k:'ambulance', ic:'amb', req:amb>0, title: amb?`Send ${amb} ambulance${amb>1?'s':''} (108)`:'Ambulance on call (108)',
    sub: amb?'Stand by at the scene':'Not needed yet at level 1', why: inc.trapped?'People trapped':L>=2?`Level ${L}: injuries likely`:'Call if anyone is hurt', to:[['108 control room','Emergency ambulance']]});
  const hs=inc.hosp.slice(0, L>=3?2:1);
  A.push({k:'hospital', ic:'cross', req: L>=3 || (inc.trapped&&L>=2), title:'Alert hospitals', sub: hs.map(h=>`${h.n} ${Math.round(h.eta)} min`).join(' · ') || 'No hospital found within 6 km',
    why: L>=3?'Level 3: prepare for casualties':inc.trapped?'People trapped':'Optional below level 3', to:hs.map(h=>['Casualty desk', h.n])});
  const jc=inc.route.junc.length;
  A.push({k:'corridor', ic:'route', req: L>=2 || tf.rush, title:'Green corridor for the tenders', sub:`${jc} junction${jc===1?'':'s'} on the ${Math.round(inc.route.eta)}-min route from ${inc.route.from}`,
    why: tf.rush?`Rush hour at ${hhmm(inc.t)}`:L>=2?`Level ${L}: every minute counts`:'Optional at level 1', to:[['Traffic control room','Hyderabad Traffic Police']]});
  const pol=inc.police[0];
  A.push({k:'police', ic:'shield', req:L>=2 || inc.festival, title:'Cordon and divert traffic', sub: pol?`${pol.n}, ${Math.round(pol.eta)} min`:'Nearest police station',
    why: inc.festival?'Festival or event: expect crowds':L>=2?'Keep people and vehicles back':'Optional at level 1', to:[['Station house officer', pol?pol.n:'Police station']]});
  const sc=[...inc.near.school, ...inc.near.routeSchool];
  if(sc.length){
    const open=tf.school;
    A.push({k:'schools', ic:'school', req: open && L>=2, skip: !open,
      title: open ? (tf.dismissal?`Hold dismissal at ${sc.length} school${sc.length>1?'s':''}`:`Warn ${sc.length} school${sc.length>1?'s':''} nearby`) : `${sc.length} school${sc.length>1?'s':''} nearby`,
      sub: open ? (L>=3?'Keep children inside, close windows, avoid the route':tf.dismissal?'Keep children off the fire road and the tender route':'Keep children inside, avoid the fire road') : `${inc.t.getDay()===0?'Closed on Sunday':'Closed at '+hhmm(inc.t)}, no alert needed`,
      why: open ? `School hours on ${DAY[inc.t.getDay()]}${tf.dismissal?', children leaving soon':''}` : 'Outside school hours',
      to:sc.slice(0,6).map(s=>['Head teacher', s.n])});
  }
  const r = (inc.hazmat || inc.type==='chemical/pharma factory') ? 300 : L>=3 ? 150 : 50;
  A.push({k:'evac', ic:'alert', req: L>=2 || inc.hazmat, title:`Evacuate within ${r} m`, sub: tf.night&&RESID.has(inc.type)?'Door to door: people may be asleep':'Alert to phones in the area',
    why: inc.hazmat?'Gas or chemicals on site':L>=2?`Level ${L}`:'Optional at level 1', r, to:[['Cell broadcast', `Everyone within ${r} m`]]});
  A.push({k:'power', ic:'bolt', req: L>=2 || inc.cause==='short circuit', title:'Cut power to the building', sub:'TGSPDCL section office',
    why: inc.cause==='short circuit'?'Started by a short circuit':'Firefighters need the supply off', to:[['Duty engineer','TGSPDCL']]});
  if(inc.hazmat || inc.cause==='gas cylinder' || ['restaurant/hotel/bakery','apartment','slum/informal housing'].includes(inc.type))
    A.push({k:'gas', ic:'gas', req: inc.hazmat||inc.cause==='gas cylinder'||L>=2, title:'Shut gas and move cylinders', sub:'Gas agency and the fire crew',
      why: inc.cause==='gas cylinder'?'Gas cylinder fire':inc.hazmat?'Cylinders on site':'Kitchens and LPG likely', to:[['Gas agency','Area distributor']]});
  if(inc.type==='chemical/pharma factory' || (inc.hazmat && ['small manufacturing unit','other factory','godown/warehouse','scrap/plastic godown'].includes(inc.type)))
    A.push({k:'hazmat', ic:'flask', req:true, title:'Hazmat team and pollution board', sub:'Toxic smoke check, 1 km air advisory', why:'Chemicals burning', to:[['Hazmat unit','Telangana Fire Services'],['Duty officer','TG Pollution Control Board']]});
  const fu=inc.near.fuel[0];
  if(fu) A.push({k:'fuel', ic:'fuel', req: L>=2 || fu.d<100, title:'Stop fuelling nearby', sub:`${fu.n}, ${fmtM(fu.d)} away`, why:'Fuel vapour can spread a fire', to:[['Station manager', fu.n]]});
  if(L>=3) A.push({k:'smoke', ic:'wind', req:true, title:'Smoke advisory within 1 km', sub:'Close windows, avoid the area', why:'Level 3: heavy smoke', to:[['Cell broadcast','Everyone within 1 km']]});
  A.push({k:'resolve', ic:'check', req:false, title:'Mark as resolved', sub:'Close and send all clear', why:'', to:[]});
  return A;
}

/* =========================================================
   Incidents: state, map overlays, live list
   ========================================================= */
const INC=[]; let seq=4100, current=null; const markers={};
FS.incidents = INC;
function addMarker(inc){
  const el=document.createElement('button'); el.className=`ipin L${inc.level}`; el.setAttribute('aria-label',`Level ${inc.level} fire, ${inc.place}`);
  el.innerHTML=`<span class="pulse"></span><span class="b">L${inc.level} fire</span>`;
  el.onclick=e=>{ e.stopPropagation(); openIncident(inc); };
  markers[inc.id]=new maplibregl.Marker({element:el,anchor:'bottom',offset:[0,-14]}).setLngLat(inc.ll).addTo(map);
}
function refreshMarker(inc){ const el=markers[inc.id]&&markers[inc.id].getElement(); if(!el) return; el.className=`ipin ${inc.status==='resolved'?'R':'L'+inc.level}`; el.querySelector('.b').textContent=inc.status==='resolved'?'Resolved':`L${inc.level} fire`; }
function renderLive(){
  const act=INC.filter(i=>i.status==='active'), c=$('#liveCount'); c.textContent=act.length; c.hidden=!act.length;
  const by=[3,2,1].map(l=>act.filter(i=>i.level===l).length);
  $('#liveSum').textContent = act.length ? [3,2,1].map((l,i)=>by[i]?`L${l} ×${by[i]}`:'').filter(Boolean).join('  ') : '';
  $('#liveList').innerHTML = INC.length ? INC.map(i=>`<button class="li" data-id="${i.id}"><span class="lvl ${i.status==='resolved'?'R':'L'+i.level}">${i.status==='resolved'?'Done':'L'+i.level}</span><span><b>${esc(i.place)}</b><small>${esc(i.wardName)} · ${hhmm(i.t)} · ${doneCount(i)}/${reqCount(i)} steps</small></span></button>`).join('')
    : `<div class="empty-state"><p>No live fires. Simulate one to see the response.</p><button class="btn small" data-sim>Simulate a fire</button></div>`;
  $$('#liveList .li').forEach(b=>b.onclick=()=>openIncident(INC.find(i=>i.id===b.dataset.id)));
  const s=$('#liveList [data-sim]'); if(s) s.onclick=()=>startSim();
}
const reqCount = i => i.actions.filter(a=>a.req&&a.k!=='resolve').length;
const doneCount = i => i.actions.filter(a=>a.req&&a.k!=='resolve'&&i.done[a.k]).length;

// overlays for the open incident: route, evacuation ring, schools and hospitals near it
function ensureOverlay(){
  if(map.getSource('inc')) return;
  map.addSource('inc',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({id:'inc-ring',type:'fill',source:'inc',filter:['==',['get','k'],'ring'],paint:{'fill-color':'#E23B3B','fill-opacity':.14}});
  map.addLayer({id:'inc-ringl',type:'line',source:'inc',filter:['==',['get','k'],'ring'],paint:{'line-color':'#FF6B5E','line-width':1.5,'line-dasharray':[2,2]}});
  map.addLayer({id:'inc-route-glow',type:'line',source:'inc',filter:['==',['get','k'],'route'],layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#47C4E8','line-width':9,'line-opacity':.18}});
  map.addLayer({id:'inc-route',type:'line',source:'inc',filter:['==',['get','k'],'route'],layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#47C4E8','line-width':3.2}});
  map.addLayer({id:'inc-junc',type:'circle',source:'inc',filter:['==',['get','k'],'junc'],paint:{'circle-radius':4,'circle-color':['case',['get','on'],'#27B26B','#0B1320'],'circle-stroke-color':'#27B26B','circle-stroke-width':1.5}});
  map.addLayer({id:'inc-poi',type:'circle',source:'inc',filter:['==',['get','k'],'poi'],paint:{'circle-radius':7,'circle-color':['match',['get','t'],'school','#F0B93B','hosp','#27B26B','fuel','#FF6B5E','fire','#47C4E8','#9B7BEA'],'circle-stroke-color':'#0B1320','circle-stroke-width':1.5}});
  const tip=new maplibregl.Popup({closeButton:false,offset:10,className:'tip'});
  map.on('mouseenter','inc-poi',e=>{ tip.setLngLat(e.lngLat).setHTML(esc(e.features[0].properties.n)).addTo(map); });
  map.on('mouseleave','inc-poi',()=>tip.remove());
}
function ring(ll,r){ const c=[], k=Math.cos(ll[1]*Math.PI/180)*111320; for(let i=0;i<=48;i++){ const t=i/48*2*Math.PI; c.push([ll[0]+r*Math.cos(t)/k, ll[1]+r*Math.sin(t)/111320]); } return c; }
let tagM=[];
function placeTags(inc){
  tagM.forEach(m=>m.remove()); tagM=[];
  if(!inc || !FS.state.show.detect) return;
  const L=[], n=Math.min(inc.stations.length, inc.level);
  inc.stations.slice(0,n).forEach(s=>L.push(['fire',s.n,`Fire station · ${Math.round(s.eta)} min`,s.ll]));
  inc.hosp.slice(0,2).forEach(s=>L.push(['hosp',s.n,`Hospital · ${Math.round(s.eta)} min`,s.ll]));
  inc.police.slice(0,1).forEach(s=>L.push(['ps',s.n,`Police · ${Math.round(s.eta)} min`,s.ll]));
  [...inc.near.school, ...inc.near.routeSchool].slice(0,6).forEach(s=>L.push(['school',s.n,'School',s.ll]));
  inc.near.fuel.slice(0,2).forEach(s=>L.push(['fuel',s.n,`Fuel station · ${fmtM(s.d)}`,s.ll]));
  for(const [k,nm,sub,ll] of L){ const el=document.createElement('div'); el.className=`rmk tagpin ${k}`; el.innerHTML=`${esc(nm)}<small>${esc(sub)}</small>`;
    tagM.push(new maplibregl.Marker({element:el,anchor:'left',offset:[10,0]}).setLngLat(ll).addTo(map)); }
}
FS.placeTags = () => placeTags(current);
function drawIncident(inc){
  ensureOverlay(); placeTags(inc);
  if(!inc){ map.getSource('inc').setData({type:'FeatureCollection',features:[]}); return; }
  const F=[], ev=inc.actions.find(a=>a.k==='evac');
  F.push({type:'Feature',geometry:{type:'LineString',coordinates:inc.route.coords},properties:{k:'route'}});
  if(ev && (inc.done.evac || ev.req)) F.push({type:'Feature',geometry:{type:'Polygon',coordinates:[ring(inc.ll,ev.r)]},properties:{k:'ring'}});
  inc.route.junc.forEach(j=>F.push({type:'Feature',geometry:{type:'Point',coordinates:j},properties:{k:'junc',on:!!inc.done.corridor}}));
  [...inc.near.school, ...inc.near.routeSchool].forEach(s=>F.push({type:'Feature',geometry:{type:'Point',coordinates:s.ll},properties:{k:'poi',t:'school',n:s.n}}));
  inc.hosp.slice(0,2).forEach(s=>F.push({type:'Feature',geometry:{type:'Point',coordinates:s.ll},properties:{k:'poi',t:'hosp',n:s.n}}));
  inc.near.fuel.forEach(s=>F.push({type:'Feature',geometry:{type:'Point',coordinates:s.ll},properties:{k:'poi',t:'fuel',n:s.n}}));
  inc.police.slice(0,1).forEach(s=>F.push({type:'Feature',geometry:{type:'Point',coordinates:s.ll},properties:{k:'poi',t:'ps',n:s.n}}));
  inc.stations.slice(0,Math.min(inc.stations.length,inc.level)).forEach(s=>F.push({type:'Feature',geometry:{type:'Point',coordinates:s.ll},properties:{k:'poi',t:'fire',n:s.n}}));
  map.getSource('inc').setData({type:'FeatureCollection',features:F});
}

/* =========================================================
   Drawer (shared by the simulator and incidents)
   ========================================================= */
function openDrawer(html){ const d=$('#drawer'); d.classList.remove('peek'); d.innerHTML=html; d.classList.add('open'); d.setAttribute('aria-hidden','false'); document.body.classList.add('drawer-open'); d.scrollTop=0; }
function closeDrawer(){ const d=$('#drawer'); d.classList.remove('open'); d.setAttribute('aria-hidden','true'); document.body.classList.remove('drawer-open'); current=null; drawIncident(null); endPick(); if(simPin){ simPin.remove(); simPin=null; } }
FS.closeDrawer = closeDrawer;
FS.resetBackend = () => { NB=null; };

/* =========================================================
   Simulator wizard
   ========================================================= */
let sim=null, simPin=null;
const STEPS=['Place','Photos','Details','Check'];
function startSim(ll){
  FS.closeSheet();
  if(window.FireDetector) FireDetector.load(); // load the detector only when someone simulates, not on every page view
  if(!FS.state.show.detect) FS.setShow('detect', true);
  sim={step:0, ll:null, ward:null, photos:[], type:'', floors:'', people:'', t:new Date(), source:'Caller photo', trapped:false, hazmat:false, festival:false, cause:'unknown', busy:0};
  if(ll) setPin(ll);
  renderSim();
  if(!ll) beginPick();
  getLocation(true);
}
FS.startSim = startSim;
function beginPick(){ FS.picking = ll => { setPin([ll.lng, ll.lat]); renderSim(); }; $('#pickBar').classList.add('show'); map.getCanvas().style.cursor='crosshair'; document.body.classList.add('picking'); }
function endPick(){ FS.picking=null; $('#pickBar').classList.remove('show'); map.getCanvas().style.cursor=''; document.body.classList.remove('picking'); }
function rescore(){ if(!sim||!sim.ll) return; sim.photos.forEach(p=>{ if(p.trust){ if(!p.devGps&&sim.devGps&&!p.demo) p.devGps=sim.devGps; trustOf(p, sim.ll); } }); }
function setPin(ll){
  sim.ll=ll; sim.ward=FS.wardAt(ll); rescore();
  if(!simPin){ const el=document.createElement('div'); el.className='simpin'; el.innerHTML=svg('pin'); simPin=new maplibregl.Marker({element:el,anchor:'bottom',draggable:true}).setLngLat(ll).addTo(map);
    simPin.on('dragend',()=>{ const p=simPin.getLngLat(); sim.ll=[p.lng,p.lat]; sim.ward=FS.wardAt(sim.ll); rescore(); guessType(); renderSim(); }); }
  else simPin.setLngLat(ll);
  guessType();
  if(map.getZoom()<14.5) map.easeTo({center:ll, zoom:15, duration:reduce?0:900, padding:FS.fitPad()});
}
function guessType(){
  // nearest known place within 40 m suggests what is burning
  const c=[]; const P=data.pois;
  for(const [k,t] of [['hospital','hospital/clinic'],['school','school/college/coaching'],['fuel','fuel station'],['power','transformer/substation']]) for(const p of P[k]) c.push({ll:p.ll,t,n:p.n});
  for(const f of data.pl.features) c.push({ll:f.geometry.coordinates, t:f.properties.t==='shed-like building'?'godown/warehouse':f.properties.t, n:f.properties.n});
  let best=null, bd=40; for(const p of c){ const d=metres(p.ll,sim.ll); if(d<bd){ bd=d; best=p; } }
  sim.near = best; if(best && !sim.typeSet) sim.type = TNAME[best.t] ? best.t : sim.type;
}
function stepper(){ return `<ol class="stepper">${STEPS.map((s,i)=>`<li class="${i<sim.step?'done':i===sim.step?'on':''}"><i>${i<sim.step?'':i+1}</i>${s}</li>`).join('')}</ol>`; }
function simShell(body, foot){
  return `<header class="dhead"><div><h2>Simulate a fire</h2><p>Training mode. Everything here is marked simulated.</p></div><button class="x" data-close aria-label="Close">×</button></header>
  ${stepper()}<div class="dbody">${body}</div><footer class="dfoot">${foot}</footer>`;
}
function renderSim(){
  if(!sim) return;
  let body='', foot='';
  const back = sim.step?`<button class="btn ghost" data-back>Back</button>`:`<button class="btn ghost" data-close>Cancel</button>`;
  if(sim.step===0){
    body = sim.ll ? `<div class="placecard">${svg('pin')}<div><b>${esc(sim.ward?sim.ward.name:'Outside GHMC wards')}</b><small>${sim.ll[1].toFixed(5)}, ${sim.ll[0].toFixed(5)}${sim.near?` · near ${esc(sim.near.n||TNAME[sim.near.t]||'')}`:''}</small></div></div>
        ${sim.ward?`<p class="note">Ward risk rank #${sim.ward.rank} of ${data.wm.wards.length}. Fire tender reach about ${Math.round(sim.ward.resp)} min.</p>`:'<p class="note">Outside the wards we model. Responders still work; ward risk is not shown.</p>'}
        <p class="hint">${sim.pinFromGps?'Placed at your location. ':''}Drag the pin or click the map to move it.</p>`
      : `<div class="bigprompt">${svg('pin')}<p><b>Click the map where the fire is.</b><br>Anywhere in Hyderabad. You can drag the pin after.</p></div>`;
    body += locLine();
    foot = `${back}<button class="btn primary" data-next ${sim.ll?'':'disabled'}>Next: add photos</button>`;
  }
  if(sim.step===1){
    body = `<label class="drop" id="drop"><input type="file" accept="image/*" multiple hidden id="files">${svg('img')}<b>Add photos of the fire</b><small>Drop files here or click. Up to 5. They stay on this device.</small></label>
      <div class="demo-row"><label class="btn small cam"><input type="file" accept="image/*" capture="environment" hidden id="cam">${svg('img')}Take photo now</label><button class="btn small ghost" data-demo="fire">Use 3 demo CCTV frames</button><button class="btn small ghost" data-demo="nofire">Demo frame with no fire</button></div>
      ${locLine()}
      <div class="ph-list">${sim.photos.map((p,i)=>photoRow(p,i)).join('')}</div>
      <p class="note">Each photo is checked for fire and smoke by the fire detector (YOLO11n, trained on 21,527 images) and for signs it is old, from elsewhere or re-used. These are signals, not proof: no tool here can tell an AI-made photo from a real one.</p>`;
    const ok = sim.photos.length && !sim.busy;
    foot = `${back}<button class="btn primary" data-next ${ok?'':'disabled'}>${sim.busy?'Checking photos…':'Next: details'}</button>`;
  }
  if(sim.step===2){
    const est=peopleEstimate(sim.type||'shop', +sim.floors||defFloors(), sim.t);
    body = `<div class="field"><label for="ftype">What is burning</label><select class="inp" id="ftype"><option value="">Choose</option>${TYPES.map(([k,n])=>`<option value="${k}" ${k===sim.type?'selected':''}>${n}</option>`).join('')}</select>
        ${sim.near&&sim.near.n?`<small class="muted">Suggested from the map: ${esc(sim.near.n)}</small>`:''}</div>
      <div class="row2"><div class="field"><label for="ffloors">Floors</label><input class="inp" id="ffloors" type="number" min="1" max="60" placeholder="${defFloors()}" value="${esc(sim.floors)}"></div>
        <div class="field"><label for="fpeople">People inside</label><input class="inp" id="fpeople" type="number" min="0" placeholder="About ${est}" value="${esc(sim.people)}"></div></div>
      <div class="row2"><div class="field"><label for="ftime">Date and time</label><input class="inp" id="ftime" type="datetime-local" value="${localIso(sim.t)}"></div>
        <div class="field"><label for="fsrc">Reported by</label><select class="inp" id="fsrc">${['Caller photo','CCTV camera','Patrol report'].map(s=>`<option ${s===sim.source?'selected':''}>${s}</option>`).join('')}</select></div></div>
      <div class="field"><label for="fcause">Cause, if known</label><select class="inp" id="fcause">${['unknown','short circuit','gas cylinder','cooking','cigarette','chemical','fireworks','other'].map(s=>`<option value="${s}" ${s===sim.cause?'selected':''}>${cap(s)}</option>`).join('')}</select></div>
      <div class="checks">
        <label class="tg"><input type="checkbox" id="ftrap" ${sim.trapped?'checked':''}><span>People trapped</span></label>
        <label class="tg"><input type="checkbox" id="fhaz" ${sim.hazmat?'checked':''}><span>Gas cylinders or chemicals stored</span></label>
        <label class="tg"><input type="checkbox" id="ffest" ${sim.festival?'checked':''}><span>Festival or big event nearby</span></label>
      </div>
      <p class="note">Time and date change the response: school hours, rush hour and night are all handled differently.</p>`;
    foot = `${back}<button class="btn primary" data-next ${sim.type?'':'disabled'}>Next: check</button>`;
  }
  if(sim.step===3) return renderCheck();
  openDrawer(simShell(body, foot)); bindSim();
  $('#drawer').classList.toggle('peek', sim.step===0);
}
const defFloors = () => (TYPES.find(t=>t[0]===sim.type)||[0,0,2])[2];
const localIso = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function photoRow(p,i){
  const fire = {fire:['g','Fire found'],smoke:['a','Smoke only'],none:['r','No fire or smoke'],maybe:['a','Colour check only'],error:['r','Could not read']}[p.fire] || ['','Checking…'];
  const bad=(p.trust||[]).filter(t=>t[0]==='bad').length, warn=(p.trust||[]).filter(t=>t[0]==='warn').length;
  return `<div class="ph ${p.fire||'wait'}"><img src="${p.shown||p.src}" alt="Photo ${i+1}">
    <div class="ph-info"><div class="ph-top"><span class="tagx ${fire[0]}">${fire[1]}${p.vis&&p.vis.model&&p.vis.top?` ${(p.vis.top.score*100).toFixed(0)}%`:''}</span>
      ${p.trust?`<span class="tagx ${p.weight>=0.7?'g':p.weight>=0.4?'a':'r'}" title="How much this photo counts towards the level">Trust ${Math.round(p.weight*100)}%</span>${bad?`<span class="tagx r">${bad} red flag${bad>1?'s':''}</span>`:''}`:''}
      <button class="x sm" data-rm="${i}" aria-label="Remove photo">×</button></div>
      ${p.trust?`<ul class="trust">${p.trust.map(([s,t])=>`<li class="${s}">${esc(t)}</li>`).join('')}</ul>`:'<div class="sk t w60"></div><div class="sk t w40"></div>'}</div></div>`;
}
async function addFiles(files, fromCam){
  for(const f of [...files].slice(0, 5-sim.photos.length)){
    const buf=await f.arrayBuffer(), src=await new Promise(r=>{ const fr=new FileReader(); fr.onload=()=>r(fr.result); fr.readAsDataURL(f); });
    const live = !!fromCam && Date.now()-f.lastModified < 3*60000;
    const ph={src, mime:f.type, name:fromCam?'':f.name, exif:readExif(buf), live, devGps: sim.devGps||null}; sim.photos.push(ph); sim.busy++; renderSim();
    checkPhoto(ph, sim.ll).then(()=>{ sim.busy--; if(sim.photos.includes(ph)) dupWithin(ph); renderSim(); });
  }
}
function dupWithin(ph){ const o=sim.photos.find(q=>q!==ph&&q.hash&&ph.hash&&ham(q.hash,ph.hash)<=5); if(o && !ph.trust.some(t=>t[1].startsWith('Same photo'))) ph.trust.push(['warn','Same photo added twice']); }
function addDemo(kind){
  const night=sim.t.getHours()>=19||sim.t.getHours()<6, cam=`CAM-${pad(Math.floor(Math.random()*40)+1)}`;
  const n = kind==='fire'?3:1;
  for(let i=0;i<n && sim.photos.length<5;i++){ const at=new Date(Date.now()-(n-1-i)*45000);
    const ph={src:frame(2, Date.now()%9999+i*7, cam, `${hhmm(at)}:${pad(at.getSeconds())}`, .55+i*.25, night, kind!=='fire'), demo:cam, mime:'image/svg+xml'};
    sim.photos.push(ph); sim.busy++; checkPhoto(ph, sim.ll).then(()=>{ sim.busy--; renderSim(); }); }
  sim.source='CCTV camera'; renderSim();
}
// Phone or laptop location, asked for as soon as the simulator opens (browser permission; needs https).
// Used to drop the pin where you are and to check photos were taken near the fire.
function getLocation(placePin){
  if(!sim) return;
  if(!navigator.geolocation){ sim.gps='na'; return renderSim(); }
  sim.gps='busy'; renderSim();
  navigator.geolocation.getCurrentPosition(p=>{
    if(!sim) return; const ll=[p.coords.longitude,p.coords.latitude];
    sim.devGps=ll; sim.gpsAcc=p.coords.accuracy; sim.gps='on';
    if(placePin && !sim.ll && sim.step===0){ setPin(ll); sim.pinFromGps=true; } else rescore(); // picking stays on: a click still moves the pin
    renderSim();
  }, e=>{ if(!sim) return; sim.gps = e.code===1 ? 'denied' : 'fail'; renderSim(); },
  {enableHighAccuracy:true, timeout:12000, maximumAge:30000});
}
function locLine(){
  const g=sim.gps;
  if(g==='on'){ const d=sim.ll?metres(sim.devGps, sim.ll):null;
    return `<div class="locline on">${svg('pin')}<span>Your location is on, about ±${Math.round(sim.gpsAcc)} m${d!=null&&d>30?` · ${fmtM(d)} from the pin`:''}</span>${d!=null&&d>30&&sim.step===0?`<button class="linkbtn" data-here>Put pin here</button>`:''}</div>`; }
  if(g==='busy') return `<div class="locline">${svg('pin')}<span>Finding your location…</span></div>`;
  const why = g==='denied' ? 'Location is blocked in this browser' : g==='na' ? 'This browser cannot share location' : 'Location is off';
  return `<div class="locline off">${svg('pin')}<span>${why}. Photos can't be checked against where you are.</span>${g!=='na'?`<button class="linkbtn" data-locate>Turn on</button>`:''}</div>`;
}
function bindSim(){
  const d=$('#drawer');
  d.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{ sim=null; closeDrawer(); });
  const bk=d.querySelector('[data-back]'); if(bk) bk.onclick=()=>{ readForm(); sim.step--; if(sim.step===0) beginPick(); renderSim(); };
  const nx=d.querySelector('[data-next]'); if(nx) nx.onclick=()=>{ readForm(); if(sim.step===0) endPick(); sim.step++; renderSim(); };
  const fi=d.querySelector('#files'); if(fi) fi.onchange=e=>addFiles(e.target.files);
  const cm=d.querySelector('#cam'); if(cm){ 
    cm.onchange=e=>addFiles(e.target.files, true); }
  const dr=d.querySelector('#drop'); if(dr){ dr.ondragover=e=>{ e.preventDefault(); dr.classList.add('over'); }; dr.ondragleave=()=>dr.classList.remove('over'); dr.ondrop=e=>{ e.preventDefault(); dr.classList.remove('over'); addFiles(e.dataTransfer.files); }; }
  d.querySelectorAll('[data-demo]').forEach(b=>b.onclick=()=>addDemo(b.dataset.demo));
  d.querySelectorAll('[data-locate]').forEach(b=>b.onclick=()=>getLocation(sim.step===0));
  d.querySelectorAll('[data-here]').forEach(b=>b.onclick=()=>{ setPin(sim.devGps); sim.pinFromGps=true; renderSim(); });
  d.querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{ sim.photos.splice(+b.dataset.rm,1); renderSim(); });
  const ft=d.querySelector('#ftype'); if(ft) ft.onchange=()=>{ readForm(); sim.typeSet=true; renderSim(); };
  ['#ftime','#ffloors'].forEach(s=>{ const el=d.querySelector(s); if(el) el.oninput=()=>{ readForm(); const p=d.querySelector('#fpeople'); if(p) p.placeholder=`About ${peopleEstimate(sim.type||'shop', +sim.floors||defFloors(), sim.t)}`; }; });
}
function readForm(){
  const d=$('#drawer'), v=s=>{ const e=d.querySelector(s); return e?e.value:null; }, c=s=>{ const e=d.querySelector(s); return e?e.checked:null; };
  if(v('#ftype')!==null){ sim.type=v('#ftype'); sim.floors=v('#ffloors'); sim.people=v('#fpeople'); sim.source=v('#fsrc'); sim.cause=v('#fcause');
    const t=v('#ftime'); if(t){ const x=new Date(t); if(!isNaN(x)) sim.t=x; }
    sim.trapped=c('#ftrap'); sim.hazmat=c('#fhaz'); sim.festival=c('#ffest'); }
}
async function renderCheck(){
  openDrawer(simShell(`<div class="sk blk"></div><div class="sk t w80"></div><div class="sk t w60"></div><p class="note">Finding fire stations, routes, schools and hospitals…</p>`, `<button class="btn ghost" data-back>Back</button><button class="btn primary" disabled>Checking…</button>`));
  bindSim();
  const inc = draftIncident();
  try{ await locate(inc); }
  catch(e){ if(!sim||sim.step!==3) return;
    openDrawer(simShell(`<div class="verdict no">${svg('alert')}<div><b>Could not work out the response</b><small>The road data did not load (${esc(e.message||e)}). Check Settings, data sources, then try again.</small></div></div>`, `<button class="btn ghost" data-back>Back</button>`)); bindSim(); return; }
  if(!sim || sim.step!==3) return; // the officer went Back while we were checking
  const fireN=inc.photos.filter(p=>p.fire==='fire').length, smokeN=inc.photos.filter(p=>p.fire==='smoke').length, maybe=inc.photos.some(p=>p.fire==='maybe');
  const model = inc.photos.some(p=>p.vis&&p.vis.model);
  const found = fireN+smokeN>0 || (!model && maybe);
  const flags = inc.photos.flatMap(p=>p.trust||[]), bad=flags.filter(t=>t[0]==='bad'), warn=flags.filter(t=>t[0]==='warn');
  const needTick = bad.length>0 || !model;
  let body, foot;
  if(!found){
    body = `<div class="verdict no">${svg('alert')}<div><b>No fire or smoke found</b><small>The detector checked ${inc.photos.length} photo${inc.photos.length>1?'s':''} and found nothing. No incident is raised.</small></div></div>
      <div class="thumbs">${inc.photos.map(p=>`<img src="${p.shown||p.src}" alt="">`).join('')}</div>
      <p class="note">If you can see a fire the detector missed, add a clearer photo, closer to the flames or smoke.</p>`;
    foot = `<button class="btn ghost" data-back>Back</button><button class="btn" data-photos>Change photos</button>`;
  } else {
    const a=assess(inc); inc.level=a.level; inc.score=a; inc.actions=plan(inc);

    body = `<div class="verdict yes"><div class="sevbig L${a.level}"><b>L${a.level}</b><span>suggested</span></div><div><b>${fireN?`Fire confirmed in ${fireN} of ${inc.photos.length} photo${inc.photos.length>1?'s':''}`:smokeN?`Smoke in ${smokeN} photo${smokeN>1?'s':''}, no flames`:'Colour check only'}</b>
        <small>${TNAME[inc.type]}, ${esc(inc.wardName)}. ${when(inc.t)}</small></div></div>
      <div class="seg full" id="lvlSeg" role="radiogroup" aria-label="Level">${[1,2,3].map(l=>`<button role="radio" data-l="${l}" aria-pressed="${l===a.level}">Level ${l}</button>`).join('')}</div>
      <details class="dsec" open><summary>Why level ${a.level}</summary><ul class="bul">${a.why.map(w=>`<li>${esc(w)}</li>`).join('')}${a.floor.map(w=>`<li class="hl">${esc(w)}</li>`).join('')}</ul>
        <div class="parts"><span>Photos <b>${a.parts.visual}</b>/30</span><span>People <b>${a.parts.life}</b>/40</span><span>Spread <b>${a.parts.spread}</b>/25</span><span>Total <b>${a.score}</b> (L2 from ${FS.settings.l2}, L3 from ${FS.settings.l3})</span></div></details>
      <details class="dsec"><summary>Photo trust ${Math.round(Math.max(...inc.photos.filter(p=>p.fire!=='none').map(p=>p.weight||0))*100)}%${bad.length?` · ${bad.length} red flag${bad.length>1?'s':''}`:warn.length?` · ${warn.length} to check`:''}</summary>
        <p class="note" style="margin:0 0 6px">Starts at 35%. In-app camera +25, camera data +20, recent time +15, photo location near the pin +25, your phone near the pin +15. Red flags cut it. Photo points count in proportion.</p>
        <ul class="trust">${flags.map(([s,t])=>`<li class="${s}">${esc(t)}</li>`).join('')}</ul></details>
      <div class="kv-line"><span>First tender</span><b>${esc(inc.stations[0].n)}, about ${Math.round(inc.stations[0].eta)} min</b></div>
      <div class="kv-line"><span>Steps required</span><b id="reqLine">${reqText(inc)}</b></div>
      ${needTick?`<label class="choice tick"><input type="checkbox" id="tick"><span><b>I confirmed this report another way</b><small>${!model?'The fire detector did not load, so only a colour check ran.':'A trust check failed.'} Call the reporter or check a camera before raising it.</small></span></label>`:''}`;
    foot = `<button class="btn ghost" data-back>Back</button><button class="btn danger" data-raise ${needTick?'disabled':''}>Raise level <span id="raiseL">${a.level}</span> incident</button>`;
    sim.draft = inc;
  }
  openDrawer(simShell(body, foot)); bindSim();
  const d=$('#drawer');
  const ph=d.querySelector('[data-photos]'); if(ph) ph.onclick=()=>{ sim.step=1; renderSim(); };
  d.querySelectorAll('#lvlSeg button').forEach(b=>b.onclick=()=>{ const l=+b.dataset.l, inc2=sim.draft; inc2.level=l; inc2.officerLevel=l!==inc2.score.level; inc2.actions=plan(inc2);
    d.querySelectorAll('#lvlSeg button').forEach(x=>x.setAttribute('aria-pressed',String(x===b))); d.querySelector('#raiseL').textContent=l; d.querySelector('#reqLine').textContent=reqText(inc2); });
  const tk=d.querySelector('#tick'); if(tk) tk.onchange=()=>{ d.querySelector('[data-raise]').disabled=!tk.checked; };
  const rs=d.querySelector('[data-raise]'); if(rs) rs.onclick=()=>raise(sim.draft, tk&&tk.checked);
}
function reqText(inc){ const r=inc.actions.filter(x=>x.req&&x.k!=='resolve'); return `${r.length}: ${r.slice(0,4).map(x=>x.title.toLowerCase()).join(', ')}${r.length>4?'…':''}`; }
function draftIncident(){
  const floors = +sim.floors || defFloors();
  const people = sim.people!=='' && sim.people!=null ? +sim.people : peopleEstimate(sim.type, floors, sim.t);
  return {photos:sim.photos, ll:sim.ll, ward:sim.ward, wardName:sim.ward?sim.ward.name:'Outside GHMC', type:sim.type, floors, people, peopleGiven:sim.people!=='',
    t:new Date(sim.t), source:sim.source, trapped:sim.trapped, hazmat:sim.hazmat, festival:sim.festival, cause:sim.cause,
    place: `${TNAME[sim.type]}${sim.near&&sim.near.n?', '+sim.near.n:''}`, near:{school:[],hosp:[],fuel:[],power:[],routeSchool:[]}, done:{}, log:[]};
}
function raise(inc, ticked){
  inc.id=`SIM-${++seq}`; inc.status='active'; inc.raisedAt=new Date();
  inc.photos.forEach(p=>remember(p.hash, inc.id));
  log(inc, `Simulated report by ${inc.source.toLowerCase()} at ${when(inc.t)}. ${TNAME[inc.type]}, ${inc.wardName}.`);
  log(inc, `Fire check: ${inc.photos.filter(p=>p.fire==='fire').length} of ${inc.photos.length} photos show flames. Suggested level ${inc.score.level} (score ${inc.score.score}).`);
  if(inc.officerLevel) log(inc, `Officer set level ${inc.level} (suggested ${inc.score.level}).`, 'sim');
  if(ticked) log(inc, 'Officer confirmed the report another way before raising it.', 'sim');
  INC.unshift(inc); sim=null; if(simPin){ simPin.remove(); simPin=null; }
  addMarker(inc); renderLive(); openIncident(inc);
  toast(`Level ${inc.level} incident raised: ${inc.place}`, null, true);
}
function log(inc, text, cls=''){ inc.log.push({t:new Date(), text, cls}); }

/* =========================================================
   Incident view
   ========================================================= */
function openIncident(inc){
  current=inc; endPick(); FS.closeSheet();
  if(!FS.state.show.detect) FS.setShow('detect', true);
  renderIncident(inc); drawIncident(inc);
  const b=new maplibregl.LngLatBounds(inc.ll, inc.ll); inc.route.coords.forEach(c=>b.extend(c));
  map.fitBounds(b,{padding:FS.fitPad(), maxZoom:16, duration:reduce?0:1200});
}
const nextAction = inc => inc.actions.find(a=>a.req && !inc.done[a.k] && a.k!=='resolve') || (inc.status==='active'?inc.actions.find(a=>a.k==='resolve'):null);
function renderIncident(inc){
  const nx=nextAction(inc), rq=reqCount(inc), dn=doneCount(inc), st=inc.stations[0], h=inc.hosp[0];
  const tf=tflags(inc.t), tags=[tf.night&&'Night', tf.rush&&'Rush hour', tf.school&&'School hours', inc.festival&&'Event day', inc.trapped&&'People trapped', inc.hazmat&&'Gas or chemicals'].filter(Boolean);
  const html = `
  <header class="dhead inc"><span class="sevtag ${inc.status==='resolved'?'R':'L'+inc.level}">${inc.status==='resolved'?'Resolved':'L'+inc.level}</span>
    <div><h2>${esc(inc.place)}</h2><p>${esc(inc.wardName)} · ${when(inc.t)} · <span class="simtag">Simulated</span></p></div><button class="x" data-close aria-label="Close">×</button></header>
  <div class="dbody">
    <div class="sumfacts">
      <div title="${esc(st.n)}"><b>${Math.round(st.eta)} min</b><span>First tender</span></div>
      <div><b>~${inc.people}</b><span>${inc.peopleGiven?'People inside':'People (est.)'}</span></div>
      <div title="${h?esc(h.n):''}"><b>${h?Math.round(h.eta)+' min':'—'}</b><span>Nearest hospital</span></div>
      <div><b>${dn}/${rq}</b><span>Steps done</span></div>
    </div>
    ${tags.length?`<div class="tagrow">${tags.map(t=>`<span class="tagx a">${t}</span>`).join('')}</div>`:''}
    ${nx?`<button class="act nextact" data-act="${nx.k}"><span class="ic">${svg(nx.ic)}</span><span><b>Next: ${esc(nx.title)}</b><small>${esc(nx.why||nx.sub)}</small></span><em>Do it</em></button>`
       :`<div class="nextline ok">All steps done. The incident is closed.</div>`}
    <section class="dsec2"><h3>Actions</h3><div class="actions">${inc.actions.map(a=>actRow(inc,a)).join('')}</div></section>
    <details class="dsec"><summary>Why level ${inc.level}</summary><ul class="bul">${inc.score.why.map(w=>`<li>${esc(w)}</li>`).join('')}${inc.score.floor.map(w=>`<li class="hl">${esc(w)}</li>`).join('')}</ul></details>
    <details class="dsec"><summary>Photos (${inc.photos.length})</summary><div class="thumbs big">${inc.photos.map(p=>`<figure><img src="${p.shown||p.src}" alt=""><figcaption>${p.fire==='fire'?'Fire found':p.fire==='smoke'?'Smoke only':'No fire'}${p.demo?' · '+p.demo+' (simulated)':''}</figcaption></figure>`).join('')}</div>
      <p class="note">${window.FireDetector?esc(FireDetector.describe()):'Fire detector'}. Runs on this device; photos are not uploaded.</p></details>
    <details class="dsec"><summary>Who responds</summary><div class="resp">
      ${inc.stations.slice(0,4).map((s,i)=>`<div class="ritem fly" data-ll="${s.ll.join(',')}" role="button" tabindex="0"><span class="ic">${svg('truck')}</span><span><b>${esc(s.n)}</b><small>${i===0?'Nearest by road':fmtM(s.d)+' away'}</small></span><span class="r"><b>${Math.round(s.eta)} min</b></span></div>`).join('')}
      ${inc.hosp.slice(0,2).map(s=>`<div class="ritem fly" data-ll="${s.ll.join(',')}" role="button" tabindex="0"><span class="ic">${svg('cross')}</span><span><b>${esc(s.n)}</b><small>Hospital</small></span><span class="r"><b>${Math.round(s.eta)} min</b></span></div>`).join('')}
      ${inc.police.slice(0,1).map(s=>`<div class="ritem fly" data-ll="${s.ll.join(',')}" role="button" tabindex="0"><span class="ic">${svg('shield')}</span><span><b>${esc(s.n)}</b><small>Police</small></span><span class="r"><b>${Math.round(s.eta)} min</b></span></div>`).join('')}
    </div><p class="note">Drive times are estimates on OSM roads at typical city speeds, not live traffic.</p></details>
    <details class="dsec"><summary>Nearby</summary><div class="kvs">
      <div class="kv"><span>Schools within 500 m or on the tender route</span><b>${[...inc.near.school,...inc.near.routeSchool].map(s=>esc(s.n)).join(', ')||'None'}</b></div>
      <div class="kv"><span>Hospitals within 300 m</span><b>${inc.near.hosp.map(s=>esc(s.n)).join(', ')||'None'}</b></div>
      <div class="kv"><span>Fuel stations within 250 m</span><b>${inc.near.fuel.map(s=>`${esc(s.n)} (${fmtM(s.d)})`).join(', ')||'None'}</b></div>
      <div class="kv"><span>Nearest main road</span><b>${fmtM(inc.access)} away</b></div>
      <div class="kv"><span>GPS</span><b class="mono">${inc.ll[1].toFixed(5)}, ${inc.ll[0].toFixed(5)}</b></div>
    </div></details>
    <details class="dsec"><summary>Log</summary><div class="log">${inc.log.map(l=>`<div class="${l.cls}"><time>${hhmm(l.t)}</time><span>${esc(l.text)}</span></div>`).join('')}</div></details>
  </div>`;
  openDrawer(html);
  const d=$('#drawer');
  d.querySelector('[data-close]').onclick=closeDrawer;
  d.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>doAction(inc, inc.actions.find(a=>a.k===b.dataset.act)));
  d.querySelectorAll('.ritem.fly').forEach(b=>{ const go=()=>{ const ll=b.dataset.ll.split(',').map(Number); const bb=new maplibregl.LngLatBounds(inc.ll,inc.ll).extend(ll); map.fitBounds(bb,{padding:FS.fitPad(),maxZoom:16,duration:reduce?0:900}); }; b.onclick=go; b.onkeydown=e=>{ if(e.key==='Enter') go(); }; });
}
function actRow(inc,a){
  const done=inc.done[a.k];
  const st = done ? `<span class="tagx g">Done</span>` : a.skip ? `<span class="tagx">Not now</span>` : a.req ? `<span class="tagx a">Required</span>` : `<span class="tagx">Optional</span>`;
  return `<button class="act ${done?'done':''} ${a.skip?'skip':''}" data-act="${a.k}" ${done||inc.status!=='active'?'disabled':''}><span class="ic">${svg(a.ic)}</span><span><b>${esc(a.title)}</b><small>${esc(a.sub)}</small>${a.why&&!done?`<small class="why2">${esc(a.why)}</small>`:''}</span><span class="st">${st}</span></button>`;
}

/* ---------- alert delivery (real if the SurgeForce alert service is running, else simulated) ---------- */
let NB=null;
const NURL = () => FS.settings.notifyUrl || 'api/notify';
async function backend(){ if(NB) return NB; try{ const r=await fetch(NURL(),{cache:'no-store'}); const j=await r.json(); NB=j&&j.service?{ok:true,...j}:{ok:false}; }catch(e){ NB={ok:false}; } return NB; }
const ROLE = {dispatch:'FIRE', ambulance:'HOSPITAL', hospital:'HOSPITAL', police:'POLICE', corridor:'TRAFFIC', evac:'PUBLIC', smoke:'PUBLIC', schools:'PUBLIC', power:'POWER'};

async function deliver(role, text){
  const b=await backend(); if(!b.ok || !role){ await wait(500); return 'Simulated: logged only'; }
  try{ const r=await fetch(NURL(),{method:'POST',headers:{'content-type':'application/json','x-demo-key':FS.settings.demoKey||''},body:JSON.stringify({role,text,lang:'en'})}); const j=await r.json().catch(()=>({}));
    if(!r.ok) return `Failed: ${j.error||r.status}`; return j.results&&j.results.length?j.results.map(x=>`${x.ok?'sent':'failed'} to ${x.to}`).join(', '):'Logged: no demo phone set for this role'; }
  catch(e){ return 'Failed: alert service not reachable'; }
}
function message(inc,a){
  const gps=`${inc.ll[1].toFixed(5)}, ${inc.ll[0].toFixed(5)}`, base=`SurgeForce SIMULATION. Level ${inc.level} fire: ${inc.place}, ${inc.wardName}. GPS ${gps}.`;
  return ({dispatch:`${base} About ${inc.people} people inside${inc.trapped?', people trapped':''}. Respond now.${inc.floors>=4?` ${inc.floors} floors: bring a hydraulic platform.`:''}`,
    ambulance:`${base} Send ambulance to stand by at the scene.`, hospital:`${base} Possible casualties. Prepare emergency and burns care.`,
    corridor:`${base} Give a green corridor to fire tenders from ${inc.route.from}, ${inc.route.junc.length} junctions.`,
    police:`${base} Cordon the area and divert traffic.${inc.festival?' Expect crowds.':''}`,
    schools:`${base} Please keep children away from the area and the fire tender route${tflags(inc.t).dismissal?'; hold dismissal until the road is clear':''}.`,
    evac:`SurgeForce SIMULATION. Fire near you. Leave the area within ${(inc.actions.find(x=>x.k==='evac')||{}).r||100} m now and follow police instructions.`,
    power:`${base} Isolate the power supply to the building.`, gas:`${base} Shut the gas supply and remove LPG cylinders nearby.`,
    hazmat:`${base} Chemicals burning. Hazmat response and air quality check needed.`, fuel:`${base} Stop fuelling and close the station until cleared.`,
    smoke:`SurgeForce SIMULATION. Heavy smoke near ${inc.wardName}. Close windows and avoid the area.`, resolve:`${base} Fire out. All clear.`})[a.k] || base;
}
async function doAction(inc, a){
  if(!a || inc.done[a.k]) return;
  await backend();
  const m=$('#modal');
  m.innerHTML=`<div class="mbox" role="dialog" aria-modal="true" aria-labelledby="mt"><div><h2 id="mt">${esc(a.title)}</h2><p class="lead">${esc(a.sub)}</p></div>
    ${a.to.length?`<div class="resp">${a.to.slice(0,6).map(([k,v])=>`<div class="ritem" style="padding:8px 10px"><span><small>${esc(k)}</small><b>${esc(v)}</b></span></div>`).join('')}${a.to.length>6?`<p class="note">and ${a.to.length-6} more</p>`:''}</div>`:''}
    <div class="field"><label for="mtext">Message</label><textarea class="inp" id="mtext">${esc(message(inc,a))}</textarea></div>
    ${NB&&NB.ok&&NB.keyRequired&&ROLE[a.k]&&!FS.settings.demoKey?`<div class="field"><label for="dk">Demo key</label><input class="inp" id="dk" type="password" autocomplete="off"></div>`:''}
    <p class="note" style="margin:0">Simulation: only sent if the SurgeForce alert service is running with demo phones set. Otherwise it is logged.</p>
    <div class="mbtns"><button class="btn ghost" id="mno">Cancel</button><button class="btn ${a.k==='resolve'?'go':'danger'}" id="myes">${a.k==='resolve'?'Close incident':'Confirm and send'}</button></div></div>`;
  const close=()=>{ m.classList.remove('show'); };
  m.querySelector('#mno').onclick=close; m.onclick=e=>{ if(e.target===m) close(); };
  m.querySelector('#myes').onclick=async e=>{ const b=e.currentTarget; b.disabled=true; b.textContent='Sending…'; const text=m.querySelector('#mtext').value;
    const k=m.querySelector('#dk'); if(k&&k.value) FS.saveSettings({demoKey:k.value});
    const res=await deliver(ROLE[a.k], text); close();
    inc.done[a.k]=true; log(inc, `${a.title}: ${res}`, res.startsWith('Failed')?'err':'sim');
    if(a.k==='resolve'){ inc.status='resolved'; refreshMarker(inc); }
    renderLive(); if(current===inc){ renderIncident(inc); drawIncident(inc); }
    toast(a.k==='resolve'?'Incident closed':`${a.title}: done`, null, true); };
  m.classList.add('show'); setTimeout(()=>m.querySelector('#myes').focus(),50);
}

/* ---------- wiring ---------- */
function boot(){
  $('#simBtn').onclick=()=>startSim();
  $('#pickCancel').onclick=()=>{ endPick(); if(sim&&!sim.ll){ sim=null; closeDrawer(); } };
  addEventListener('keydown',e=>{ if(e.key!=='Escape') return; if($('#modal').classList.contains('show')){ $('#modal').classList.remove('show'); return; } if($('#settings').classList.contains('open')) return; if(document.body.classList.contains('drawer-open')){ sim=null; closeDrawer(); } });
  document.addEventListener('fs-show',e=>{ const on=e.detail.detect; Object.values(markers).forEach(m=>m.getElement().style.display=on?'':'none'); placeTags(on?current:null); if(!on && current) closeDrawer(); if(map.getLayer('inc-route')) ['inc-ring','inc-ringl','inc-route-glow','inc-route','inc-junc','inc-poi'].forEach(l=>map.setLayoutProperty(l,'visibility',on?'visible':'none')); });
  renderLive();
  window.FireSightDebug = {INC, assess, plan, tflags, peopleEstimate, readExif, startSim, raise:()=>sim&&sim.draft&&raise(sim.draft,true), sim:()=>sim};
}
FS.ready ? boot() : document.addEventListener('fs-ready', boot, {once:true});
})();
