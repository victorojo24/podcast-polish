/* CharisFolks Podcast Polish - the CharisFolks Academy logo animation (opening and closing clip for course videos).
   Drawn from the real logo, cut into three layers: the figure, the open book, and the rings with their lettering.
   Brand sheet: Montserrat, orange #F45D05, dark blue #162536. The badge itself is printed in #E35211, so the clip uses that. */
const Ident = (() => {
  const DUR = 7, NAVY = '#162536', ORANGE = '#e35211', URL_ = 'academy.charisfolks.org', K = Reel.kit, { clamp, rr } = K;
  const LET = [[-195.1, -181.9], [-181.9, -168.9], [-170.3, -156], [-157.5, -145.1], [-146.2, -141.5], [-142, -130.3], [-127.1, -117.8], [-118, -105.1], [-105.4, -95.7], [-96.6, -84.6], [-86.8, -75.4], [-73.6, -59.9], [-61.8, -49.3], [-51.7, -37.8], [-39.2, -26.2], [-26.9, -15.9], [-16.4, -0.1], [0.2, 11.9]].map(l => l.map(d => d * Math.PI / 180));
  const LET0 = 1.75, LETD = 0.062, HIT = 3.3;   // when the letters start, the time between them, and the final chord
  const e = (t, a, d) => { const x = clamp((t - a) / d, 0, 1); return 1 - Math.pow(1 - x, 4); }, io = (t, a, d) => { const x = clamp((t - a) / d, 0, 1); return x * x * (3 - 2 * x); };
  const wedge = (g, r0, r1, a0, a1) => { g.beginPath(); g.arc(0, 0, r1, a0, a1); g.arc(0, 0, r0, a1, a0, true); g.closePath(); };
  const cache = {}, pre = n => { if (cache[n]) return cache[n]; const i = K.img(n); return i && i.width ? (cache[n] = i) : null; };
  const lay = g => g.drawImage(pre('idRing'), -390.5, -390.5);

  function shine(g, t) {   // a band of light crosses the finished badge
    const q = (t - HIT - 0.05) / 0.95; if (q > 0 && q < 1) { g.rotate(0.35); const x = -560 + 1120 * q, gr = g.createLinearGradient(x - 110, 0, x + 110, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - 110, -600, 220, 1200); }
  }
  function badge(g, t) {   // centre 0,0 in the logo's own units: outer radius 378
    const D = e(t, 0.08, 0.75); if (D <= 0) return; g.save();
    g.fillStyle = '#ffffff'; g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 50; g.shadowOffsetY = 16; g.beginPath(); g.arc(0, 0, 376.5 * D, 0, 7); g.fill(); g.shadowColor = 'transparent';
    g.beginPath(); g.arc(0, 0, 377 * D, 0, 7); g.clip();
    if (t > HIT) { for (const n of ['idRing', 'idBook', 'idFig']) g.drawImage(pre(n), -390.5, -390.5); shine(g, t); g.restore(); return; }   // from here on it is simply the logo
    // the book opens from its spine
    const bo = e(t, 0.26, 1.0); if (bo > 0) for (const s of [-1, 1]) { g.save(); g.beginPath(); g.rect(s < 0 ? -200 : 0, 20, 200, 130); g.translate(0, 96); g.scale(Math.max(0.02, bo), 0.55 + 0.45 * bo); g.rotate(s * (1 - bo) * -0.55); g.translate(0, -96); g.beginPath(); g.rect(s < 0 ? -200 : -0.3, 0, 200.3, 160); g.clip(); g.globalAlpha = Math.min(1, bo * 3); g.drawImage(pre('idBook'), -390.5, -390.5); g.restore(); }
    // the figure rises out of it
    const f = e(t, 0.95, 1.1); if (f > 0) { g.save(); g.beginPath(); g.rect(-200, -200, 400, 296); g.clip(); g.translate(0, 95); const s = 0.35 + 0.65 * f; g.scale(s, s); g.rotate((1 - f) * -0.35); g.translate(0, -95 + (1 - f) * 90); g.globalAlpha = Math.min(1, f * 1.8); g.drawImage(pre('idFig'), -390.5, -390.5); g.restore(); }
    // rings and the lower band draw themselves from the bottom, both ways at once
    const sweep = (r0, r1, a0, d) => { const k = io(t, a0, d); if (k <= 0) return; g.save(); if (k < 1) { wedge(g, r0, r1, Math.PI / 2 - Math.PI * k, Math.PI / 2 + Math.PI * k); } else { g.beginPath(); g.arc(0, 0, r1, 0, 2 * Math.PI); g.moveTo(r0, 0); g.arc(0, 0, r0, 0, 2 * Math.PI, true); } g.clip(); lay(g); g.restore(); };
    sweep(168, 190, 1.15, 0.9); sweep(190, 222, 1.25, 0.9); sweep(353, 392, 1.45, 1.0);
    const b = io(t, 1.55, 0.95); if (b > 0) { g.save(); const q = 0.22 + 1.03 * b; g.globalAlpha = Math.min(1, b * 9); wedge(g, 221, 354, Math.PI / 2 - q, Math.PI / 2 + q); g.clip(); lay(g); g.restore(); }
    LET.forEach((l, i) => { const k = e(t, LET0 + i * LETD, 0.5); if (k <= 0) return; const m = (l[0] + l[1]) / 2, c = Math.cos(m), s = Math.sin(m); g.save(); g.globalAlpha = Math.min(1, k * 1.6); g.translate(c * (1 - k) * 34, s * (1 - k) * 34); wedge(g, 226, 352, l[0], l[1]); g.clip(); lay(g); g.restore(); });
    g.restore();
  }
  function ground(g, W, H, t, cx, cy) {
    const gr = g.createLinearGradient(0, 0, W * 0.5, H); gr.addColorStop(0, '#22394f'); gr.addColorStop(1, '#101c2a'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
    const S = Math.min(W, H), a = 0.16 * io(t, 0.2, 1.4) + 0.2 * Math.exp(-Math.pow((t - HIT - 0.12) / 0.35, 2)) + 0.12 * io(t, HIT, 0.4), G = g.createRadialGradient(cx, cy, 0, cx, cy, S * 0.95); G.addColorStop(0, `rgba(244,93,5,${a.toFixed(3)})`); G.addColorStop(1, 'rgba(244,93,5,0)'); g.fillStyle = G; g.fillRect(0, 0, W, H);
    g.save(); g.translate(cx, cy); g.rotate(t * 0.03); const ra = io(t, 0.9, 1.6) * 0.055, R = Math.hypot(W, H);   // soft rays behind the badge
    const rg = g.createRadialGradient(0, 0, S * 0.2, 0, 0, S * 1.0); rg.addColorStop(0, `rgba(255,236,220,${ra.toFixed(3)})`); rg.addColorStop(1, 'rgba(255,236,220,0)'); g.fillStyle = rg;
    for (let i = 0; i < 14; i++) { const m = i * Math.PI / 7, w = 0.07 + 0.035 * Math.sin(i * 2.4); g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R, m - w, m + w); g.closePath(); g.fill(); } g.restore();
    for (let i = 0; i < 26; i++) { const r = n => { const x = Math.sin(i * 91.7 + n * 47.3) * 43758.5; return x - Math.floor(x); }, u = (r(1) + t * (0.02 + 0.035 * r(2))) % 1, x = r(3) * W + Math.sin(t * 0.6 + i) * 14, y = H * (1.05 - 1.1 * u); g.globalAlpha = io(t, 0.6, 1.2) * (0.12 + 0.3 * r(4)) * Math.sin(Math.PI * u); g.fillStyle = i % 3 ? '#ffd9c2' : '#f47a3c'; g.beginPath(); g.arc(x, y, 1.6 + 3 * r(5), 0, 7); g.fill(); }
    g.globalAlpha = 1;
  }
  /* one moment of the clip on a canvas of any size; alpha fades the whole clip over what is already there */
  function draw(g, W, H, t) {
    const wide = W >= H, u = wide ? H / 1080 : W / 1080, m = io(t, HIT - 0.15, 0.95), R = (wide ? 350 : 400) * u;
    const cx = W / 2 - (wide ? 465 * u * m : 0), cy = wide ? H / 2 : H / 2 - 270 * u * m;
    g.save(); g.textBaseline = 'alphabetic'; ground(g, W, H, t, cx, cy);
    const pu = (t - HIT) / 1.1; for (const d of [0, 0.16]) { const p = pu - d; if (p > 0 && p < 1) { g.globalAlpha = (1 - p) * 0.5; g.strokeStyle = '#f45d05'; g.lineWidth = 5 * u * (1 - p) + 1; g.beginPath(); g.arc(cx, cy, R * (1 + p * 0.55), 0, 7); g.stroke(); } } g.globalAlpha = 1;
    g.save(); g.translate(cx, cy); const br = R / 378 * (1 + 0.018 * io(t, HIT, 3.6)); g.scale(br, br); badge(g, t); g.restore();
    // the name, set like the CharisFolks wordmark, then the website
    const line = (parts, x, y, size, a0, centre) => { const k = e(t, a0, 0.9); if (k <= 0) return; const wd = parts.map(([s, w]) => { g.font = `${w} ${size}px Montserrat`; return g.measureText(s).width; }), tw = wd.reduce((a, b) => a + b, 0); let xx = centre ? x - tw / 2 : x; g.save(); g.beginPath(); g.rect(0, y - size * 1.05, W, size * 1.36); g.clip(); g.globalAlpha = k; parts.forEach(([s, w, c], i) => { g.font = `${w} ${size}px Montserrat`; g.fillStyle = c || '#ffffff'; g.fillText(s, xx, y + (1 - k) * size * 0.9); xx += wd[i]; }); g.restore(); };
    const pill = (x, y, size, a0, centre) => { const k = e(t, a0, 0.8); if (k <= 0) return; g.font = `700 ${size}px Montserrat`; const tw = g.measureText(URL_).width, h = size * 2.1, w = (tw + size * 1.7), x0 = centre ? x - w / 2 : x, ww = h + (w - h) * k; g.save(); g.globalAlpha = Math.min(1, k * 2); g.fillStyle = ORANGE; rr(g, centre ? x - ww / 2 : x0, y, ww, h, h / 2); g.fill(); g.clip(); g.globalAlpha = io(t, a0 + 0.25, 0.4); g.textAlign = 'left'; g.fillStyle = '#ffffff'; g.fillText(URL_, x0 + size * 0.85, y + h / 2 + size * 0.35); g.restore(); };
    g.textAlign = 'left';
    if (wide) { const x = W / 2 - 10 * u; line([['Charis', 500], ['Folks', 800]], x, cy - 52 * u, 128 * u, HIT + 0.2); line([['Academy', 500]], x, cy + 82 * u, 128 * u, HIT + 0.34); pill(x + 4 * u, cy + 146 * u, 50 * u, HIT + 0.62); }
    else { const x = W / 2; line([['Charis', 500], ['Folks', 800]], x, cy + 610 * u, 132 * u, HIT + 0.2, true); line([['Academy', 500]], x, cy + 748 * u, 132 * u, HIT + 0.34, true); pill(x, cy + 830 * u, 56 * u, HIT + 0.62, true); }
    g.restore();
  }

  let off = null; function over(g, W, H, t, a) {
    if (a >= 1) return draw(g, W, H, t); off ||= document.createElement('canvas'); if (off.width !== W || off.height !== H) { off.width = W; off.height = H; } draw(off.getContext('2d'), W, H, t); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = a; g.drawImage(off, 0, 0); g.restore();
  }

  /* the sound, made here so it is free to use anywhere: a warm swell, pages turning, a harp run as the letters land,
     then a full chord with bells (the two chords of a sung "Amen") */
  async function sound(sr, ch = 2) {
    const ac = new OfflineAudioContext(ch, Math.round(DUR * sr), sr), bus = ac.createGain(), wet = ac.createGain(), rev = ac.createConvolver(), out = ac.createGain(), N = Math.round(sr * 2.8), ir = ac.createBuffer(2, N, sr); let sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 1073741823.5 - 1;
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let lp = 0; for (let i = 0; i < N; i++) { const k = i / N; lp += (rnd() - lp) * (0.55 - 0.42 * k); d[i] = lp * Math.pow(1 - k, 2.6) * Math.min(1, i / (sr * 0.012)); } }
    rev.buffer = ir; bus.connect(out); bus.connect(rev); rev.connect(wet); wet.gain.value = 0.55; wet.connect(out); out.connect(ac.destination);
    out.gain.setValueAtTime(1, 0); out.gain.setValueAtTime(1, DUR - 1.5); out.gain.linearRampToValueAtTime(0, DUR - 0.03);
    const pan = (n, p) => { if (ch < 2) return n.connect(bus); const s = ac.createStereoPanner(); s.pan.value = p; n.connect(s); s.connect(bus); }, hz = m => 440 * Math.pow(2, (m - 69) / 12);
    const env = (t, a, v, d) => { const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); return g; };
    const bell = (t, m, v, p, d = 2.4) => { for (const [h, a, k] of [[1, 1, 1], [2, 0.32, 0.6], [3.01, 0.12, 0.35], [5.4, 0.05, 0.14]]) { if (hz(m) * h > sr * 0.45) continue; const o = ac.createOscillator(), g = env(t, 0.004, v * a, d * k); o.frequency.value = hz(m) * h; o.connect(g); pan(g, p); o.start(t); o.stop(t + d * k + 0.1); } };
    const pad = (t, m, v, a, len, rel, p) => { for (const dt of [-6, 5]) { const o = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain(); o.type = 'sawtooth'; o.frequency.value = hz(m); o.detune.value = dt; f.type = 'lowpass'; f.Q.value = 0.4; f.frequency.setValueAtTime(260, t); f.frequency.linearRampToValueAtTime(1500, t + a + 0.2); f.frequency.linearRampToValueAtTime(700, t + a + len + rel); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.setValueAtTime(v, t + a + len); g.gain.linearRampToValueAtTime(0, t + a + len + rel); o.connect(f); f.connect(g); pan(g, p * Math.sign(dt)); o.start(t); o.stop(t + a + len + rel + 0.05); } };
    const noise = (t, len, f0, f1, v, p, q = 1.1) => { const b = ac.createBuffer(1, Math.round(len * sr), sr), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd(); const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = b; f.type = 'bandpass'; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + len); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + len * 0.4); g.gain.linearRampToValueAtTime(0, t + len); s.connect(f); f.connect(g); pan(g, p); s.start(t); };
    [43, 55, 59, 62, 69].forEach((m, i) => pad(0.05, m, i ? 0.022 : 0.045, 1.3, 1.7, 0.6, 0.5));                    // G with an added ninth
    noise(0.28, 0.42, 900, 3800, 0.05, -0.35); noise(0.5, 0.5, 1200, 5200, 0.04, 0.35);                                // pages
    [67, 71, 74, 79].forEach((m, i) => bell(1.02 + i * 0.13, m, 0.075, -0.3 + i * 0.2, 1.8));                          // the figure rises
    const run = [62, 67, 69, 71, 74, 79, 81, 83, 86]; run.forEach((m, i) => bell(LET0 + 0.12 + i * LETD * 2, m, 0.03 + i * 0.003, -0.6 + i * 0.15, 1.3));   // the letters
    noise(2.35, 0.95, 500, 6500, 0.045, 0, 0.7);                                                                       // lift into the chord
    [38, 50, 57, 62, 66, 69].forEach((m, i) => pad(HIT - 0.04, m, i ? 0.026 : 0.06, 0.12, 1.5, 1.9, 0.6));             // D
    [50, 57, 62, 66, 69, 74].forEach((m, i) => bell(HIT + i * 0.022, m, i ? 0.085 : 0.13, -0.4 + i * 0.16, 3.2));
    { const o = ac.createOscillator(), g = env(HIT, 0.01, 0.2, 1.1); o.frequency.setValueAtTime(92, HIT); o.frequency.exponentialRampToValueAtTime(73.4, HIT + 0.12); o.connect(g); pan(g, 0); o.start(HIT); o.stop(HIT + 1.3); }
    [[0.34, 78], [0.52, 81], [0.8, 86], [1.05, 90]].forEach(([d, m], i) => bell(HIT + d, m, 0.045 - i * 0.006, i % 2 ? 0.45 : -0.45, 2.2));   // the name and the website
    const b = await ac.startRendering(), D = []; for (let c = 0; c < ch; c++) D.push(b.getChannelData(c)); let pk = 0; for (const d of D) for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
    // level: about as loud as the polished voice (-16 LUFS), never above -1.5 dB
    let s = 0; for (const d of D) for (let i = 0; i < d.length; i++) s += d[i] * d[i]; const rms = Math.sqrt(s / D[0].length / ch), k = Math.min(0.84 / pk, 0.125 / rms); for (const d of D) for (let i = 0; i < d.length; i++) d[i] *= k; return D;
  }
  return { DUR, NAVY, draw, over, sound };
})();
