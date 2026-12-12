// Kaldi-style 80-bin log-mel fbank at 16 kHz (25 ms / 10 ms, povey window, pre-emphasis 0.97, 20-7600 Hz) for CAM++ speaker embeddings
const FB = (() => {
  const N = 512, mel = f => 1127 * Math.log(1 + f / 700), ml = mel(20), mh = mel(7600), d = (mh - ml) / 81;
  const bank = [];
  for (let m = 0; m < 80; m++) {
    const l = ml + m * d, c = l + d, r = c + d, row = []; let k0 = -1;
    for (let k = 0; k < N / 2; k++) { const f = mel(k * 16000 / N); if (f > l && f < r) { if (k0 < 0) k0 = k; row.push(f <= c ? (f - l) / (c - l) : (r - f) / (r - c)); } }
    bank.push({ k0, w: Float64Array.from(row) });
  }
  const win = new Float64Array(400); for (let i = 0; i < 400; i++) win[i] = Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * i / 399), 0.85);
  const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2); for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(-2 * Math.PI * i / N); sin[i] = Math.sin(-2 * Math.PI * i / N); }
  const rev = new Uint16Array(N); for (let i = 0, j = 0; i < N; i++) { rev[i] = j; let b = N >> 1; while (j & b) { j ^= b; b >>= 1; } j |= b; }
  const re = new Float64Array(N), im = new Float64Array(N), pw = new Float64Array(N / 2 + 1);
  function fft() {
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, st = N / s;
      for (let i = 0; i < N; i += s) for (let k = 0; k < h; k++) { const c = cos[k * st], sn = sin[k * st], a = i + k, b = a + h, tr = re[b] * c - im[b] * sn, ti = re[b] * sn + im[b] * c; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; } }
  }
  return function fbank(x) { // x: Float32Array 16 kHz in [-1,1]; returns {data: Float32Array(n*80), n} with mean removed
    const n = x.length < 400 ? 0 : 1 + Math.floor((x.length - 400) / 160), out = new Float32Array(n * 80), mean = new Float64Array(80);
    for (let t = 0; t < n; t++) {
      let mu = 0; for (let i = 0; i < 400; i++) mu += x[t * 160 + i]; mu /= 400;
      for (let i = 399; i >= 0; i--) { const v = x[t * 160 + i] - mu, p = i ? x[t * 160 + i - 1] - mu : v; re[i] = (v - 0.97 * p) * win[i]; im[i] = 0; }
      for (let i = 400; i < N; i++) { re[i] = 0; im[i] = 0; }
      fft(); for (let k = 0; k <= N / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
      for (let m = 0; m < 80; m++) { const b = bank[m]; let s = 0; for (let j = 0; j < b.w.length; j++) s += b.w[j] * pw[b.k0 + j]; const v = Math.log(Math.max(s, 1.1920929e-07)); out[t * 80 + m] = v; mean[m] += v; }
    }
    for (let m = 0; m < 80; m++) mean[m] /= Math.max(1, n);
    for (let t = 0; t < n; t++) for (let m = 0; m < 80; m++) out[t * 80 + m] -= mean[m];
    return { data: out, n };
  };
})();
if (typeof module !== 'undefined') module.exports = FB;
