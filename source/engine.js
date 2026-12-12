/* CharisFolks Podcast Polish - audio engine (pure JS, runs in the browser and in Node for tests) */
const PodEngine = (() => {
  const dB = x => 20 * Math.log10(Math.max(x, 1e-12));
  const fromDb = d => Math.pow(10, d / 20);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const tick = () => new Promise(r => setTimeout(r, 0));

  /* ---------- presets (see research notes in the app) ---------- */
  const PRESETS = {
    studio: {
      name: 'Studio teaching',
      like: 'Solo teaching in a quiet room: The Bible in a Year (Fr. Mike Schmitz), The Briefing (Albert Mohler), Renewing Your Mind',
      hpf: 80, nr: 6, eq: [['peak', 3500, 2, 0.9], ['highshelf', 10000, 1.5, 0.7]],
      deess: 6, leveler: 0, comp: { ratio: 2.5, below: 4, attack: 10, release: 150 },
      expander: 8, maxPause: 1.0, keepPause: 0.7
    },
    sermon: {
      name: 'Live sermon',
      like: 'Preaching recorded in church: Elevation (Steven Furtick), Timothy Keller Sermons, Live Free (Josh Howerton), In Touch (Charles Stanley)',
      hpf: 100, nr: 10, eq: [['peak', 3800, 3, 0.9], ['highshelf', 10000, 1, 0.7]],
      deess: 8, leveler: 9, comp: { ratio: 4, below: 7, attack: 8, release: 200 },
      expander: 6, maxPause: 2.0, keepPause: 1.2
    },
    conversation: {
      name: 'Conversation',
      like: 'Two or more voices talking: BibleProject Podcast (Tim Mackie & Jon Collins), Pints With Aquinas (Matt Fradd)',
      hpf: 80, nr: 8, eq: [['peak', 3500, 2, 0.9], ['highshelf', 10000, 1, 0.7]],
      deess: 6, leveler: 6, comp: { ratio: 3, below: 5, attack: 10, release: 150 },
      expander: 8, maxPause: 0.8, keepPause: 0.5
    },
    yeti: {
      name: 'Home studio USB mic',
      like: 'Solo teaching on a USB condenser mic such as the Blue Yeti in a home room. Tuned on a real CharisFolks recording',
      hpf: 85, nr: 10, eq: [['peak', 5000, 1, 1.0]],
      deess: 9, deessHz: 6500, leveler: 3, comp: { ratio: 3, below: 5, attack: 8, release: 140 },
      expander: 8, maxPause: 1.2, keepPause: 0.8
    },
    home: {
      name: 'Home room rescue',
      like: 'Recorded at home with fan, AC or room noise. Same target sound as the studio shows, with stronger cleaning',
      hpf: 90, nr: 14, eq: [['peak', 3000, 2.5, 0.9], ['highshelf', 9000, 1, 0.7]],
      deess: 6, leveler: 4, comp: { ratio: 3, below: 5, attack: 10, release: 150 },
      expander: 10, maxPause: 1.0, keepPause: 0.7
    },
    phone: {
      name: 'Phone or laptop mic',
      like: 'Recorded on a phone, laptop or WhatsApp voice note: thin, narrow sound that needs body and clarity',
      hpf: 120, nr: 14, eq: [['peak', 180, 2, 0.8], ['peak', 400, -2, 1.0], ['peak', 2500, 3, 0.9], ['highshelf', 6000, 2, 0.7]],
      deess: 4, leveler: 6, comp: { ratio: 3.5, below: 6, attack: 8, release: 150 },
      expander: 10, maxPause: 1.0, keepPause: 0.7
    }
  };
  const TARGET_LUFS = -16, TARGET_TP = -1;

  /* ---------- biquad (RBJ cookbook) ---------- */
  function biquad(type, f0, sr, gainDb = 0, Q = 0.7071) {
    const A = Math.pow(10, gainDb / 40), w = 2 * Math.PI * f0 / sr, cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * Q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'hp') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === 'lp') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
    else {
      const s = 2 * Math.sqrt(A) * al, sh = type === 'highshelf' ? 1 : -1;
      b0 = A * ((A + 1) + sh * (A - 1) * cw + s); b1 = -2 * sh * A * ((A - 1) + sh * (A + 1) * cw); b2 = A * ((A + 1) + sh * (A - 1) * cw - s);
      a0 = (A + 1) - sh * (A - 1) * cw + s; a1 = 2 * sh * ((A - 1) - sh * (A + 1) * cw); a2 = (A + 1) - sh * (A - 1) * cw - s;
    }
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }
  function runBiquad(c, x, out) {
    out = out || x;
    const [b0, b1, b2, a1, a2] = c; let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const xi = x[i], y = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = xi; y2 = y1; y1 = y; out[i] = y;
    }
    return out;
  }

  /* ---------- loudness (ITU-R BS.1770-4, mono) ---------- */
  function kWeighted(x, sr) {
    // same derivation as pyloudnorm / libebur128
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    const K = Math.tan(Math.PI * f0 / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    const a0 = 1 + K / Q + K * K;
    const s1 = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
    const f1 = 38.13547087602444, Q1 = 0.5003270373238773, K1 = Math.tan(Math.PI * f1 / sr);
    const s2 = [1, -2, 1, 2 * (K1 * K1 - 1) / (1 + K1 / Q1 + K1 * K1), (1 - K1 / Q1 + K1 * K1) / (1 + K1 / Q1 + K1 * K1)];
    const y = new Float32Array(x.length);
    runBiquad(s1, x, y); runBiquad(s2, y, y);
    return y;
  }
  // 400 ms gating blocks (BS.1770) of one piece; long files measure piece by piece and combine with loudnessOf
  function loudnessBlocks(x, sr) {
    const y = kWeighted(x, sr), blk = Math.round(0.4 * sr), hop = Math.round(0.1 * sr);
    const nseg = Math.floor(y.length / hop), seg = new Float64Array(nseg), z = new Float64Array(Math.max(0, nseg - 3));
    for (let s = 0; s < nseg; s++) { let a = 0; for (let i = s * hop, e = i + hop; i < e; i++) a += y[i] * y[i]; seg[s] = a; }
    for (let s = 0; s + 4 <= nseg; s++) z[s] = (seg[s] + seg[s + 1] + seg[s + 2] + seg[s + 3]) / blk;
    return z;
  }
  function loudnessOf(list) {
    const L = v => -0.691 + 10 * Math.log10(Math.max(v, 1e-20));
    let n1 = 0, s1 = 0; for (const z of list) for (const v of z) if (L(v) > -70) { n1++; s1 += v; }
    if (!n1) return -70;
    const rel = L(s1 / n1) - 10; let n2 = 0, s2 = 0;
    for (const z of list) for (const v of z) if (L(v) > -70 && L(v) > rel) { n2++; s2 += v; }
    return L(s2 / n2);
  }
  function integratedLoudness(x, sr) {
    const y = kWeighted(x, sr), blk = Math.round(0.4 * sr), hop = Math.round(0.1 * sr), z = [];
    // running sums over 100 ms segments
    const nseg = Math.floor(y.length / hop), seg = new Float64Array(nseg);
    for (let s = 0; s < nseg; s++) { let a = 0; for (let i = s * hop, e = i + hop; i < e; i++) a += y[i] * y[i]; seg[s] = a; }
    for (let s = 0; s + 4 <= nseg; s++) z.push((seg[s] + seg[s + 1] + seg[s + 2] + seg[s + 3]) / blk);
    const L = v => -0.691 + 10 * Math.log10(Math.max(v, 1e-20));
    const g1 = z.filter(v => L(v) > -70);
    if (!g1.length) return -70;
    const rel = L(g1.reduce((a, b) => a + b, 0) / g1.length) - 10;
    const g2 = g1.filter(v => L(v) > rel);
    return L(g2.reduce((a, b) => a + b, 0) / g2.length);
  }
  // 4x oversampled true-peak estimate (windowed-sinc interpolation)
  function truePeak(x) {
    const P = 4, T = 12, taps = [];
    for (let p = 1; p < P; p++) {
      const h = []; for (let k = -T + 1; k <= T; k++) {
        const t = k - p / P, w = 0.5 + 0.5 * Math.cos(Math.PI * t / T);
        h.push((t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * w);
      } taps.push(h);
    }
    let pk = 0;
    for (let i = 0; i < x.length; i++) {
      const a = Math.abs(x[i]); if (a > pk) pk = a;
      if (a > pk * 0.7 && i >= T && i + T < x.length) {
        for (const h of taps) { let s = 0; for (let k = 0; k < h.length; k++) s += h[k] * x[i + k - T + 1]; s = Math.abs(s); if (s > pk) pk = s; }
      }
    }
    return dB(pk);
  }

  /* ---------- FFT ---------- */
  function makeFFT(N) {
    const lev = Math.log2(N), rev = new Uint32Array(N), cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < lev; b++) r |= ((i >> b) & 1) << (lev - 1 - b); rev[i] = r; }
    for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); }
    return function fft(re, im, inv) {
      for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      const sg = inv ? 1 : -1;
      for (let size = 2; size <= N; size <<= 1) {
        const half = size >> 1, step = N / size;
        for (let i = 0; i < N; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half, wr = cos[k], wi = sg * sin[k];
          const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    };
  }

  /* ---------- frame levels ---------- */
  function frameLevels(x, sr, ms = 20) {
    const n = Math.round(sr * ms / 1000), F = Math.floor(x.length / n), out = new Float32Array(F);
    for (let f = 0; f < F; f++) { let a = 0; for (let i = f * n, e = i + n; i < e; i++) a += x[i] * x[i]; out[f] = 10 * Math.log10(a / n + 1e-20); }
    return { lv: out, n };
  }
  const pct = (arr, p) => { const s = Float32Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

  /* ---------- analysis + automatic preset choice ---------- */
  function analyze(x, sr) {
    const { lv, n } = frameLevels(x, sr, 20);
    const real = lv.filter(v => v > -100);           // ignore digital silence
    const noise = real.length ? pct(real, 0.08) : -100, loud = real.length ? pct(real, 0.97) : -100;
    const gate = Math.max(noise + 10, loud - 28);
    const active = [];
    for (let f = 0; f < lv.length; f++) if (lv[f] > gate) active.push(f);
    const actLv = active.map(f => lv[f]);
    const speech = actLv.length ? pct(actLv, 0.5) : loud;
    const snr = speech - noise;
    // level swings: speech level per 3 s window
    const win = Math.round(3000 / 20), wl = [];
    for (let s = 0; s + win <= lv.length; s += win) {
      const a = []; for (let f = s; f < s + win; f++) if (lv[f] > gate) a.push(lv[f]);
      if (a.length > win * 0.3) wl.push(pct(a, 0.5));
    }
    const swing = wl.length > 3 ? pct(wl, 0.9) - pct(wl, 0.1) : 0;
    // average spectrum over speech frames
    const N = 2048, fft = makeFFT(N), re = new Float64Array(N), im = new Float64Array(N), spec = new Float64Array(N / 2), voiced = new Float64Array(N / 2);
    const step = Math.max(1, Math.floor(active.length / 1500)), sib = [];
    const kb = f => Math.round(f * N / sr), [m0, m1, h0, h1] = [kb(300), kb(3000), kb(5500), Math.min(N / 2, kb(11500))];
    let cnt = 0;
    for (let a = 0; a < active.length; a += step) {
      const st = active[a] * n; if (st + N > x.length) break;
      for (let i = 0; i < N; i++) { re[i] = x[st + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
      fft(re, im); let mid = 1e-20, hi = 1e-20;
      for (let k = 0; k < N / 2; k++) { const p = re[k] * re[k] + im[k] * im[k]; spec[k] += p; re[k] = p; if (k >= m0 && k < m1) mid += p; if (k >= h0 && k < h1) hi += p; }
      const d = 10 * Math.log10(hi / mid); sib.push(d);
      if (d < -6) for (let k = 0; k < N / 2; k++) voiced[k] += re[k];
      cnt++;
    }
    const sibFrac = sib.filter(d => d > 0).length / Math.max(1, sib.length), sibP95 = sib.length ? pct(sib, 0.95) : -30;
    const match = matchEq(spec, N, sr);
    const band = (lo, hi) => { let s = 0; for (let k = Math.ceil(lo * N / sr); k < Math.min(N / 2, hi * N / sr); k++) s += spec[k]; return s + 1e-20; };
    const total = band(70, 12000);
    const lowRatio = band(70, 250) / total, hiRatio = band(4000, 12000) / total, airRatio = band(7000, 12000) / total;
    // pauses
    let run = 0; const pauses = [];
    for (let f = 0; f <= lv.length; f++) {
      if (f < lv.length && lv[f] <= gate) run++; else { if (run) pauses.push(run * 0.02); run = 0; }
    }
    const longPauses = pauses.filter(p => p > 1.0);
    let clip = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 0.989) clip++;
    const feats = {
      duration: x.length / sr, lufs: integratedLoudness(x, sr), noise, speech, snr, swing,
      lowRatio, hiRatio, airRatio, sibFrac, sibP95, match, longPauses: longPauses.length,
      longPauseSec: longPauses.reduce((a, b) => a + b, 0), clipped: clip / x.length
    };
    return Object.assign(feats, choosePreset(feats));
  }

  // Long-term average speech spectrum of an adult male (after Byrne et al. 1994), 1/3-octave, dB.
  // Target = that curve with a little extra presence around 2.5-4 kHz for a crisp broadcast sound. Bands above 2.5 kHz are left to
  // each preset and the de-esser, because S sounds dominate the long-term average up there.
  const LTASS = [[125, 57], [160, 56], [200, 59], [250, 60], [315, 59], [400, 57], [500, 57], [630, 55], [800, 53], [1000, 50], [1250, 49], [1600, 48], [2000, 46], [2500, 45], [3150, 44], [4000, 44], [5000, 42]];
  const PRES = { 2500: 1.5, 3150: 2, 4000: 1.5 };
  function matchEq(P, N, sr) {
    const lv = LTASS.map(([c]) => { let s = 1e-20; for (let k = Math.ceil(c / 1.122 * N / sr); k < c * 1.122 * N / sr; k++) s += P[k]; return 10 * Math.log10(s); });
    if (!(lv[0] > -150)) return [];
    const dev = lv.map((v, i) => v - LTASS[i][1] - (PRES[LTASS[i][0]] || 0));
    const ref = dev.slice(2, 13).reduce((a, b) => a + b, 0) / 11;
    const bands = [[160, 1.4], [250, 1.4], [400, 1.4], [630, 1.4], [1000, 1.4], [1600, 1.4]];
    return bands.map(([c, q]) => {
      const near = LTASS.map(([f], i) => [Math.abs(Math.log2(f / c)), dev[i]]).filter(([d]) => d <= 0.34);
      const d = near.reduce((a, [, v]) => a + v, 0) / near.length - ref;
      return ['peak', c, +clamp(-d * 0.8, -5, c > 2000 ? 2 : 3).toFixed(1), q];
    }).filter(b => Math.abs(b[2]) >= 0.8);
  }

  function choosePreset(f) {
    const why = [];
    let key;
    if (f.airRatio < 0.001 && f.hiRatio < 0.01) { key = 'phone'; why.push('very little sound above 7 kHz, which is typical of a phone or laptop mic'); }
    else if (f.swing > 9) { key = 'sermon'; why.push(`the voice level swings a lot (${f.swing.toFixed(0)} dB) like live preaching`); }
    else if (f.snr < 22) { key = 'home'; why.push(`background noise is close to the voice (only ${f.snr.toFixed(0)} dB apart)`); }
    else if (f.snr < 42 || f.sibP95 > 6) { key = 'yeti'; why.push(`solo voice in a home room (voice is ${f.snr.toFixed(0)} dB above the room noise)`); }
    else { key = 'studio'; why.push(`clean recording (voice is ${f.snr.toFixed(0)} dB above the noise) with steady level`); }
    const p = JSON.parse(JSON.stringify(PRESETS[key]));
    // adapt noise reduction to the measured noise
    const nr = f.snr > 50 ? 4 : f.snr > 40 ? 6 : f.snr > 32 ? 9 : f.snr > 25 ? 12 : f.snr > 18 ? 15 : 18;
    if (nr !== p.nr) why.push(`noise reduction set to ${nr} dB for this noise level`);
    p.nr = nr;
    // tone: automatic correction toward a clear broadcast voice
    if (key !== 'phone' && f.match && f.match.length) {
      p.eq = f.match.concat(p.eq);
      const big = f.match.filter(b => Math.abs(b[2]) >= 2).map(b => `${b[2] > 0 ? '+' : ''}${b[2].toFixed(1)} dB at ${b[1] >= 1000 ? (b[1] / 1000) + ' kHz' : b[1] + ' Hz'}`);
      if (big.length) why.push('tone balanced automatically: ' + big.join(', '));
    }
    if (f.lowRatio > 0.45) { p.hpf += 10; why.push('extra low cut for a boomy low end'); }
    // sibilance: sharp S and T sounds
    const ds = clamp(Math.round(4 + Math.max(0, f.sibP95 + 4) * 0.4), 4, 10);
    if (ds > (p.deess || 0)) { p.deess = ds; if (ds >= 8) why.push(`strong de-essing (${ds} dB) because S sounds are sharp`); }
    if (key !== 'sermon' && f.swing > 6) { p.leveler = Math.max(p.leveler, 6); why.push('leveling on to even out loud and soft parts'); }
    return { preset: key, settings: p, why };
  }

  /* ---------- noise reduction: STFT spectral gating ---------- */
  async function denoise(x, sr, reduceDb, progress) {
    if (reduceDb <= 0) return x;
    const N = 2048, H = 512, fft = makeFFT(N), win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const re = new Float64Array(N), im = new Float64Array(N), B = N / 2 + 1;
    // noise profile from the quietest frames
    const { lv } = frameLevels(x, sr, N / sr * 1000);
    const idx = Array.from(lv.keys()).filter(i => lv[i] > -100).sort((a, b) => lv[a] - lv[b]);
    const pick = idx.slice(0, Math.max(8, Math.floor(idx.length * 0.1))).slice(0, 600);
    const noiseP = new Float64Array(B);
    for (const f of pick) {
      const st = f * N; if (st + N > x.length) continue;
      for (let i = 0; i < N; i++) { re[i] = x[st + i] * win[i]; im[i] = 0; }
      fft(re, im); for (let k = 0; k < B; k++) noiseP[k] += re[k] * re[k] + im[k] * im[k];
    }
    for (let k = 0; k < B; k++) noiseP[k] /= Math.max(1, pick.length);
    const floor = fromDb(-reduceDb), over = 1.5 + reduceDb / 12;
    const y = new Float32Array(x.length), prev = new Float64Array(B).fill(1), g = new Float64Array(B), gs = new Float64Array(B);
    const frames = Math.ceil(x.length / H) + 1;
    for (let f = 0; f < frames; f++) {
      const st = f * H - N + H;
      for (let i = 0; i < N; i++) { const j = st + i; re[i] = (j >= 0 && j < x.length ? x[j] : 0) * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 0; k < B; k++) {
        const p = re[k] * re[k] + im[k] * im[k];
        let gk = 1 - over * noiseP[k] / (p + 1e-20);
        gk = gk > 0 ? Math.sqrt(gk) : 0;
        g[k] = gk;
      }
      for (let k = 0; k < B; k++) {   // smooth across frequency, then time (fast open, slow close)
        const v = (g[Math.max(0, k - 1)] + 2 * g[k] + g[Math.min(B - 1, k + 1)]) / 4;
        const t = v >= prev[k] ? v : prev[k] * 0.55 + v * 0.45;
        prev[k] = t; gs[k] = Math.max(floor, t);
      }
      for (let k = 0; k < B; k++) { re[k] *= gs[k]; im[k] *= gs[k]; if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; } }
      fft(re, im, true);
      for (let i = 0; i < N; i++) { const j = st + i; if (j >= 0 && j < y.length) y[j] += re[i] / N * win[i] / 1.5; }
      if (progress && f % 2000 === 0) { progress(f / frames); await tick(); }
    }
    return y;
  }

  /* ---------- voice activity (10 ms frames) ---------- */
  function activity(x, sr) {
    const { lv: raw, n } = frameLevels(x, sr, 10);
    const lv = new Float32Array(raw.length);            // 70 ms power-smoothed level, so noise flickers do not count as speech
    for (let f = 0; f < raw.length; f++) { let s = 0, c = 0; for (let k = Math.max(0, f - 3); k <= Math.min(raw.length - 1, f + 3); k++) { s += Math.pow(10, raw[k] / 10); c++; } lv[f] = 10 * Math.log10(s / c); }
    const real = lv.filter(v => v > -100);
    const noise = pct(real, 0.1), loud = pct(real, 0.97);
    const gate = Math.max(noise + 10, loud - 35);
    const act = new Uint8Array(lv.length), hang = 12;
    for (let f = 0; f < lv.length; f++) if (lv[f] > gate) for (let k = Math.max(0, f - hang); k <= Math.min(lv.length - 1, f + hang); k++) act[k] = 1;
    return { act, n, gate, noise };
  }

  /* ---------- shorten long pauses ---------- */
  function trimPauses(x, sr, maxPause, keepPause) {
    const { act, n } = activity(x, sr);
    const keep = []; let removed = 0, count = 0, f = 0;
    const F = act.length, edge = Math.round(0.4 * sr);
    let segStart = 0;
    // leading silence
    let first = 0; while (first < F && !act[first]) first++;
    let last = F - 1; while (last > 0 && !act[last]) last--;
    if (first >= F) return { y: x, removed: 0, count: 0 };
    segStart = Math.max(0, first * n - edge);
    for (f = first; f <= last; f++) {
      if (!act[f]) {
        let e = f; while (e <= last && !act[e]) e++;
        const len = (e - f) * n / sr;
        if (len > maxPause) {
          const half = Math.round(keepPause * sr / 2);
          keep.push([segStart, f * n + half]);
          segStart = e * n - half;
          removed += len - keepPause; count++;
        }
        f = e - 1;
      }
    }
    keep.push([segStart, Math.min(x.length, (last + 1) * n + edge)]);
    removed += (segStart > 0 ? 0 : 0);
    const xf = Math.round(0.015 * sr);
    let total = 0; for (const [a, b] of keep) total += b - a;
    const y = new Float32Array(total); let o = 0;
    keep.forEach(([a, b], s) => {
      for (let i = a; i < b; i++, o++) y[o] = x[i];
      if (s > 0) { // crossfade the join
        const st = o - (b - a);
        for (let i = 0; i < xf && st + i < y.length; i++) y[st + i] *= i / xf;
      }
      if (s < keep.length - 1) for (let i = 0; i < xf; i++) y[o - 1 - i] *= i / xf;
    });
    return { y, removed: (x.length - total) / sr, count };
  }

  /* ---------- de-esser ---------- */
  function deess(x, sr, amount, splitHz = 5500) {
    if (!amount) return;
    // zero-phase high band (filter forwards then backwards) so that x - hi is a clean complementary low band
    const c = biquad('hp', splitHz, sr, 0, 0.7071), hi = runBiquad(c, x, new Float32Array(x.length));
    hi.reverse(); runBiquad(c, hi); hi.reverse();
    const aF = Math.exp(-1 / (0.001 * sr)), rF = Math.exp(-1 / (0.06 * sr));
    let eh = 0, ef = 0;
    for (let i = 0; i < x.length; i++) {
      const h2 = hi[i] * hi[i], f2 = x[i] * x[i];
      eh = h2 > eh ? aF * eh + (1 - aF) * h2 : rF * eh + (1 - rF) * h2;
      ef = f2 > ef ? aF * ef + (1 - aF) * f2 : rF * ef + (1 - rF) * f2;
      const rel = 10 * Math.log10((eh + 1e-12) / (ef + 1e-12)); // <= ~0
      const over = rel + 9;                                     // sibilance when the S band is within 9 dB of the whole signal
      if (over > 0 && ef > 1e-7) { const g = fromDb(-Math.min(amount, over * 1.5)); x[i] -= (1 - g) * hi[i]; }
    }
  }

  /* ---------- slow leveler (rides the gain like an engineer) ---------- */
  function level(x, sr, maxDb) {
    if (!maxDb) return;
    const { act, n } = activity(x, sr);
    const { lv } = frameLevels(x, sr, 10);
    const w = 40; const loc = new Float32Array(lv.length); const acts = [];
    for (let f = 0; f < lv.length; f++) if (act[f]) acts.push(lv[f]);
    const target = pct(acts, 0.6);
    let cur = 0;
    const gains = new Float32Array(lv.length);
    const a = Math.exp(-1 / (2.0 / 0.01));
    for (let f = 0; f < lv.length; f++) {
      if (act[f]) {
        let s = 0, c = 0; for (let k = Math.max(0, f - w); k < Math.min(lv.length, f + w); k++) if (act[k]) { s += Math.pow(10, lv[k] / 10); c++; }
        const l = 10 * Math.log10(s / c + 1e-20);
        const want = clamp(target - l, -maxDb, maxDb);
        cur = a * cur + (1 - a) * want;
      }
      gains[f] = cur;
    }
    for (let i = 0; i < x.length; i++) {
      const fp = i / n - 0.5, f0 = Math.max(0, Math.min(gains.length - 1, Math.floor(fp))), f1 = Math.min(gains.length - 1, f0 + 1), t = clamp(fp - f0, 0, 1);
      x[i] *= fromDb(gains[f0] * (1 - t) + gains[f1] * t);
    }
  }

  /* ---------- compressor ---------- */
  function compress(x, sr, c, speechDb) {
    const thr = speechDb - c.below, knee = 6, aA = Math.exp(-1 / (c.attack / 1000 * sr)), aR = Math.exp(-1 / (c.release / 1000 * sr));
    let env = 0;
    for (let i = 0; i < x.length; i++) {
      const s = x[i] * x[i];
      env = s > env ? aA * env + (1 - aA) * s : aR * env + (1 - aR) * s;
      const l = 10 * Math.log10(env + 1e-20);
      const d = l - thr; let red = 0;
      if (d > knee / 2) red = d * (1 - 1 / c.ratio);
      else if (d > -knee / 2) red = (1 - 1 / c.ratio) * (d + knee / 2) ** 2 / (2 * knee);
      if (red > 0) x[i] *= fromDb(-red);
    }
  }

  /* ---------- downward expander (quiets what is left between words) ---------- */
  function expand(x, sr, depth) {
    if (!depth) return;
    const { act, n } = activity(x, sr);
    let g = 1; const floor = fromDb(-depth), up = 1 / (0.005 * sr), down = 1 / (0.12 * sr);
    for (let i = 0; i < x.length; i++) {
      const on = act[Math.min(act.length - 1, Math.floor(i / n))];
      g = on ? Math.min(1, g + up) : Math.max(floor, g - down * (1 - floor));
      x[i] *= g;
    }
  }

  /* ---------- look-ahead peak limiter ---------- */
  function limit(x, sr, ceilDb) {
    const ceil = fromDb(ceilDb), L = Math.round(0.005 * sr), rel = Math.exp(-1 / (0.08 * sr));
    const need = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); need[i] = a > ceil ? ceil / a : 1; }
    // sliding min over [i, i+L]
    const dqV = new Float32Array(L + 2), dqI = new Int32Array(L + 2); let h = 0, t = 0; const cap = L + 2;
    const m = need; // in place: m[i] only written after need[i+L] has been read
    const ring = new Float32Array(L + 1); let sum = 0;
    let g = 1;
    for (let j = 0; j < x.length + L; j++) {
      if (j < x.length) { const v = need[j]; while (t !== h && dqV[(t - 1 + cap) % cap] >= v) t = (t - 1 + cap) % cap; dqV[t] = v; dqI[t] = j; t = (t + 1) % cap; }
      const i = j - L; if (i < 0) continue;
      while (dqI[h] < i) h = (h + 1) % cap;
      const mi = dqV[h];
      sum += mi - ring[i % (L + 1)]; ring[i % (L + 1)] = mi;
      const avg = i >= L ? sum / (L + 1) : Math.min(mi, sum / (i + 1));
      g = avg < g ? avg : g * rel + avg * (1 - rel);
      m[i] = g;
    }
    for (let i = 0; i < x.length; i++) x[i] *= m[i];
  }

  /* ---------- whole chain ---------- */
  async function process(x, sr, opts, report) {
    const s = opts.settings, R0 = report || (() => {}), R = (m, p) => { if (opts.debug) opts.debug(m, y); R0(m, p); };
    let y;
    const stats = { before: { lufs: integratedLoudness(x, sr), dur: x.length / sr } };
    y = Float32Array.from(x);
    R('Cutting rumble', 0.02);
    if (opts.enhance) { runBiquad(biquad('hp', s.hpf, sr, 0, 0.7071), y); runBiquad(biquad('hp', s.hpf, sr, 0, 0.7071), y); }
    else runBiquad(biquad('hp', 60, sr, 0, 0.7071), y);
    await tick();
    if (opts.denoise) { R('Removing background noise', 0.05); y = await denoise(y, sr, s.nr, p => R('Removing background noise', 0.05 + p * 0.5)); }
    if (opts.trim) {
      R('Shortening long pauses', 0.6); await tick();
      const r = trimPauses(y, sr, opts.maxPause ?? s.maxPause, s.keepPause > (opts.maxPause ?? s.maxPause) ? (opts.maxPause ?? s.maxPause) * 0.7 : s.keepPause);
      y = r.y; stats.pausesCut = r.count; stats.secondsCut = r.removed;
    }
    if (opts.enhance) {
      R('Shaping the voice (EQ)', 0.68); await tick();
      for (const [type, f, gdb, q] of s.eq) runBiquad(biquad(type, f, sr, gdb, q), y);
      R('Taming harsh S sounds', 0.72); await tick(); deess(y, sr, s.deess, s.deessHz || 5500);
      R('Evening out loud and soft parts', 0.76); await tick(); level(y, sr, s.leveler);
      const sp = (() => { const { act } = activity(y, sr); const { lv } = frameLevels(y, sr, 10); const a = []; for (let f = 0; f < lv.length; f++) if (act[f]) a.push(Math.pow(10, lv[f] / 10)); return 10 * Math.log10(a.reduce((p, q) => p + q, 0) / a.length) + 4; })();
      R('Compressing', 0.82); await tick(); compress(y, sr, s.comp, sp);
    }
    if (opts.denoise) { R('Quieting the gaps', 0.86); await tick(); expand(y, sr, s.expander); }
    if (opts.noLoudness) { R('Done', 1); return { y, stats }; }   // long files: loudness is set over the whole file afterwards
    R('Setting podcast loudness', 0.9); await tick();
    // gain to target, limit, then check true peak; lower the limiter ceiling until both targets are met
    let ceil = TARGET_TP - 1.0, tp = 0;
    for (let pass = 0; pass < 6; pass++) {
      const g = fromDb(TARGET_LUFS - integratedLoudness(y, sr));
      for (let i = 0; i < y.length; i++) y[i] *= g;
      limit(y, sr, ceil);
      tp = truePeak(y);
      const l = integratedLoudness(y, sr);
      if (tp > TARGET_TP - 0.05) { ceil -= tp - TARGET_TP + 0.2; continue; }
      if (Math.abs(l - TARGET_LUFS) < 0.2) break;
    }
    if (tp > TARGET_TP) { const g = fromDb(TARGET_TP - 0.1 - tp); for (let i = 0; i < y.length; i++) y[i] *= g; tp = truePeak(y); }
    stats.after = { lufs: integratedLoudness(y, sr), tp, dur: y.length / sr };
    R('Done', 1);
    return { y, stats };
  }

  return { PRESETS, TARGET_LUFS, TARGET_TP, analyze, choosePreset, process, integratedLoudness, truePeak, loudnessBlocks, loudnessOf, limit, fromDb };
})();
if (typeof module !== 'undefined') module.exports = PodEngine;
