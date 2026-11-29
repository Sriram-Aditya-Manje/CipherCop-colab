/* FireSight detector: YOLO11n fire/smoke model running in the browser (onnxruntime-web, WebAssembly).
 * No server needed: the image never leaves the device.
 * Model: models/best.onnx (input 1x3x416x416 RGB 0-1, output 1x6x3549 = cx,cy,w,h,smoke,fire in 416-px space).
 * Test scores shown in the UI are read from models/metrics.json, never typed by hand.
 */
(function (root) {
  'use strict';
  const SIZE = 416, CLASSES = ['smoke', 'fire'], CONF = 0.25, CONF_CCTV = 0.40, IOU = 0.45;
  const ORT_VER = '1.30.0';
  const ORT_CDN = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VER}/dist/`;

  /* ---------- pure helpers (also used by the Node test) ---------- */
  // letterbox geometry: scale the image to fit 416x416 keeping its shape, pad the rest
  function letterbox(w, h, size = SIZE) {
    const r = Math.min(size / w, size / h);
    const nw = Math.round(w * r), nh = Math.round(h * r);
    return { r, nw, nh, dx: Math.floor((size - nw) / 2), dy: Math.floor((size - nh) / 2) };
  }
  // RGBA pixels of the 416x416 letterboxed canvas -> Float32 NCHW 0..1
  function toTensorData(rgba, size = SIZE) {
    const n = size * size, out = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      out[i] = rgba[i * 4] / 255; out[n + i] = rgba[i * 4 + 1] / 255; out[2 * n + i] = rgba[i * 4 + 2] / 255;
    }
    return out;
  }
  function iou(a, b) {
    const x1 = Math.max(a.x1, b.x1), y1 = Math.max(a.y1, b.y1), x2 = Math.min(a.x2, b.x2), y2 = Math.min(a.y2, b.y2);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const u = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
    return u > 0 ? inter / u : 0;
  }
  // raw output (Float32Array, 6 x N, row-major) -> boxes in ORIGINAL image pixels, after per-class NMS
  function decode(data, n, lb, w, h, conf = CONF, iouThr = IOU) {
    const cand = [];
    for (let i = 0; i < n; i++) {
      const s0 = data[4 * n + i], s1 = data[5 * n + i];
      const cls = s1 > s0 ? 1 : 0, score = cls ? s1 : s0;
      if (score < conf) continue;
      const cx = data[i], cy = data[n + i], bw = data[2 * n + i], bh = data[3 * n + i];
      const clip = (v, m) => Math.max(0, Math.min(m, v));
      cand.push({
        cls, label: CLASSES[cls], score,
        x1: clip((cx - bw / 2 - lb.dx) / lb.r, w), y1: clip((cy - bh / 2 - lb.dy) / lb.r, h),
        x2: clip((cx + bw / 2 - lb.dx) / lb.r, w), y2: clip((cy + bh / 2 - lb.dy) / lb.r, h),
      });
    }
    cand.sort((a, b) => b.score - a.score);
    const keep = [];
    for (const c of cand) if (!keep.some(k => k.cls === c.cls && iou(k, c) > iouThr)) keep.push(c);
    return keep;
  }
  // share of the frame covered by boxes of one class (union on a coarse grid, so overlaps aren't double-counted)
  function coverage(boxes, cls, w, h, grid = 64) {
    const bs = boxes.filter(b => b.cls === cls); if (!bs.length) return 0;
    let hit = 0;
    for (let gy = 0; gy < grid; gy++) for (let gx = 0; gx < grid; gx++) {
      const x = (gx + .5) / grid * w, y = (gy + .5) / grid * h;
      if (bs.some(b => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2)) hit++;
    }
    return hit / (grid * grid) * 100;
  }
  // a camera only raises an incident after N detections in a row (cuts one-off false alarms)
  function makeConfirmer(needed = 3) {
    const streak = new Map();
    return (camera, detected) => {
      const s = detected ? (streak.get(camera) || 0) + 1 : 0;
      streak.set(camera, s);
      return { streak: s, confirmed: s >= needed, needed };
    };
  }

  /* ---------- browser runtime ---------- */
  let session = null, loading = null, metrics = null, failed = null;
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('could not load ' + src)); document.head.appendChild(s); });
  }
  function load() {
    if (session) return Promise.resolve(true);
    if (loading) return loading;
    loading = (async () => {
      try {
        if (!root.ort) await loadScript(ORT_CDN + 'ort.min.js');
        root.ort.env.wasm.wasmPaths = ORT_CDN;
        root.ort.env.wasm.numThreads = 1; // works without cross-origin isolation headers
        const s = await root.ort.InferenceSession.create('models/best.onnx', { executionProviders: ['wasm'] });
        try { metrics = await (await fetch('models/metrics.json', { cache: 'no-store' })).json(); } catch (e) { metrics = null; }
        session = s; // ready only once the scores shown in the UI are loaded too
        return true;
      } catch (e) { failed = String(e && e.message || e); console.warn('[FireSight] model unavailable:', failed); loading = null; return false; } // next photo tries again
    })();
    return loading;
  }
  function imageFrom(src) {
    return new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error('image failed')); img.src = src; });
  }
  // detect(src) -> { model:true, fire, smoke (% of frame), boxes, top, ms } or null if the model can't run
  // conf: 0.25 for photos an officer adds (catch more), 0.40 for live CCTV alerts (fewer false alarms)
  async function detect(src, conf = CONF) {
    if (!(await load())) return null;
    const img = await imageFrom(src), w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const lb = letterbox(w, h), c = document.createElement('canvas'); c.width = c.height = SIZE;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = 'rgb(114,114,114)'; x.fillRect(0, 0, SIZE, SIZE);
    x.drawImage(img, lb.dx, lb.dy, lb.nw, lb.nh);
    let px; try { px = x.getImageData(0, 0, SIZE, SIZE).data; } catch (e) { return null; }
    const t0 = performance.now();
    const input = new root.ort.Tensor('float32', toTensorData(px), [1, 3, SIZE, SIZE]);
    const out = (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]];
    const ms = performance.now() - t0;
    const boxes = decode(out.data, out.dims[2], lb, w, h, conf);
    return {
      model: true, boxes, ms, w, h,
      fire: coverage(boxes, 1, w, h), smoke: coverage(boxes, 0, w, h),
      top: boxes[0] || null,
    };
  }
  // one-line, honest description of the model for the UI
  function describe() {
    if (!metrics) return 'Fire detector (YOLO11n)';
    const m = metrics.overall || {};
    const pc = metrics.per_class || {}, f2 = v => (typeof v === 'number' ? v.toFixed(2) : '?');
    return `Fire detector (YOLO11n), tested on ${metrics.test_images.toLocaleString('en-IN')} unseen images: mAP50 ${f2(m.mAP50)} (smoke ${f2(pc.smoke && pc.smoke.mAP50)}, fire ${f2(pc.fire && pc.fire.mAP50)})`;
  }

  const api = { load, detect, describe, makeConfirmer, CLASSES, CONF, CONF_CCTV, status: () => ({ ready: !!session, failed, metrics }),
    _test: { letterbox, toTensorData, decode, coverage, iou } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FireDetector = api;
})(typeof window !== 'undefined' ? window : globalThis);
