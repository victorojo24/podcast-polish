/* CharisFolks Podcast Polish - highlight reel maker: in-browser speech-to-text, highlight picking, 9:16 video renderer */
const Reel = (() => {
  const ICONS = /*ICONS*/{};
  const IMG = /*IMAGES*/{};
  const W = 1080, H = 1920;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ease = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const back = t => { t = clamp(t, 0, 1); const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

  /* ---------------- speech to text (sherpa-onnx WebAssembly + silero VAD) ----------------
     best: NVIDIA NeMo Parakeet TDT 110M, int8 (CC BY 4.0). Far fewer wrong words, and it writes full stops, commas and capitals.
     small: zipformer GigaSpeech, for phones with little memory. */
  const ASR = { best: { part: 'best.part', n: 10, bytes: 137134275, mb: 105, js: 'sherpa-onnx-wasm-main-vad-asr-best.js', type: 'nemo_transducer' }, small: { part: 'model.part', n: 6, bytes: 73786098, mb: 74, js: 'sherpa-onnx-wasm-main-vad-asr.js', type: 'transducer' } };
  const WORKER = `
  let ready = null;
  async function boot(base, A) {
    const parts = [];
    let got = 0;
    for (let i = 0; i < A.n; i++) {
      const r = await fetch(base + 'asr/' + A.part + i + '.wasm');
      if (!r.ok) throw new Error('model part ' + i + ' ' + r.status);
      let b = new Uint8Array(await r.arrayBuffer()); if (b[0] === 31 && b[1] === 139) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());   // the accurate model's pieces are gzipped
      parts.push(b); got += b.length;
      postMessage({ type: 'load', p: got / A.bytes });
    }
    let data = new Uint8Array(got), o = 0; while (parts.length) { const b = parts.shift(); data.set(b, o); o += b.length; }
    importScripts(base + 'asr/sherpa-onnx-asr.js', base + 'asr/sherpa-onnx-vad.js');
    await new Promise((res, rej) => {
      self.Module = {
        locateFile: p => base + 'asr/' + p,
        getPreloadedPackage: () => { const d = data.buffer; data = null; return d; },
        onRuntimeInitialized: res, onAbort: rej, print: () => {}, printErr: () => {}
      };
      importScripts(base + 'asr/' + A.js);
    });
    const M = self.Module;
    const vad = createVad(M, { sileroVad: { model: './silero_vad.onnx', threshold: 0.5, minSilenceDuration: 0.45, minSpeechDuration: 0.25, maxSpeechDuration: 15, windowSize: 512 },
      tenVad: { model: '', threshold: 0.5, minSilenceDuration: 0.5, minSpeechDuration: 0.25, maxSpeechDuration: 20, windowSize: 256 },
      sampleRate: 16000, numThreads: 1, provider: 'cpu', debug: 0, bufferSizeInSeconds: 60 });
    const rec = new OfflineRecognizer({ modelConfig: { debug: 0, tokens: './tokens.txt', modelType: A.type,
      transducer: { encoder: './transducer-encoder.onnx', decoder: './transducer-decoder.onnx', joiner: './transducer-joiner.onnx' } } }, M);
    return { vad, rec };
  }
  // speech between short pauses is read together, up to 20 s at a time: the words around it help the model hear a word right
  let buf = new Float32Array(0), base0 = 0, spans = [], group = [];
  onmessage = async e => {
    try {
      if (!ready) ready = boot(e.data.base, e.data.asr);
      const { vad, rec } = await ready, R = 16000;
      postMessage({ type: 'ready' });
      const x = e.data.samples, segs = [], keep = buf.subarray(Math.max(0, buf.length - R * 60)), b2 = new Float32Array(keep.length + x.length);
      base0 += buf.length - keep.length; b2.set(keep); b2.set(x, keep.length); buf = b2;
      const read = () => {
        if (!group.length) return; const g = group; group = []; const a = Math.max(base0, g[0][0] - 3200), z = Math.min(base0 + buf.length, g[g.length - 1][1] + 3200);
        const st = rec.createStream(); st.acceptWaveform(R, buf.slice(a - base0, z - base0)); rec.decode(st); const r = rec.getResult(st); st.free();
        segs.push({ start: a / R, end: z / R, vad: g.map(v => [v[0] / R, v[1] / R]), tokens: r.tokens || [], ts: r.timestamps || [] });
      };
      const take = () => { while (!vad.isEmpty()) { const s = vad.front(); vad.pop(); const v = [s.start, s.start + s.samples.length]; if (group.length && (v[1] - group[0][0] > R * 20 || v[0] - group[group.length - 1][1] > R * 1.5)) read(); group.push(v); } };
      for (let i = 0; i < x.length; i += 512) {
        vad.acceptWaveform(x.subarray(i, i + 512)); take();
        if (i % (16000 * 10) < 512) postMessage({ type: 'asr', p: i / x.length });
      }
      if (e.data.final === false) { postMessage({ type: 'part', segs }); return; }   // more pieces of a long recording follow
      vad.flush(); take(); read(); vad.reset();
      postMessage({ type: 'done', segs });
    } catch (err) { postMessage({ type: 'error', message: String(err && err.message || err) }); }
  };`;
  let worker = null;
  function base() { return location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, ''); }
  async function to16k(x, sr) {
    if (sr === 16000) return x;
    const n = Math.ceil(x.length * 16000 / sr), ctx = new OfflineAudioContext(1, n, 16000);
    const b = ctx.createBuffer(1, x.length, sr); b.copyToChannel(x, 0);
    const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start();
    return (await ctx.startRendering()).getChannelData(0);
  }
  async function transcribe(x, sr, progress, kind = 'best') {
    if (kind !== 'small') { try { return await listen(x, sr, progress, ASR.best); } catch (e) { console.error(e); progress('The accurate speech model could not run here, trying the small one', 0); } }
    return listen(x, sr, progress, ASR.small);
  }
  async function listen(x, sr, progress, asr) {
    // a long recording (x.read) goes to the speech model five minutes at a time, so memory stays small
    const long = !!x.read, B = sr * 300, n = long ? Math.max(1, Math.ceil(x.length / B)) : 1;
    if (!worker) worker = new Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })));
    return new Promise((res, rej) => {
      let i = 0; const segs = [];
      const send = async () => {
        try {
          const s16 = long ? await to16k(await x.read(i * B, Math.min(x.length, (i + 1) * B)), sr) : await to16k(x, sr), copy = Float32Array.from(s16);
          worker.postMessage({ base: base(), asr, samples: copy, final: i === n - 1 }, [copy.buffer]);
        } catch (err) { rej(err); }
      };
      worker.onmessage = e => {
        const m = e.data;
        if (m.type === 'load') progress('Loading the speech model (one time, about ' + asr.mb + ' MB)', m.p * 0.3);
        else if (m.type === 'ready') progress('Writing down every word', 0.3 + i / n * 0.7);
        else if (m.type === 'asr') progress('Writing down every word', 0.3 + (i + m.p) / n * 0.7);
        else if (m.type === 'part') { segs.push(...m.segs); i++; send(); }
        else if (m.type === 'done') { segs.push(...m.segs); worker.terminate(); worker = null; res(toWords(segs)); }   // frees the model's memory (hundreds of MB) for the rest of the work
        else if (m.type === 'error') { worker.terminate(); worker = null; rej(new Error(m.message)); }
      };
      worker.onerror = e => { rej(new Error(e.message || 'worker failed')); };
      send();
    });
  }
  /* ---------------- telling voices apart (CAM++ speaker embeddings in onnxruntime-web) ---------------- */
  const FBANK_SRC = /*FBANK*/'';
  const SPK_PARTS = 3, SPK_BYTES = 29596979;
  const spkWorkerSrc = b => `import * as ort from '${b}spk/ort.bundle.min.js';
${FBANK_SRC}
  let sess = null;
  async function boot() {
    ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = '${b}spk/';
    const parts = []; let got = 0;
    for (let i = 0; i < ${SPK_PARTS}; i++) {
      const r = await fetch('${b}spk/voice.part' + i + '.wasm'); if (!r.ok) throw new Error('voice model part ' + i + ' ' + r.status);
      const u = new Uint8Array(await r.arrayBuffer()); parts.push(u); got += u.length; postMessage({ type: 'load', p: got / ${SPK_BYTES} });
    }
    const m = new Uint8Array(got); let o = 0; for (const u of parts) { m.set(u, o); o += u.length; }
    sess = await ort.InferenceSession.create(m, { executionProviders: ['wasm'] });
  }
  onmessage = async e => {
    try {
      if (!sess) await boot();
      const { x, pieces } = e.data, out = new Float32Array(pieces.length * 512);
      for (let i = 0; i < pieces.length; i++) {
        const f = FB(x.subarray(Math.floor(pieces[i][0] * 16000), Math.floor(pieces[i][1] * 16000)));
        if (f.n >= 20) { const r = await sess.run({ x: new ort.Tensor('float32', f.data, [1, f.n, 80]) }); out.set(r.embedding.data, i * 512); }
        if (i % 10 === 0) postMessage({ type: 'emb', p: i / pieces.length });
      }
      postMessage({ type: 'done', emb: out }, [out.buffer]);
    } catch (err) { postMessage({ type: 'error', message: String(err && err.message || err) }); }
  };`;
  let spkWorker = null;
  function embed(s16, pieces, progress) {
    if (!spkWorker) spkWorker = new Worker(URL.createObjectURL(new Blob([spkWorkerSrc(base())], { type: 'text/javascript' })), { type: 'module' });
    return new Promise((res, rej) => {
      spkWorker.onmessage = e => {
        const m = e.data;
        if (m.type === 'load') progress('Loading the voice model (one time, about 30 MB)', m.p * 0.3);
        else if (m.type === 'emb') progress('Listening to each voice', 0.3 + m.p * 0.7);
        else if (m.type === 'done') res(m.emb);
        else if (m.type === 'error') { spkWorker.terminate(); spkWorker = null; rej(new Error(m.message)); }
      };
      spkWorker.onerror = e => { spkWorker = null; rej(new Error(e.message || 'voice worker failed')); };
      spkWorker.postMessage({ x: s16, pieces });
    });
  }
  // average-linkage clustering on cosine similarity, down to K groups
  function agglo(E, idx, K) {
    const n = idx.length, S = new Float32Array(n * n), size = new Float64Array(n).fill(1), on = new Uint8Array(n).fill(1), grp = idx.map((_, i) => i);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { let s = 0; const a = idx[i] * 512, b = idx[j] * 512; for (let k = 0; k < 512; k++) s += E[a + k] * E[b + k]; S[i * n + j] = S[j * n + i] = s; }
    for (let left = n; left > K; left--) {
      let bs = -9, bi = 0, bj = 0;
      for (let i = 0; i < n; i++) if (on[i]) for (let j = i + 1; j < n; j++) if (on[j] && S[i * n + j] > bs) { bs = S[i * n + j]; bi = i; bj = j; }
      for (let k = 0; k < n; k++) if (on[k] && k !== bi && k !== bj) { const v = (size[bi] * S[bi * n + k] + size[bj] * S[bj * n + k]) / (size[bi] + size[bj]); S[bi * n + k] = S[k * n + bi] = v; }
      size[bi] += size[bj]; on[bj] = 0; for (let k = 0; k < n; k++) if (grp[k] === bj) grp[k] = bi;
    }
    return grp;
  }
  async function voices(T, x, sr, K, progress) {
    const s16 = await to16k(x, sr), len = s16.length / 16000, pieces = [];
    for (const g of T.segs) {
      const d = g.end - g.start, m = Math.max(1, Math.round(d / 1.5));
      for (let k = 0; k < m; k++) {
        let a = g.start + k * d / m, b = g.start + (k + 1) * d / m;
        if (b - a < 1) { const c = (a + b) / 2; a = Math.max(0, c - 0.5); b = Math.min(len, c + 0.5); }
        pieces.push({ s: a, e: b, gs: g.start, ge: g.end });
      }
    }
    const E = await embed(Float32Array.from(s16), pieces.map(p => [p.s, p.e]), progress), ok = [];
    pieces.forEach((p, i) => { let n = 0; for (let k = 0; k < 512; k++) n += E[i * 512 + k] ** 2; n = Math.sqrt(n); if (n > 0) { for (let k = 0; k < 512; k++) E[i * 512 + k] /= n; ok.push(i); } });
    const step = Math.max(1, ok.length / 500), sub = []; for (let i = 0; i < ok.length; i += step) sub.push(ok[Math.floor(i)]);
    const grp = agglo(E, sub, Math.min(K, sub.length));
    const cent = {}; sub.forEach((p, i) => { const c = cent[grp[i]] ||= new Float64Array(512); for (let k = 0; k < 512; k++) c[k] += E[p * 512 + k]; });
    let C = Object.values(cent);
    const assign = () => { const lab = new Int32Array(pieces.length).fill(-1); for (const p of ok) { let bs = -9; C.forEach((c, j) => { let s = 0; for (let k = 0; k < 512; k++) s += c[k] * E[p * 512 + k]; s /= Math.hypot(...c) || 1; if (s > bs) { bs = s; lab[p] = j; } }); } return lab; };
    let lab = assign();
    // a voice with under 4% of the talk is a stray sound, not a person
    const tot = ok.reduce((a, p) => a + pieces[p].e - pieces[p].s, 0), share = C.map((_, j) => ok.filter(p => lab[p] === j).reduce((a, p) => a + pieces[p].e - pieces[p].s, 0) / tot);
    C = C.filter((_, j) => share[j] >= 0.04); lab = assign();
    const sh = C.map((_, j) => ok.filter(p => lab[p] === j).reduce((a, p) => a + pieces[p].e - pieces[p].s, 0) / tot), order = sh.map((v, j) => j).sort((a, b) => sh[b] - sh[a]);
    const rank = []; order.forEach((j, r) => rank[j] = r);
    const out = pieces.map((p, i) => ({ s: p.s, e: p.e, v: lab[i] < 0 ? -1 : rank[lab[i]] }));
    const vs = order.map((j, r) => {
      const mine = out.filter(p => p.v === r); let best = mine[0];
      for (const p of mine) if (out.filter(q => q.s >= p.s - 3 && q.e <= p.e + 3 && q.v === r).length > out.filter(q => q.s >= best.s - 3 && q.e <= best.e + 3 && q.v === r).length) best = p;
      return { share: sh[j], hear: best ? [Math.max(0, best.s - 2), Math.min(len, best.e + 2)] : [0, 3] };
    });
    return { pieces: out, voices: vs };
  }
  function voiceAt(V, t) {
    let best = null, bd = 9;
    for (const p of V.pieces) { if (p.v < 0) continue; const d = t < p.s ? p.s - t : t > p.e ? t - p.e : 0; if (d < bd) { bd = d; best = p; } if (d === 0) break; }
    return best ? best.v : 0;
  }

  // names and phrases the speech models keep hearing wrong in Victor's teaching
  const HEARD = [['Joshua one verse', 'JUST SHOW ONE VERSE|JUST SHOW VERSE'], ['charisfolks.org', 'TARISFOLK ORG|TARISFOLKS ORG|CARISFOLK ORG|CARISFOLKS ORG|CHARISFOLK ORG|CHARISFOLKS ORG|CARIS FOLKS ORG|CARIS FOLK ORG'], ['Your Quiet Time with God', 'YO QUIET AND WITH GOD'], ['CharisFolks', 'CARIS FOLK FOLKS|CARISFOLK FOLKS|CARISFOLKS FOLKS|KARIS FOR FOLKS|KARIS FOLK FOLKS|CARISFOLK|CARISFOLKS|CARIS FOLKS|KARIS FOLKS|KARISFOLKS|CARRIS FOLKS|CHARIS FOLKS|CARRIS FOR FOLKS|CARIS FOR FOLKS|CARIS FOLK|CHARISFOLK|CHARIS FOLK|CHARISMA FOLKS|KHARIS FOLKS|CAREERS FOLKS'], ['Victor Ojo', 'VICTORIA JOE|VICTORIA JO|VICTORY JO|VICTORY JOE|VICTORY JU|VICTORY OJO|VICTOR JO|VICTOR JOE|VICTOR JEW|VICTOR JU|VICTOR OJO|VICTOR O JO'], ['Spirit-filled', 'SPIRIT FIELD|SPIRITFIELD|SPEEDFIELD|SPIRIT FILLED'], ['self-paced', 'SELF BASED|SELF PLACED'], ["Jesus' name", 'JESUS NAME'], ['memory verse', 'MEMORY OF US'], ['the truth and the life', 'THE TRUTH AND THE LIE'], ['let us pray, Father', 'LET US BE FATTER|LET US PREATTER|LET US BREAK FURTHER'], ['with illumination', 'WITH ELIMINATION'], ['most holy faith', 'MOST SOUL OF FAITH|MOST SOUL FAITH'], ['who knew no sin', 'WITH NEW NOT SIN|WITH NEW NO SIN|WHO NEW NO SIN']].flatMap(([right, w]) => w.split('|').map(wrong => ({ wrong, right })));
  // w: the word in capitals, used to match; d: the word as it is written on screen
  const bareUp = t => t.toUpperCase().replace(/[^A-Z0-9'&-]/g, '').replace(/^[-']+|[-']+$/g, '');
  function toWords(chunks) {
    let words = []; const segs = [];
    for (const c of chunks) {
      const caps = !c.tokens.some(t => /[a-z]/.test(t));   // the small model writes capitals only
      const V = c.vad.map(v => ({ start: v[0], end: v[1], ws: [] })); let cur = null;
      c.tokens.forEach((tk, i) => {
        const t = c.start + (c.ts[i] ?? 0);
        if (!cur || tk.startsWith(' ') || tk.startsWith('▁')) { cur = { d: tk.replace(/^[ ▁]/, ''), s: t }; let k = 0; while (k + 1 < V.length && V[k + 1].start - 0.15 <= t) k++; cur.v = V[k]; V[k].ws.push(cur); } else cur.d += tk;
      });
      for (const v of V) { segs.push(v); for (const w of v.ws) { w.w = bareUp(w.d); if (w.w) words.push({ w: w.w, d: caps ? undefined : w.d, s: w.s, e: 0, seg: v.start, segEnd: v.end }); else if (words.length && words[words.length - 1].d) words[words.length - 1].d += w.d; } }
    }
    for (let i = 0; i < words.length; i++) { const w = words[i], nx = words[i + 1]; w.e = nx && nx.s - w.s < 1.2 ? nx.s : Math.min(Math.max(w.segEnd, w.s + 0.2), w.s + 0.6); }
    words = applyFixes(words, HEARD);
    words.forEach((w, i) => { if (i && w.d && /[.?!]$/.test(words[i - 1].d || '')) w.d = w.d.charAt(0).toUpperCase() + w.d.slice(1); });
    const say = segs.map(v => { const ws = words.filter(w => w.seg === v.start); return { start: v.start, end: v.end, text: ws.map(w => w.w).join(' '), say: ws.map(w => w.d || w.w).join(' ') }; });
    return { segs: say, words };
  }

  /* ---------------- illustrations: concept words -> icon ---------------- */
  const KEYS = {
    cross: 'cross crucified calvary salvation saved save sin sins forgive forgiven forgiveness redeem redemption blood',
    church: 'church congregation fellowship ministry',
    'book-open': 'bible scripture scriptures book read reading study verse gospel word',
    heart: 'love loves loved loving heart compassion',
    'hand-heart': 'grace mercy kindness serve service generous',
    flame: 'spirit holy fire passion revival pentecost',
    droplets: 'baptism baptized water wash cleanse',
    sun: 'light glory shine bright',
    sunrise: 'new beginning morning hope begin start',
    crown: 'king kingdom reign lord majesty authority throne',
    sprout: 'grow growing growth seed plant mature fruit',
    mountain: 'mountain mountains challenge obstacle impossible',
    key: 'key secret unlock access',
    anchor: 'anchor steadfast stable firm foundation solid',
    shield: 'protect protection armor safe defend',
    gift: 'gift gifts blessing blessed bless',
    clock: 'time daily habit habits day days minutes hours',
    users: 'people together family friends mentor mentors others folks youths teens community',
    globe: 'world nations everyone evangelism mission missions',
    lightbulb: 'idea understand understanding wisdom learn learning know knowledge truth clarify',
    mic: 'podcast episode episodes',
    bird: 'dove peace',
    footprints: 'walk walking follow following steps journey disciple discipleship',
    compass: 'direction guide guidance track lost',
    'door-open': 'door welcome enter opportunity invite',
    'lock-open': 'free freedom deliver deliverance chains bondage',
    sparkles: 'miracle miracles supernatural amazing wonder power',
    wheat: 'harvest bread provision provide',
    grape: 'vine abide abiding branches branch',
    scroll: 'law covenant prophet prophecy testament',
    calendar: 'week weeks series schedule',
    trophy: 'victory win overcome champion success',
    target: 'goal focus aim purpose',
    house: 'home house household',
    handshake: 'relationship relationships friendship partner commit commitment',
    ear: 'listen hear hearing',
    eye: 'see vision behold',
    brain: 'mind think thoughts renew mindset',
    smile: 'joy happy rejoice glad',
    hourglass: 'wait patience patient season',
    scale: 'justice righteous righteousness judge',
    sword: 'fight battle warfare enemy devil',
    'graduation-cap': 'academy course courses training leadership class lesson lessons',
    'notebook-pen': 'notes write journal pdf workbook manual',
    tent: 'presence tabernacle dwell',
    leaf: 'life alive fresh',
    'message-circle': 'pray prayer prayers ask question questions'
  };
  const WORD2ICON = {};
  for (const [k, v] of Object.entries(KEYS)) for (const w of v.split(' ')) WORD2ICON[w.toUpperCase()] = k;
  function iconsFor(words, start, end, fallback) {
    const out = [{ t: start, icon: fallback }]; let last = start - 10;
    for (const w of words) {
      if (w.s < start || w.s > end) continue;
      const ic = WORD2ICON[w.w.replace(/[^A-Z']/g, '')];
      if (ic && w.s - last > 2.5 && ic !== out[out.length - 1].icon) { out.push({ t: w.s, icon: ic }); last = w.s; }
    }
    return out;
  }

  /* ---------------- highlight picking ---------------- */
  const FILLER = new Set(['UM', 'UH', 'ERM', 'HMM', 'MM', 'AH']);
  function lenRange(len) { return len ? [Math.round(len * 0.75), Math.round(len * 1.12)] : [25, 55]; }
  /* ---- picking reel moments on the device: scores every possible clip the way an editor would ----
     strong first line, one complete thought, speaks to the listener, quotable, spiritually rich,
     not housekeeping, not the intro or outro, spread through the episode; then writes a short title. */
  const SW = s => new Set(s.split(' '));
  const SPIRIT = SW('GOD GOD\'S LORD JESUS CHRIST CHRIST\'S SPIRIT HOLY GHOST FATHER SON LOVE LOVES GRACE FAITH PRAY PRAYER PRAYING WORD KINGDOM RIGHTEOUSNESS RIGHTEOUS SALVATION SAVED REDEMPTION REDEEMED CROSS LIFE POWER GLORY TRUTH HEART HEARTS BELIEVE BELIEVER BELIEVERS FORGIVE FORGIVEN FORGIVENESS PEACE JOY HOPE LIGHT WISDOM REVELATION CREATION CREATURE BLESS BLESSED BLESSING HEAL HEALING WORSHIP PRAISE HEAVEN ETERNAL SIN SINS MERCY FAITHFUL CALLING PURPOSE GOSPEL CHURCH SCRIPTURE BIBLE ANOINTING FELLOWSHIP INTIMATELY INTIMACY RECONCILED RECONCILIATION RESURRECTION SAVIOUR SAVIOR AMEN HALLELUJAH');
  const PUNCH = SW('NEVER ALWAYS EVERY EVERYTHING ONLY MUST NEED SECRET KEY TRUTH REALLY EXACTLY PERFECTLY REMEMBER IMPORTANT FOUNDATION CHANGE TRANSFORM FREEDOM FREE IDENTITY WHO REAL NOTHING ALL FIRST');
  const HOUSE = SW('EPISODE EPISODES SERIES COURSE MANUAL WEEK WEEKS SUBSCRIBE LINK DESCRIPTION MENTORS MENTOR MATERIAL MATERIALS AVAILABLE DOT ORG COM NOTEBOOK TRANSLATION VERSION RECOMMEND RECOMMENDED WELCOME HELLO SHARE FOLLOW COMMENT SPONSOR DOWNLOAD APP WEBSITE SIGN REGISTER OUTLINE ROADMAP CLASS ASSIGNMENT ASSIGNMENTS PODCAST SPOTIFY YOUTUBE INSTAGRAM');
  const WEAKSTART = SW('AND SO BUT UM UH AH ERM OR BECAUSE WHICH THAT THEN ALSO YEAH RIGHT OKAY OK IT HE SHE THEY THIS THESE THOSE WHERE WHEN AS TO OF IN ON FOR WITH THE A AN IS WAS ARE');
  const WEAKEND = SW('AND THE A AN OF TO IS WAS ARE THAT WITH FOR IN ON BUT SO OR BECAUSE UM UH AH AS YOUR MY OUR THIS WHICH WHO IF THAN');
  const HSTOP = SW('THE A AN AND OR BUT SO OF TO IN ON FOR WITH AT BY FROM IS ARE WAS WERE BE BEEN IT THIS THAT THESE THOSE I YOU HE SHE WE THEY ME HIM HER US THEM MY YOUR HIS OUR THEIR UM UH AH ALSO JUST REALLY GOING GONNA TO WILL WOULD CAN COULD DO DOES HAVE HAS HAD NOT NO YES ALL WHAT WHICH WHO AS IF THEN THERE HERE ABOUT INTO OUT UP KNOW LIKE GET GOT ONE');
  const HOOKS = [/^HERE('S| IS)\b/, /^I WANT YOU\b/, /^(WHAT|WHY|HOW) (IS|ARE|DO|DOES|CAN|WOULD|IF|HAPPENS)\b/, /^(WHY|DO YOU|HAVE YOU|DID YOU|ARE YOU|IS IT)\b/, /^(THE TRUTH|THE SECRET|THE KEY|THE PROBLEM|THE REASON)\b/, /^(LET ME|LISTEN|IMAGINE|THINK ABOUT|REMEMBER)\b/, /^(FIRST|SECOND|SECONDLY|THIRD|FOURTH|FINALLY|NUMBER)\b/, /^(YOU (CAN|NEED|MUST|WILL|SHOULD|HAVE TO|ARE NOT|DON'T HAVE)|GOD (IS|HAS|WANTS|LOVES)|JESUS (IS|SAID|CAME|DIED)|THE HOLY SPIRIT)\b/, /\bI WANT YOU TO\b/, /^AS (WE )?BEGIN\b/];
  const IMPER = /^(DO|KEEP|SHOW|ASK|PRAY|READ|START|TRY|STAY|LET|DON'T|HSTOP|TAKE|GIVE|BELIEVE|REMEMBER|GO|COME|SPEND|WRITE|MEMORIZE|OPEN|SEEK|TRUST)\b/;
  function heuristicHighlights(T, n = 3, len = 0) {
    const [lo, hi] = lenRange(len), segs = T.segs.filter(s => s.text && s.end > s.start), W = T.words;
    if (!segs.length) return [];
    const total = segs[segs.length - 1].end;
    // how central each word is to the whole episode (frequent content words = the episode's message)
    const df = {}; for (const w of W) if (!HSTOP.has(w.w) && w.w.length > 2) df[w.w] = (df[w.w] || 0) + 1;
    const top = Object.entries(df).sort((a, b) => b[1] - a[1]).slice(0, 25), topSet = new Map(top.map(([k, v], i) => [k, 1 - i / 30]));
    const segWords = segs.map(s => W.filter(w => w.s >= s.start - 0.01 && w.s < s.end));
    const words = (i, j) => { const o = []; for (let k = i; k <= j; k++) o.push(...segWords[k]); return o; };
    const cands = [];
    for (let i = 0; i < segs.length; i++) {
      const gapBefore = i ? segs[i].start - segs[i - 1].end : 2;
      for (let j = i; j < segs.length; j++) {
        const s = segs[i].start, e = segs[j].end, d = e - s;
        if (d > hi * 1.08) break; if (d < lo * 0.8) continue;
        const ws = words(i, j).map(w => w.w); if (ws.length < d * 1.2) continue;
        const gapAfter = j < segs.length - 1 ? segs[j + 1].start - e : 2;
        const firstText = ws.filter(w => !FILLER.has(w)).slice(0, 12).join(' ');
        const last = ws[ws.length - 1];
        let sc = 0; const why = [];
        // a clean start and a clean end
        sc += Math.min(gapBefore, 2.5) * 2.4 + Math.min(gapAfter, 2) * 2;
        sc -= ws.slice(0, 15).filter(w => HOUSE.has(w)).length * 2;
        if (WEAKSTART.has(ws[0]) || WEAKSTART.has(firstText.split(' ')[0]) || /^YOU KNOW\b/.test(firstText)) sc -= 3;
        if (HOOKS.some(r => r.test(firstText))) { sc += 4; why.push('opens with a strong first line'); }
        if (WEAKEND.has(last)) sc -= 3;
        // what is said
        const N = ws.length, cnt = set => ws.filter(w => set.has(w)).length;
        const spirit = cnt(SPIRIT) / N, punch = cnt(PUNCH) / N, house = cnt(HOUSE) / N, fill = ws.filter(w => FILLER.has(w)).length / N;
        const you = ws.filter(w => w === 'YOU' || w === 'YOUR' || w === "YOU'RE" || w === 'YOURSELF').length / N;
        sc += spirit * 40 + punch * 25 + Math.min(you, 0.08) * 40 - house * 70 - fill * 40;
        if (spirit > 0.08) why.push('rich in what God has done');
        if (you > 0.04) why.push('speaks straight to the listener');
        const verse = ws.filter(w => w === 'VERSE' || w === 'VERSES').length; if (verse) { sc += Math.min(verse, 2) * 1.5; why.push('quotes Scripture'); }
        const imp = segs.slice(i, j + 1).filter(g => IMPER.test(g.text.replace(/^(UM|UH|AH|AND|SO) /, ''))).length; if (imp) { sc += Math.min(imp, 3) * 1.5; why.push('gives a clear step to take'); }
        // repeated phrases (parallelism makes a moment quotable)
        const bi = {}; let rep = 0; for (let k = 0; k + 1 < N; k++) { if (HSTOP.has(ws[k]) && HSTOP.has(ws[k + 1])) continue; const b = ws[k] + ' ' + ws[k + 1]; bi[b] = (bi[b] || 0) + 1; if (bi[b] === 2) rep++; }
        sc += Math.min(rep, 4) * 1.2;
        let cen = 0; for (const w of ws) cen += topSet.get(w) || 0; sc += cen / N * 12;
        const wpm = N / d * 60; if (wpm < 95 || wpm > 200) sc -= 3;
        if (s < 45 || e > total - 25) sc -= 8;                       // intro and outro
        const fit = len ? -Math.abs(d - len) / len * 6 : 0; sc += fit;
        cands.push({ start: s, end: e, score: sc, why, i, j });
      }
    }
    cands.sort((a, b) => b.score - a.score);
    const pick = [];
    for (const c of cands) {
      if (pick.every(p => c.end + 20 < p.start || c.start > p.end + 20)) pick.push(c);
      if (pick.length >= n) break;
    }
    return pick.sort((a, b) => a.start - b.start).map(c => ({ start: c.start, end: c.end, hook: titleFor(words(c.i, c.j)), why: whyText(c.why) }));
  }
  function whyText(r) { const u = [...new Set(r)].slice(0, 3); return u.length ? u[0][0].toUpperCase() + u.join(', ').slice(1) + '.' : 'A complete thought with clean pauses around it.'; }
  // the on-screen title: the most quotable 3 to 7 word phrase in the first part of the clip
  const BOUND = SW('AND BUT THAT WHICH BECAUSE SO AS WHEN IF THEN IS WAS ARE SAID SAYS');
  function titleFor(ws) {
    const kept = ws.filter((w, k) => !FILLER.has(w.w) && !(w.w === 'YOU' && ws[k + 1] && ws[k + 1].w === 'KNOW') && !(w.w === 'KNOW' && k && ws[k - 1].w === 'YOU')), t = kept.map(w => w.w), half = Math.max(12, Math.floor(t.length * 0.6));
    const segStart = kept.map((w, k) => !k || w.seg !== kept[k - 1].seg), segEnd = kept.map((w, k) => k === kept.length - 1 || w.seg !== kept[k + 1].seg);
    let best = null, bv = -1e9;
    for (let a = 0; a < Math.min(half, t.length); a++) for (let L = 3; L <= 7 && a + L <= t.length; L++) {
      const p = t.slice(a, a + L);
      if (WEAKSTART.has(p[0]) && p[0] !== 'YOU' || WEAKEND.has(p[L - 1]) || HSTOP.has(p[L - 1]) && p[L - 1] !== 'YOU') continue;
      let v = 0; for (const w of p) v += SPIRIT.has(w) ? 3 : PUNCH.has(w) ? 2 : HOUSE.has(w) ? -4 : HSTOP.has(w) ? 0 : 1;
      v += (L >= 4 && L <= 6 ? 1.5 : 0) - a * 0.04 + (/^(YOU|GOD|JESUS|HE|THE)$/.test(p[0]) ? 0.5 : 0);
      if (new Set(p.filter(w => !HSTOP.has(w))).size < p.filter(w => !HSTOP.has(w)).length) v -= 4;
      v += (segStart[a] || BOUND.has(t[a - 1]) ? 2.5 : -1.5) + (segEnd[a + L - 1] || BOUND.has(t[a + L]) ? 2 : -1) + (IMPER.test(p[0]) ? 2 : 0);
      if (v > bv) { bv = v; best = p; }
    }
    if (!best) return '';
    const s = best.join(' ').toLowerCase().replace(/\b(god|jesus|christ|lord|holy spirit|holy ghost|father|bible)\b/g, m => m.replace(/\b\w/g, c => c.toUpperCase())).replace(/\bi\b/g, 'I');
    return s[0].toUpperCase() + s.slice(1);
  }
  const fmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  async function claudeHighlights(sample, T, kind, len = 0, people = [], o = {}) {
    const fixed = o.fixed && o.fixed.length ? o.fixed : null, gl = (o.glossary || []).map(g => g.right).filter(Boolean);
    const [lo, hi] = lenRange(len), who = people.length > 1 ? ` The speakers are ${people[0]} (host) and ${people.slice(1).join(', ')} (guest${people.length > 2 ? 's' : ''}).` : '';
    const lines = T.segs.map(s => `[${s.start.toFixed(1)}-${s.end.toFixed(1)}] ${s.say || s.text}`).join('\n');
    const prompt = `You are a social media editor for CharisFolks, a Christian ministry. Its host is Victor Ojo.${who} This is ${kind === 'academy' ? 'a Bible course lesson from the CharisFolks Academy' : 'an episode of The Charis Folks Podcast'}.
Below is an automatic transcript with start and end times in seconds. Some words are misheard.

${fixed ? `The editor has chosen these exact moments (in seconds): ${fixed.map(f => f[0].toFixed(1) + '-' + f[1].toFixed(1)).join(', ')}. Return one highlight for each, in this order, with exactly these start and end times, and write its hook, beats, big words and fixes.` : `Pick the 3 best moments for ${lo} to ${hi} second Instagram Reels that give people a foretaste and make them want the full ${kind === 'academy' ? 'course' : 'episode'}. Good moments open with a strong first sentence, hold one complete thought, and are quotable, surprising or spiritually moving. Avoid greetings, housekeeping and sponsor talk.`}${gl.length ? ` Always spell these names and terms exactly like this: ${gl.join(', ')}.` : ''}
${fixed ? '' : 'Each start must be the start time of a transcript line and each end the end time of a transcript line.'}

Answer with JSON only, in this shape:
{"highlights":[{"start":0,"end":0,"hook":"on-screen title, at most 7 words","why":"one short sentence",
  "beats":[{"t":0,"kind":"card","a":"","b":""}],"big":[{"t":0,"word":""}]}],
 "fixes":[{"wrong":"EXACT MISHEARD WORDS FROM THE TRANSCRIPT","right":"Corrected Words"}],
 "icons":[{"t":0,"icon":"name"}]}
"fixes": misheard names, ministry words and Bible terms inside the 3 moments (for example the name CharisFolks or Victor Ojo). Keep each one short.
"beats": for each moment, a motion-graphics storyboard: one beat every 3 to 6 seconds, timed to when the idea is said (t in seconds, inside the moment), each showing what is being said at that moment. Mix the kinds, and prefer number, tiles and compare whenever numbers or lists are spoken:
  card: a = tiny label (2-3 words, like KEY IDEA or THE PROBLEM), b = the idea in 2 to 5 words
  tags: a = one icon name from the list below, b = one or two short labels, comma separated (2-3 words each)
  number: a = a number or short value (3, 40 DAYS, #1), b = what it counts (1-3 words)
  tiles: a = 2 or 3 items "value label; value label; value label"
  compare: a = 2 or 3 items "number label; number label", b = a short verdict
  verse: a = a Bible reference like JOHN 15:5, b = the words of the verse that are said (at most 12 words)
  scene: a full illustrated picture that shows the idea. a = one scene name from: ${SCENES.join(', ')}; b = a caption of 1 to 4 words. Use a scene for about a third of the beats, wherever a picture says it better than words (for example storm for fear, chains for freedom, seed for growth, door for opportunity, path for purpose, cross for salvation)
"big": for each moment, 4 to 8 single words to blow up on screen at the time they are said: the punchline word of a sentence, a number, or a name. Use the exact transcript word and its time.
"icons": for each moment, 4 to 8 times where a picture would match what is being said, using only these names: ${Object.keys(ICONS).join(', ')}.

${o.ideas ? `Ideas from Victor's other episodes (his recurring themes, verses and pictures). Prefer these pictures, verses and phrasings when they fit this clip:
${o.ideas}

` : ''}Transcript:
${lines}`;
    const r = await sample.json(prompt, { modelTier: 'default' });
    if (fixed) r.highlights = fixed.map((f, i) => ({ ...((r.highlights || [])[i] || {}), start: f[0], end: f[1] }));
    const KINDS = ['card', 'tags', 'number', 'tiles', 'compare', 'verse', 'scene'];
    const ok = h => h && isFinite(h.start) && isFinite(h.end) && (fixed ? h.end > h.start : h.end - h.start >= Math.min(10, lo * 0.6) && h.end - h.start <= hi * 1.3);
    return {
      highlights: (r.highlights || []).filter(ok).slice(0, 3).map(h => ({ start: +h.start, end: +h.end, hook: String(h.hook || '').slice(0, 60), why: String(h.why || '').slice(0, 160),
        plan: Array.isArray(h.beats) && h.beats.length ? { beats: h.beats.filter(b => b && isFinite(b.t) && KINDS.includes(b.kind) && (b.kind !== 'scene' || SC[b.a])).map(b => ({ t: +b.t, kind: b.kind, a: String(b.a ?? '').slice(0, 80), b: String(b.b ?? '').slice(0, 120) })).sort((x, y) => x.t - y.t), big: (h.big || []).filter(k => k && isFinite(k.t) && k.word).map(k => ({ t: +k.t, w: String(k.word).toUpperCase() })) } : null })),
      fixes: (r.fixes || []).filter(f => f && f.wrong && f.right).slice(0, 40),
      icons: (r.icons || []).filter(i => i && isFinite(i.t) && ICONS[i.icon])
    };
  }
  // "Always spell these": one per line, either a term (CharisFolks) or "heard wrong => right"
  function parseGlossary(text) {
    return String(text || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const m = l.split(/\s*=>\s*/); return m.length > 1 ? { wrong: m[0], right: m[1] } : { wrong: null, right: l }; });
  }
  function lev(a, b) { const d = Array.from({ length: b.length + 1 }, (_, j) => j); for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; }
  function applyGlossary(words, list) {
    let out = applyFixes(words, list.filter(g => g.wrong));
    for (const g of list.filter(g => !g.wrong)) {
      const key = g.right.toUpperCase().replace(/[^A-Z0-9]/g, ''), right = g.right.toUpperCase(), tol = Math.floor(key.length / 7);
      if (key.length < 3) continue;
      for (let i = 0; i < out.length; i++) for (let n = 3; n >= 1; n--) {
        if (i + n > out.length) continue; const cat = out.slice(i, i + n).map(w => w.w.replace(/[^A-Z0-9]/g, '')).join('');
        if (Math.abs(cat.length - key.length) > tol || (n === 1 && cat.length < 5 && cat !== key)) continue;
        if ((cat === key || lev(cat, key) <= tol) && out.slice(i, i + n).map(w => w.w).join(' ') !== right) { out[i] = { ...out[i], w: right, d: g.right + endMark(out[i + n - 1].d), e: out[i + n - 1].e }; out.splice(i + 1, n - 1); break; }
      }
    }
    return out;
  }
  async function claudeSpell(sample, words, kind, glossary) {
    const text = words.map(w => w.w).join(' '), gl = glossary.map(g => g.right).filter(Boolean);
    const r = await sample.json(`This is an automatic transcript of part of ${kind === 'academy' ? 'a Bible course lesson from the CharisFolks Academy' : 'The Charis Folks Podcast'}, a Christian ministry hosted by Victor Ojo. It is shown in capitals, and some words are misheard.
List every word or phrase that is misheard or misspelled, with the correct words. Think about what a Christian teacher would really say here: Bible names, books and terms, and the ministry's names.${gl.length ? ' Always spell these exactly like this: ' + gl.join(', ') + '.' : ''}
Do not change words that are right, do not rephrase, and do not add punctuation.
Answer with JSON only: {"fixes":[{"wrong":"EXACT WORDS FROM THE TRANSCRIPT","right":"Correct Words"}]}

Transcript:
${text}`, { modelTier: 'default' });
    return (r.fixes || []).filter(f => f && f.wrong && f.right).slice(0, 60);
  }
  /* ---------------- transcripts: readable text and caption files ---------------- */
  const PROPER = ['God', 'Jesus', 'Christ', 'Lord', 'Holy', 'Spirit', 'Father', 'Bible', 'Scripture', 'Scriptures', 'Gospel', 'Amen', 'Hallelujah', 'Paul', 'Peter', 'John', 'James', 'Moses', 'Abraham', 'David', 'Israel', 'Jerusalem', 'Genesis', 'Exodus', 'Psalm', 'Psalms', 'Proverbs', 'Isaiah', 'Matthew', 'Mark', 'Luke', 'Acts', 'Romans', 'Corinthians', 'Galatians', 'Ephesians', 'Philippians', 'Colossians', 'Hebrews', 'Revelation', 'Christian', 'Christians', 'Pentecost', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Victor', 'Ojo', 'CharisFolks', 'Spotify', 'YouTube', 'Instagram'];
  // lines of at most ~28 words, cut at the speech model's segment ends and at pauses
  function transcriptLines(T, glossary) {
    const words = T.words || [], lines = []; let cur = null;
    for (let i = 0; i < words.length; i++) {
      const w = words[i], pv = words[i - 1];
      if (!cur || (w.s - pv.e > 1.5 && (cur.w.length > 3 || w.s - pv.e > 3)) || cur.w.length >= (pv.d ? 24 : 28) || (pv.d && cur.w.length >= 12 && /[,;:]$/.test(pv.d)) || (w.seg !== pv.seg && cur.w.length >= 8 && !pv.d) || (cur.w.length >= 6 && pv.d && /[.?!][”"']?$/.test(pv.d)) || (cur.w.length >= 16 && w.s - pv.e > 0.5)) { cur = { s: w.s, e: w.e, w: [], cap: !pv || w.seg !== pv.seg || w.s - pv.e > 0.8 }; lines.push(cur); }
      cur.w.push(w); cur.e = w.e;
    }
    const cs = {}; for (const p of PROPER) cs[p.toUpperCase()] = p;
    for (const g of glossary || []) if (g.right) for (const p of g.right.split(/\s+/)) cs[p.toUpperCase()] = p;
    const fix = (t, first) => {
      const U = t.toUpperCase(), bare = U.replace(/[^A-Z0-9']/g, '');
      if (cs[bare]) return U.replace(bare, cs[bare]);
      if (/^I('|$)/.test(bare)) return 'I' + t.slice(1).toLowerCase();
      const l = t.toLowerCase(); return first ? l.charAt(0).toUpperCase() + l.slice(1) : l;
    };
    const known = t => { const b = bareUp(t); return cs[b] && b.length > 2 && !/^(MARK|ACTS|JAMES|LORD|HOLY|SPIRIT|FATHER|SCRIPTURES?|GOSPEL|REVELATION)$/.test(b) ? t.replace(/[A-Za-z0-9'&-]+/, cs[b]) : t; };   // names keep their capitals
    return lines.map(L => ({ s: L.s, e: L.e, words: L.w.map(w => ({ s: w.s, e: w.e })), text: L.w.flatMap((w, i) => w.d && bareUp(w.d) === bareUp(w.w) ? w.d.split(/\s+/).map(t => known(t)) : w.w.split(/\s+/).map((t, k) => fix(t, i === 0 && k === 0 && L.cap) + (k ? '' : ''))).join(' ') }));
  }
  // Claude adds punctuation and capitals, line by line, without changing the words
  async function claudePunctuate(sample, lines, glossary, onProgress) {
    const out = lines.map(l => ({ ...l })), gl = (glossary || []).map(g => g.right).filter(Boolean);
    let fixed = 0;
    for (let i = 0; i < lines.length; i += 40) {
      onProgress && onProgress(i, lines.length);
      const part = lines.slice(i, i + 40);
      try {
        const r = await sample.json(`These are numbered lines of an automatic transcript of The Charis Folks Podcast, a Christian ministry hosted by Victor Ojo. Add punctuation and capital letters so each line reads well. Keep every word and the word order; only fix a word if it is clearly misheard (Bible names, books, terms; the ministry is CharisFolks and the host is Victor Ojo).${gl.length ? ' Always spell these exactly like this: ' + gl.join(', ') + '.' : ''} Do not merge, split or drop lines.
Answer with JSON only, one string per line, in the same order: {"lines":["..."]}

${part.map((l, k) => (k + 1) + '. ' + l.text).join('\n')}`, { modelTier: 'default' });
        const got = Array.isArray(r && r.lines) ? r.lines.map(s => String(s).replace(/^\d+\.\s*/, '').trim()) : [];
        if (got.length === part.length) got.forEach((t, k) => { if (t) { out[i + k].text = t; fixed++; } });
      } catch (e) { console.error(e); }
    }
    onProgress && onProgress(lines.length, lines.length);
    return { lines: out, fixed };
  }
  const tc = (t, sep) => { const ms = Math.max(0, Math.round(t * 1000)), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return [h, m, s].map(v => String(v).padStart(2, '0')).join(':') + sep + String(ms % 1000).padStart(3, '0'); };
  const stamp = t => { t = Math.floor(t); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  // caption cues: at most ~6 s and two lines of 42 characters, words timed from the speech model
  function captionCues(lines) {
    const cues = [];
    for (const L of lines) {
      const toks = L.text.split(/\s+/).filter(Boolean), n = L.words.length;
      const time = k => n === toks.length ? L.words[k] : { s: L.s + (L.e - L.s) * k / toks.length, e: L.s + (L.e - L.s) * (k + 1) / toks.length };
      let c = null;
      for (let k = 0; k < toks.length; k++) {
        const t = time(k), len = c ? c.t.join(' ').length + 1 + toks[k].length : 0;
        if (!c || len > 84 || t.e - c.s > 6 || (len > 50 && /[.?!]$/.test(c.t[c.t.length - 1]))) { c = { s: t.s, e: t.e, t: [] }; cues.push(c); }
        c.t.push(toks[k]); c.e = t.e;
      }
    }
    for (let i = 0; i < cues.length; i++) { const nx = cues[i + 1]; if (nx && cues[i].e > nx.s) cues[i].e = nx.s; if (cues[i].e - cues[i].s < 0.5) cues[i].e = nx ? Math.min(nx.s, cues[i].s + 0.5) : cues[i].s + 0.5; }
    const two = ws => { const s = ws.join(' '); if (s.length <= 42) return s; let best = 0, bd = 1e9, acc = 0; for (let i = 0; i < ws.length - 1; i++) { acc += ws[i].length + 1; const d = Math.abs(acc - s.length / 2); if (d < bd) { bd = d; best = i + 1; } } return ws.slice(0, best).join(' ') + '\n' + ws.slice(best).join(' '); };
    return cues.map(c => ({ s: c.s, e: c.e, text: two(c.t) }));
  }
  function transcriptText(lines, title) { return (title ? title + '\n\n' : '') + lines.map(l => '[' + stamp(l.s) + '] ' + l.text).join('\n') + '\n'; }
  function toSRT(lines) { return captionCues(lines).map((c, i) => `${i + 1}\n${tc(c.s, ',')} --> ${tc(c.e, ',')}\n${c.text}\n`).join('\n'); }
  function toVTT(lines) { return 'WEBVTT\n\n' + captionCues(lines).map(c => `${tc(c.s, '.')} --> ${tc(c.e, '.')}\n${c.text}\n`).join('\n'); }
  // "11:05-11:40", "665-700" or "1:02:03 to 1:02:40", one per line
  function parseTimes(text) {
    const sec = s => { const p = s.trim().split(':').map(Number); return p.some(isNaN) ? NaN : p.reduce((a, v) => a * 60 + v, 0); };
    return String(text || '').split(/[\n;]+/).map(l => l.split(/\s*(?:-|–|—|to)\s*/i).filter(Boolean)).filter(p => p.length === 2).map(p => [sec(p[0]), sec(p[1])]).filter(p => isFinite(p[0]) && isFinite(p[1]) && p[1] > p[0]);
  }
  const endMark = d => (/[.,?!;:]+[”"']?$/.exec(d || '') || [''])[0];
  function applyFixes(words, fixes) {
    const out = words.map(w => ({ ...w }));
    for (const f of fixes) {
      const wrong = String(f.wrong).toUpperCase().split(/\s+/).filter(Boolean);
      if (!wrong.length) continue;
      for (let i = 0; i + wrong.length <= out.length; i++) {
        if (wrong.every((w, k) => out[i + k].w.replace(/[^A-Z0-9']/g, '') === w.replace(/[^A-Z0-9']/g, ''))) {
          // one entry per word, so that Bible names and verse numbers in the correction are still found
          const a = out[i], z = out[i + wrong.length - 1], show = String(f.right).trim().split(/\s+/).filter(Boolean), dur = (z.e - a.s) / (show.length || 1);
          if (!show.length) continue;
          show[show.length - 1] += endMark(z.d); if (i && /[.?!]$/.test(out[i - 1].d || '')) show[0] = show[0].charAt(0).toUpperCase() + show[0].slice(1);
          const same = show.length === wrong.length;
          out.splice(i, wrong.length, ...show.map((d, k) => { const o = same ? out[i + k] : a; return { ...o, w: d.toUpperCase().replace(/[^A-Z0-9'&.-]/g, '').replace(/^[-'.]+|[-'.]+$/g, '') || d.toUpperCase(), d, s: same ? o.s : a.s + dur * k, e: same ? o.e : a.s + dur * (k + 1) }; }));
          i += show.length - 1;
        }
      }
    }
    return out;
  }
  // captions edited as text: keep timing when the word count matches, otherwise spread words over the clip's speech
  function retime(words, text) {
    const nw = text.toUpperCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    if (nw.length === words.length) return words.map((w, i) => ({ ...w, w: nw[i] }));
    const tot = words.reduce((a, w) => a + (w.e - w.s), 0), out = []; let k = 0;
    const chars = nw.reduce((a, w) => a + w.length + 1, 0); let acc = 0;
    for (const w of nw) {
      const frac = acc / chars; acc += w.length + 1;
      let t = frac * tot, i = 0; while (i < words.length - 1 && t > words[i].e - words[i].s) { t -= words[i].e - words[i].s; i++; }
      out.push({ w, s: words[i].s + t, e: 0 }); k++;
    }
    for (let i = 0; i < out.length; i++) out[i].e = out[i + 1] ? out[i + 1].s : words[words.length - 1].e;
    return out;
  }
  function chunks(words) {
    const out = []; let cur = [];
    const flush = () => { if (cur.length) out.push({ words: cur, s: cur[0].s, e: cur[cur.length - 1].e }); cur = []; };
    for (let i = 0; i < words.length; i++) {
      const w = words[i], prev = words[i - 1];
      const len = cur.reduce((a, x) => a + x.w.length + 1, 0) + w.w.length;
      if (cur.length && (cur.length >= 4 || len > 18 || (prev && w.s - prev.e > 0.35))) flush();
      cur.push(w);
    }
    flush();
    for (let i = 0; i < out.length; i++) out[i].until = out[i + 1] ? out[i + 1].s : out[i].e + 0.6;
    return out;
  }

  /* ---------------- background music: built-in beds made in the browser (no licence needed) ---------------- */
  const BEDS = { warm: 'Warm pads (calm, reflective)', keys: 'Gentle keys (hopeful, teaching)', pulse: 'Uplifting pulse (energetic)' };
  const CHORDS = [[50, 57, 62, 66, 69], [45, 57, 61, 64, 69], [47, 54, 62, 66, 71], [43, 55, 59, 62, 67]]; // D A Bm G
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);
  async function makeBed(kind, dur, sr) {
    const ctx = new OfflineAudioContext(1, Math.ceil(dur * sr), sr), bpm = { warm: 66, keys: 76, pulse: 96 }[kind], beat = 60 / bpm, bar = beat * 4;
    const bus = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), conv = ctx.createConvolver(), ir = ctx.createBuffer(1, Math.floor(sr * 2.8), sr), d = ir.getChannelData(0);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < d.length; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    conv.buffer = ir; wet.gain.value = kind === 'pulse' ? 0.25 : 0.45; dry.gain.value = 0.8;
    bus.connect(dry); bus.connect(conv); conv.connect(wet); dry.connect(ctx.destination); wet.connect(ctx.destination);
    const lp = f => { const l = ctx.createBiquadFilter(); l.type = 'lowpass'; l.frequency.value = f; l.Q.value = 0.4; l.connect(bus); return l; };
    const padBus = lp(kind === 'pulse' ? 1400 : 1000), keyBus = lp(3800), bassBus = lp(300);
    const env = (g, t, a, hold, rel, peak) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.setValueAtTime(peak, t + a + hold); g.gain.linearRampToValueAtTime(0, t + a + hold + rel); };
    const osc = (type, f, det, out, t, stop) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det; o.connect(out); o.start(t); o.stop(stop); };
    const padAmp = kind === 'keys' ? 0.022 : 0.035;
    for (let c = 0, t = 0; t < dur; c++, t += bar) {
      const ch = CHORDS[c % 4];
      for (const m of ch.slice(1)) { const g = ctx.createGain(); g.connect(padBus); env(g, t, 1.2, bar - 0.6, 1.6, padAmp); osc('sawtooth', hz(m), -7, g, t, t + bar + 2.5); osc('sawtooth', hz(m), 7, g, t, t + bar + 2.5); }
      if (kind === 'pulse') for (let b = 0; b < 8; b++) { const tt = t + b * beat / 2, g = ctx.createGain(); g.connect(bassBus); env(g, tt, 0.01, 0.12, 0.15, 0.16); osc('triangle', hz(ch[0] - 12), 0, g, tt, tt + 0.4); }
      else { const g = ctx.createGain(); g.connect(bassBus); env(g, t, 0.6, bar - 0.4, 1.2, 0.12); osc('sine', hz(ch[0] - 12), 0, g, t, t + bar + 2); }
      const arp = [ch[2] + 12, ch[3] + 12, ch[4] + 12, ch[3] + 12], steps = kind === 'warm' ? 2 : 8;
      for (let k = 0; k < steps; k++) {
        const tt = t + k * bar / steps, m = kind === 'warm' ? ch[4] + 12 + (k ? 5 : 0) : arp[k % 4], g = ctx.createGain(), amp = kind === 'warm' ? 0.025 : 0.05;
        g.connect(keyBus); g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(amp, tt + 0.008); g.gain.exponentialRampToValueAtTime(0.0005, tt + (kind === 'warm' ? 3 : 1.4));
        osc('triangle', hz(m), 0, g, tt, tt + 3.2); const g2 = ctx.createGain(); g2.gain.value = 0.35; g2.connect(g); osc('sine', hz(m) * 2, 0, g2, tt, tt + 3.2);
      }
      if (kind === 'pulse') for (let b = 0; b < 4; b++) {
        const tt = t + b * beat, o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(110, tt); o.frequency.exponentialRampToValueAtTime(42, tt + 0.14);
        g.gain.setValueAtTime(0.5, tt); g.gain.exponentialRampToValueAtTime(0.001, tt + 0.35); o.connect(g); g.connect(ctx.destination); o.start(tt); o.stop(tt + 0.4);
        for (let s = 0; s < 4; s++) { const ts = tt + s * beat / 4, nb = ctx.createBuffer(1, Math.floor(sr * 0.05), sr), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = (rnd() * 2 - 1) * (1 - i / nd.length); const ns = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), ng = ctx.createGain(); ns.buffer = nb; hp.type = 'highpass'; hp.frequency.value = 7000; ng.gain.value = s === 2 ? 0.06 : 0.025; ns.connect(hp); hp.connect(ng); ng.connect(ctx.destination); ns.start(ts); }
      }
    }
    const y = (await ctx.startRendering()).getChannelData(0); let pk = 1e-6; for (const v of y) pk = Math.max(pk, Math.abs(v));
    for (let i = 0; i < y.length; i++) y[i] /= pk; return y;
  }
  async function decodeTrack(file, sr) {
    const ac = new AudioContext(), b = await ac.decodeAudioData(await file.arrayBuffer()); ac.close();
    const n = Math.ceil(b.duration * sr), ctx = new OfflineAudioContext(1, n, sr), s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start();
    return (await ctx.startRendering()).getChannelData(0);
  }
  // music under the voice: dips while someone speaks, comes up in gaps and on the end banner, fades in and out
  const MUSIC_DB = { low: -24, medium: -19, high: -15 };
  function mixMusic(clip, sr, raw, m, level) {
    const total = clip.length + Math.floor(END * sr), out = new Float32Array(total); out.set(clip);
    const hop = Math.floor(sr / 50), act = [], mx = Math.max(...raw);
    for (let k = 0; k < raw.length; k++) act.push(raw[k] > mx * 0.1);
    let vs = 0, vn = 0; for (let k = 0; k < raw.length; k++) if (act[k]) { vs += raw[k] * raw[k]; vn++; }
    const vr = Math.sqrt(vs / Math.max(1, vn)) || 0.05; let ms = 0; const L = Math.min(m.length, sr * 20); for (let i = 0; i < L; i++) ms += m[i] * m[i];
    const mr = Math.sqrt(ms / L) || 0.1, base = vr / mr * Math.pow(10, MUSIC_DB[level] / 20), nF = Math.ceil(total / hop), gF = new Float32Array(nF);
    let hold = 0, g = base * 2, cf = Math.floor(sr * 0.5);
    for (let k = 0; k < nF; k++) {
      if (k < raw.length && act[k]) hold = 15; else hold--;
      const tgt = k >= raw.length ? base * 6 : hold > 0 ? base : base * 2;
      g += (tgt - g) * (tgt < g ? 0.35 : 0.04); gF[k] = g;
    }
    for (let i = 0; i < total; i++) {
      const k = i / hop, k0 = Math.min(nF - 1, Math.floor(k)), k1 = Math.min(nF - 1, k0 + 1), gg = gF[k0] + (gF[k1] - gF[k0]) * (k - k0);
      const fade = Math.min(1, i / sr, (total - i) / (1.5 * sr));
      let j = i % m.length, v = m[j]; if (m.length > cf * 2 && i >= m.length && j < cf) v = v * (j / cf) + m[m.length - cf + j] * (1 - j / cf);
      out[i] += v * gg * fade;
    }
    let pk = 0; for (const v of out) pk = Math.max(pk, Math.abs(v));
    if (pk > 0.97) for (let i = 0; i < total; i++) out[i] *= 0.97 / pk;
    return out;
  }

  /* ---------------- themes ---------------- */
  const THEMES = {
    'pod-cream': { group: 'podcast', name: 'Studio cream', bg: '#fdeee9', ink: '#141414', accent: '#ef4138', disc: '#ef4138', icon: '#ffffff', cap: '#141414', hi: '#ffffff', hiBg: '#ef4138', dots: 'rgba(160,110,95,.22)', title: 'Archivo Black', logo: 'pod', bar: '#ef4138' },
    'pod-sunset': { group: 'podcast', name: 'Sunset series', grad: ['#faaa13', '#ff8a15', '#f22e00', '#8f1239'], ink: '#ffffff', accent: '#ffe08a', disc: 'rgba(255,255,255,.18)', icon: '#ffffff', cap: '#ffffff', hi: '#3b0a14', hiBg: '#ffe08a', title: 'Anton', logo: 'pod', side: 'PODCAST', bar: '#ffe08a' },
    'pod-night': { group: 'podcast', name: 'Night spotlight', bg: '#0e2132', glow: '#f06023', ink: '#ffffff', accent: '#f06023', disc: '#f06023', icon: '#ffffff', cap: '#ffffff', hi: '#ffffff', hiBg: '#ef4138', title: 'Archivo Black', logo: 'pod', bar: '#f06023' },
    'acad-orange': { group: 'academy', name: 'Academy orange', bg: '#f06023', ink: '#ffffff', accent: '#0e2132', disc: '#ffffff', icon: '#f06023', cap: '#ffffff', hi: '#ffffff', hiBg: '#0e2132', title: 'Montserrat', logo: 'acad', watermark: true, bar: '#0e2132' },
    'acad-navy': { group: 'academy', name: 'Academy navy', bg: '#0e2132', ink: '#ffffff', accent: '#f06023', disc: '#f06023', icon: '#ffffff', cap: '#ffffff', hi: '#0e2132', hiBg: '#ffffff', title: 'Montserrat', logo: 'acad', lines: true, bar: '#f06023' },
    'acad-paper': { group: 'academy', name: 'Academy paper', bg: '#ffffff', ink: '#0e2132', accent: '#f06023', disc: '#f06023', icon: '#ffffff', cap: '#0e2132', hi: '#ffffff', hiBg: '#f06023', title: 'Montserrat', logo: 'acad', brush: true, bar: '#f06023' }
  };
  const CTA = {
    podcast: { line1: 'LISTEN TO THE FULL EPISODE', spotify: true, url: 'charisfolks.org', label: 'THE CHARIS FOLKS PODCAST' },
    academy: { line1: 'TAKE THE FULL COURSE', spotify: false, url: 'academy.charisfolks.org', label: 'CHARIS FOLKS ACADEMY' }
  };

  const images = {};
  function img(name) {
    if (!images[name]) { const i = new Image(); i.src = IMG[name]; images[name] = i; }
    return images[name].complete && images[name].naturalWidth ? images[name] : null;
  }
  const iconCache = {};
  function iconImg(name, color) {
    const k = name + color;
    if (!iconCache[k]) {
      const i = new Image();
      i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`);
      iconCache[k] = i;
    }
    return iconCache[k].complete && iconCache[k].naturalWidth ? iconCache[k] : null;
  }
  async function ready(themeKey) {
    await Promise.all(['900 80px Montserrat', '800 80px Montserrat', '500 80px Montserrat', '400 80px Anton', '400 80px "Archivo Black"'].map(f => document.fonts.load(f).catch(() => {})));
    const all = Object.keys(IMG).map(k => { img(k); return images[k]; });
    const t = THEMES[themeKey]; Object.keys(ICONS).forEach(n => { iconImg(n, t.icon); iconImg(n, t.hi); iconImg(n, '#ffffff'); iconImg(n, '#141414'); iconImg(n, MOTION[themeKey].dark[1]); });
    await Promise.all([...all, ...Object.values(iconCache)].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  }

  // palette from an uploaded banner
  function palette(image) {
    const c = document.createElement('canvas'); c.width = c.height = 48; const g = c.getContext('2d');
    g.drawImage(image, 0, 0, 48, 48); const d = g.getImageData(0, 0, 48, 48).data;
    let best = null, bs = -1, dark = [0, 0, 0], dn = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), sat = mx ? (mx - mn) / mx : 0, s = sat * mx;
      if (s > bs) { bs = s; best = [r, gg, b]; }
      if (mx < 90) { dark[0] += r; dark[1] += gg; dark[2] += b; dn++; }
    }
    const hex = a => '#' + a.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
    return { accent: hex(best || [240, 96, 35]), dark: dn ? hex(dark.map(v => v / dn)) : '#111111' };
  }

  /* ---------------- drawing ---------------- */
  function wrap(g, text, maxW) {
    const words = text.split(' '), lines = []; let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (g.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
    if (cur) lines.push(cur); return lines;
  }
  function fitFont(g, text, family, weight, maxW, maxLines, start, min) {
    let size = start;
    while (size > min) { g.font = `${weight} ${size}px ${family}`; const L = wrap(g, text, maxW); if (L.length <= maxLines && L.every(l => g.measureText(l).width <= maxW)) return { size, lines: L }; size -= 4; }
    g.font = `${weight} ${min}px ${family}`; return { size: min, lines: wrap(g, text, maxW).slice(0, maxLines) };
  }
  function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
  function background(g, th, t, art) {
    if (th.art && art) {
      const s = Math.max(W / art.width, H / art.height) * 1.15, dx = (W - art.width * s) / 2 + Math.sin(t / 6) * 30, dy = (H - art.height * s) / 2;
      g.save(); g.filter = 'blur(28px) saturate(1.2)'; g.drawImage(art, dx, dy, art.width * s, art.height * s); g.restore();
      g.fillStyle = 'rgba(8,12,20,.58)'; g.fillRect(0, 0, W, H); return;
    }
    if (th.grad) {
      const gr = g.createLinearGradient(0, 0, W * .35, H); th.grad.forEach((c, i) => gr.addColorStop(i / (th.grad.length - 1), c));
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    } else { g.fillStyle = th.bg; g.fillRect(0, 0, W, H); }
    if (th.dots) { g.fillStyle = th.dots; for (let y = 30; y < H; y += 42) for (let x = (y / 42 % 2) * 21 + 20; x < W; x += 42) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); } }
    if (th.glow) { const rg = g.createRadialGradient(W / 2, 900, 60, W / 2, 900, 900); rg.addColorStop(0, th.glow + '66'); rg.addColorStop(1, th.glow + '00'); g.fillStyle = rg; g.fillRect(0, 0, W, H); }
    if (th.lines) { g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 2; for (let y = 0; y < H; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } }
    if (th.watermark) { const L = img('cfWhite'); if (L) { g.globalAlpha = .08; const w = 1500; g.drawImage(L, -260, 1300, w, w * L.height / L.width); g.globalAlpha = 1; } }
    if (th.brush) { g.fillStyle = '#f06023'; g.globalAlpha = .9; g.beginPath(); g.moveTo(0, 1700); g.bezierCurveTo(300, 1640, 700, 1780, W, 1660); g.lineTo(W, H); g.lineTo(0, H); g.fill(); g.globalAlpha = .18; g.beginPath(); g.ellipse(980, 240, 420, 160, -.5, 0, 7); g.fill(); g.globalAlpha = 1; }
    if (th.side) { g.save(); g.translate(W - 60, 980); g.rotate(-Math.PI / 2); g.font = '400 120px Anton'; g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,.22)'; g.fillText(th.side, 0, 40); g.restore(); }
  }
  function header(g, th, cta, kind, names) {
    if (th.logo === 'pod') { const L = img('podLogo'); if (L) g.drawImage(L, 64, 84, 210, 210 * L.height / L.width); }
    else { const L = img('acadBadge'); if (L) g.drawImage(L, 70, 96, 180, 180); }
    g.textAlign = 'left'; g.fillStyle = th.ink; g.font = '800 34px Montserrat';
    g.fillText(cta.label, 300, 176);
    g.globalAlpha = .75; g.font = '600 30px Montserrat'; g.fillText(kind === 'academy' ? 'Bible course  •  CharisFolks' : names && names.length > 1 ? 'with ' + names.join(' & ') : 'with ' + ((names && names[0]) || 'Victor Ojo') + '  •  @CharisFolks', 300, 222); g.globalAlpha = 1;
  }
  function hookTitle(g, th, text, t) {
    if (!text) return;
    const a = ease(t / 0.6), fam = th.title === 'Anton' ? 'Anton' : th.title === 'Archivo Black' ? '"Archivo Black"' : 'Montserrat';
    const f = fitFont(g, text.toUpperCase(), fam, th.title === 'Montserrat' ? 900 : 400, W - 160, 3, th.title === 'Anton' ? 116 : 84, 50);
    g.save(); g.globalAlpha = a; g.translate(0, (1 - a) * 40); g.textAlign = 'center'; g.fillStyle = th.ink;
    const lh = f.size * 1.08, y0 = 450 - (f.lines.length - 1) * lh / 2;
    f.lines.forEach((l, i) => g.fillText(l, W / 2, y0 + i * lh + f.size * 0.35));
    g.restore();
  }
  function illustration(g, th, iconTl, t, art) {
    let cur = iconTl[0], since = t; for (const k of iconTl) if (k.t <= t) cur = k;
    since = t - cur.t;
    const cx = W / 2, cy = 885, R = 215, pop = 0.35 + 0.65 * back(since / 0.45), breathe = 1 + Math.sin(t * 2.2) * 0.015;
    if (art && !th.art) {
      const s = 520 / Math.max(art.width, art.height); g.save(); rr(g, cx - art.width * s / 2, cy - art.height * s / 2, art.width * s, art.height * s, 36); g.clip();
      g.drawImage(art, cx - art.width * s / 2, cy - art.height * s / 2, art.width * s, art.height * s); g.restore();
      g.save(); g.translate(cx + 220, cy + 200); g.scale(pop, pop); g.fillStyle = th.disc; g.beginPath(); g.arc(0, 0, 110, 0, 7); g.fill();
      const I = iconImg(cur.icon, th.icon); if (I) g.drawImage(I, -66, -66, 132, 132); g.restore(); return;
    }
    g.save(); g.translate(cx, cy); g.scale(breathe, breathe);
    g.strokeStyle = th.disc; g.globalAlpha = .35; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, R + 34 + Math.sin(t * 3) * 6, 0, 7); g.stroke(); g.globalAlpha = 1;
    g.fillStyle = th.disc; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
    g.scale(pop, pop); g.rotate((1 - ease(since / 0.5)) * -0.25);
    const I = iconImg(cur.icon, th.icon); if (I) g.drawImage(I, -150, -150, 300, 300);
    g.restore();
    // sparkles around the disc
    g.fillStyle = th.accent;
    for (let i = 0; i < 6; i++) { const a = i * 1.047 + t * 0.4, r = R + 80 + Math.sin(t * 2 + i) * 18, s = 7 + 4 * Math.sin(t * 3 + i * 2); g.beginPath(); g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.max(2, s), 0, 7); g.fill(); }
  }
  // photo of whoever is speaking, with the concept icon as a badge and their name underneath
  function cropPhoto(im) {
    const c = document.createElement('canvas'); c.width = c.height = 640; const g = c.getContext('2d'), s = Math.min(im.width, im.height);
    g.drawImage(im, (im.width - s) / 2, im.height > im.width ? (im.height - s) * 0.18 : 0, s, s, 0, 0, 640, 640); return c;
  }
  function hostPhoto() { return new Promise(res => { const i = new Image(); i.onload = () => res(cropPhoto(i)); i.onerror = () => res(null); i.src = IMG.victor; }); }
  function speaker(g, th, st, t) {
    let cur = st.spkTl[0]; for (const k of st.spkTl) if (k.t <= t) cur = k;
    const p = st.people[cur.p] || st.people[0], since = t - cur.t, cx = W / 2, cy = 870, R = 228;
    let ic = st.iconTl[0]; for (const k of st.iconTl) if (k.t <= t) ic = k;
    const pop = 0.6 + 0.4 * back(since / 0.45), breathe = 1 + Math.sin(t * 2.2) * 0.012;
    g.save(); g.translate(cx, cy); g.scale(breathe * pop, breathe * pop);
    g.strokeStyle = th.disc; g.globalAlpha = .35; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, R + 30 + Math.sin(t * 3) * 6, 0, 7); g.stroke(); g.globalAlpha = 1;
    g.fillStyle = th.hiBg; g.beginPath(); g.arc(0, 0, R + 12, 0, 7); g.fill();
    if (p.photo) { g.save(); g.beginPath(); g.arc(0, 0, R, 0, 7); g.clip(); g.drawImage(p.photo, -R, -R, R * 2, R * 2); g.restore(); }
    else { g.fillStyle = th.hiBg; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill(); g.fillStyle = th.hi; g.font = '900 170px Montserrat'; g.textAlign = 'center'; g.fillText((p.name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase(), 0, 60); }
    g.restore();
    const ipop = 0.35 + 0.65 * back((t - ic.t) / 0.45);
    g.save(); g.translate(cx + 178, cy + 150); g.scale(ipop, ipop); g.fillStyle = th.hiBg; g.beginPath(); g.arc(0, 0, 92, 0, 7); g.fill();
    g.strokeStyle = th.bg || '#ffffff'; g.lineWidth = 8; g.stroke(); const I = iconImg(ic.icon, th.hi); if (I) g.drawImage(I, -58, -58, 116, 116); g.restore();
    if (p.name) {
      g.font = '800 38px Montserrat'; g.textAlign = 'center'; const tw = g.measureText(p.name).width, y = cy + R - 20, a = ease(since / 0.35);
      g.save(); g.globalAlpha = a; g.fillStyle = th.hiBg; rr(g, cx - tw / 2 - 30, y - 31, tw + 60, 62, 31); g.fill(); g.fillStyle = th.hi; g.fillText(p.name, cx, y + 13); g.restore();
    }
  }
  function captions(g, th, ch, t) {
    const c = ch.find(k => t >= k.s - 0.05 && t < k.until); if (!c) return;
    g.font = '900 88px Montserrat'; g.textAlign = 'left';
    const words = c.words.map(w => w.w), sp = 44, maxW = W - 150;
    const lines = []; let cur = [], cw = 0;
    words.forEach((w, i) => { const ww = g.measureText(w).width; if (cur.length && cw + sp + ww > maxW) { lines.push(cur); cur = []; cw = 0; } cur.push(i); cw += (cur.length > 1 ? sp : 0) + ww; });
    if (cur.length) lines.push(cur);
    const lh = 112, y0 = 1250 - (lines.length - 1) * lh / 2, appear = 0.7 + 0.3 * back((t - c.s) / 0.25);
    lines.forEach((ln, li) => {
      const widths = ln.map(i => g.measureText(words[i]).width), tot = widths.reduce((a, b) => a + b, 0) + sp * (ln.length - 1);
      let x = (W - tot) / 2; const y = y0 + li * lh;
      ln.forEach((i, k) => {
        const w = c.words[i], on = t >= w.s - 0.03 && t < (c.words[i + 1] ? c.words[i + 1].s : c.until), past = t >= w.s;
        g.save(); const sc = on ? 1 + 0.08 * (1 - ease((t - w.s) / 0.18)) : 1; g.translate(x + widths[k] / 2, y); g.scale(sc * appear, sc * appear);
        if (on) { g.fillStyle = th.hiBg; rr(g, -widths[k] / 2 - 16, -76, widths[k] + 32, 102, 20); g.fill(); }
        g.fillStyle = on ? th.hi : th.cap; g.globalAlpha = past || on ? 1 : 0.55;
        if (!on && (th.cap === '#ffffff')) { g.lineWidth = 10; g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineJoin = 'round'; g.strokeText(words[i], -widths[k] / 2, 0); }
        g.fillText(words[i], -widths[k] / 2, 0); g.restore();
        x += widths[k] + sp;
      });
    });
  }
  function bars(g, th, env, t, dur) {
    const n = 36, bw = 14, gap = 10, x0 = (W - (n * bw + (n - 1) * gap)) / 2, y = 1470;
    g.fillStyle = th.bar;
    for (let i = 0; i < n; i++) {
      const k = Math.floor((t + (i - n / 2) * 0.03) * 50), v = env[clamp(k, 0, env.length - 1)] || 0;
      const h = 10 + v * 110 * (0.6 + 0.4 * Math.sin(i * 1.7)); rr(g, x0 + i * (bw + gap), y - h / 2, bw, h, 7); g.fill();
    }
    g.globalAlpha = .25; g.fillStyle = th.ink; rr(g, 140, 1548, W - 280, 10, 5); g.fill(); g.globalAlpha = 1;
    g.fillStyle = th.bar; rr(g, 140, 1548, (W - 280) * clamp(t / dur, 0, 1), 10, 5); g.fill();
    g.fillStyle = th.ink; g.globalAlpha = .8; g.textAlign = 'center'; g.font = '700 34px Montserrat';
    g.fillText(th.group === 'academy' ? 'Full course at academy.charisfolks.org' : 'Full episode on Spotify  •  charisfolks.org', W / 2, 1640); g.globalAlpha = 1;
  }
  function spotify(g, x, y, h) {
    g.save(); g.fillStyle = '#000000'; rr(g, x, y, 470, h, h / 2); g.fill();
    g.fillStyle = '#1ed760'; g.beginPath(); g.arc(x + h / 2 + 6, y + h / 2, h / 2 - 14, 0, 7); g.fill();
    g.strokeStyle = '#000'; g.lineCap = 'round'; const cx = x + h / 2 + 6, cy = y + h / 2;
    [[-14, 30, 7], [2, 24, 6], [16, 17, 5]].forEach(([dy, r, lw]) => { g.lineWidth = lw; g.beginPath(); g.arc(cx, cy + dy + r * 1.4, r * 1.6, -Math.PI * 0.75, -Math.PI * 0.25); g.stroke(); });
    g.fillStyle = '#fff'; g.textAlign = 'left'; g.font = '600 28px Montserrat'; g.fillText('Listen on', x + h + 20, y + h / 2 - 8); g.font = '900 44px Montserrat'; g.fillText('Spotify', x + h + 20, y + h / 2 + 36);
    g.restore();
  }
  function endCard(g, th, cta, kind, t, art) {
    const a = ease(t / 0.5);
    g.save(); g.globalAlpha = a; background(g, th, t, art); g.restore();
    g.save(); g.globalAlpha = a; g.textAlign = 'center';
    const s = back(t / 0.6);
    if (th.logo === 'pod') { const L = img('podLogo'); if (L) { const w = 520 * s; g.drawImage(L, W / 2 - w / 2, 300, w, w * L.height / L.width); } }
    else { const L = img('acadBadge'); if (L) { const w = 460 * s; g.drawImage(L, W / 2 - w / 2, 330, w, w); } }
    g.fillStyle = th.ink; g.font = '900 64px Montserrat';
    const L1 = wrap(g, cta.line1, W - 160); L1.forEach((l, i) => g.fillText(l, W / 2, 1000 + i * 76));
    let y = 1000 + L1.length * 76 + 40;
    if (cta.spotify) { spotify(g, W / 2 - 235, y, 120); y += 170; g.fillStyle = th.ink; g.font = '700 40px Montserrat'; g.fillText('and on', W / 2, y); y += 40; }
    g.fillStyle = th.hiBg; g.font = '900 54px Montserrat'; const tw = g.measureText(cta.url).width;
    rr(g, W / 2 - tw / 2 - 40, y, tw + 80, 104, 52); g.fill(); g.fillStyle = th.hi; g.fillText(cta.url, W / 2, y + 70);
    g.fillStyle = th.ink; g.globalAlpha = a * 0.8; g.font = '600 36px Montserrat'; g.fillText(kind === 'academy' ? 'Inspiring excellence' : 'Clarifying controversial Christian topics', W / 2, y + 190);
    g.restore();
  }

  /* ================= MOTION style: kinetic text, info cards, tags, tiles, wipes ================= */
  const MOTION = {
    'pod-cream': { dark: ['#ef4138', '#7a1020'], light: '#fdeee9', accD: '#ffe08a', accL: '#ef4138', inkL: '#1a0d0b', blob: '#ffb199' },
    'pod-sunset': { dark: ['#f25c05', '#8f1239'], light: '#fff3e6', accD: '#ffe08a', accL: '#e8420c', inkL: '#2a0a10', blob: '#faaa13' },
    'pod-night': { dark: ['#1b3d5e', '#0b1a28'], light: '#eef1f5', accD: '#f06023', accL: '#f06023', inkL: '#0e2132', blob: '#f06023' },
    'acad-orange': { dark: ['#f47a3c', '#c0410c'], light: '#fff3ec', accD: '#0e2132', accL: '#f06023', inkL: '#0e2132', blob: '#ffc29e' },
    'acad-navy': { dark: ['#1d4266', '#0e2132'], light: '#eef1f5', accD: '#f06023', accL: '#f06023', inkL: '#0e2132', blob: '#f06023' },
    'acad-paper': { dark: ['#13304a', '#08141f'], light: '#ffffff', accD: '#f06023', accL: '#f06023', inkL: '#0e2132', blob: '#f9b48f' }
  };
  const MONO = 'Montserrat', SERIF = 'Montserrat';
  const calm = t => 1 - Math.pow(1 - clamp(t, 0, 1), 5);
  let grainTile = null;
  function grain(g) {
    if (!grainTile) { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'), d = x.createImageData(256, 256); let s = 9; for (let i = 0; i < d.data.length; i += 4) { s = (s * 16807) % 2147483647; const v = s % 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; } x.putImageData(d, 0, 0); grainTile = g.createPattern(c, 'repeat'); }
    g.save(); g.globalAlpha = 0.045; g.globalCompositeOperation = 'overlay'; g.fillStyle = grainTile; g.fillRect(0, 0, W, H); g.restore();
  }
  const BOOKS = 'GENESIS EXODUS LEVITICUS NUMBERS DEUTERONOMY JOSHUA JUDGES RUTH SAMUEL KINGS CHRONICLES EZRA NEHEMIAH ESTHER JOB PSALM PSALMS PROVERBS ECCLESIASTES ISAIAH JEREMIAH LAMENTATIONS EZEKIEL DANIEL HOSEA JOEL AMOS OBADIAH JONAH MICAH NAHUM HABAKKUK ZEPHANIAH HAGGAI ZECHARIAH MALACHI MATTHEW MARK LUKE JOHN ACTS ROMANS CORINTHIANS GALATIANS EPHESIANS PHILIPPIANS COLOSSIANS THESSALONIANS TIMOTHY TITUS PHILEMON HEBREWS JAMES PETER JUDE REVELATION'.split(' ');
  const NUMW = { ZERO: 0, ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10, ELEVEN: 11, TWELVE: 12, THIRTEEN: 13, FOURTEEN: 14, FIFTEEN: 15, SIXTEEN: 16, SEVENTEEN: 17, EIGHTEEN: 18, NINETEEN: 19, TWENTY: 20, THIRTY: 30, FORTY: 40, FIFTY: 50, SIXTY: 60, SEVENTY: 70, EIGHTY: 80, NINETY: 90 };
  const ORD = { FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4, FIFTH: 5, SIXTH: 6, SEVENTH: 7, EIGHTH: 8, NINTH: 9, TENTH: 10 };
  const STOP = new Set('THE A AN AND OR BUT SO TO OF IN ON AT FOR WITH IS ARE WAS WERE BE BEEN IT THIS THAT THESE THOSE I YOU WE HE SHE THEY ME US HIM HER THEM MY YOUR OUR HIS THEIR ITS AM DO DOES DID HAVE HAS HAD NOT NO YES IF THEN THAN AS BY FROM UP OUT ABOUT INTO OVER JUST VERY REALLY CAN WILL WOULD SHOULD COULD GOING GONNA WANT KNOW LIKE GET GOT WHAT WHICH WHO WHEN WHERE HOW ALL SOME ANY THERE HERE ONE ALSO BECAUSE LET LETS THING THINGS WAY OKAY YEAH RIGHT WELL SAY SAID TELL MEAN SEE YOU\'RE IT\'S I\'M THAT\'S DON\'T WE\'RE THERE\'S EACH EVERY'.split(' '));
  const W_ = w => w.replace(/[^A-Z0-9']/g, '');
  // read spoken numbers ("THIRTY FIVE" -> 35) starting at index i; returns {v, n} or null
  function readNum(ws, i) {
    let v = 0, cur = 0, n = 0;
    for (let k = i; k < ws.length; k++) {
      const w = W_(ws[k].w);
      if (/^\d+$/.test(w)) { if (n) break; return { v: +w, n: 1 }; }
      if (w in NUMW) { cur += NUMW[w]; n++; } else if (w === 'HUNDRED' && n) { cur *= 100; n++; } else if (w === 'THOUSAND' && n) { v += cur * 1000; cur = 0; n++; } else if (w === 'MILLION' && n) { v += cur * 1e6; cur = 0; n++; } else break;
    }
    return n ? { v: v + cur, n } : null;
  }
  const fmtN = v => v >= 1000 ? v.toLocaleString('en-US') : String(v);
  // a scene plan for a clip when Claude is not available: numbers, Bible references, concept tags and key phrases
  function autoBeats(words, start, end) {
    const ws = words.filter(w => w.s >= start - 0.05 && w.s < end && !FILLER.has(w.w)), groups = []; let cur = [];
    ws.forEach((w, i) => { const gap = i && w.s - ws[i - 1].e > 0.55; if (cur.length && ((gap && cur.length >= 6) || cur.length >= 16 || w.s - cur[0].s > 6.5)) { groups.push(cur); cur = []; } cur.push(w); });
    if (cur.length) groups.push(cur);
    const beats = [], big = []; let lastKind = '';
    for (const g of groups) {
      let b = null;
      for (let i = 0; i < g.length && !b; i++) {
        const w = W_(g[i].w);
        if (BOOKS.includes(w)) { const c = readNum(g, i + 1); if (c) { let ref = w + ' ' + c.v, j = i + 1 + c.n; if (g[j] && /^(VERSE|VERSES|COLON)$/.test(W_(g[j].w))) j++; const v = readNum(g, j); if (v) ref += ':' + v.v; b = { t: g[i].s, kind: 'verse', a: ref, b: g.slice(j + (v ? v.n : 0)).slice(0, 8).map(x => x.w).join(' ') }; } }
      }
      for (let i = 0; i < g.length && !b; i++) {
        const w = W_(g[i].w), o = ORD[w], r = o ? null : readNum(g, i);
        if (o && g[i + 1] && !(i && /^(AT|THE)$/.test(W_(g[i - 1].w))) && !(W_(g[i + 1].w) === 'OF' && g[i + 2] && W_(g[i + 2].w) === 'ALL')) { const lab = g.slice(i + 1).find(x => !STOP.has(W_(x.w))); b = { t: g[i].s, kind: 'number', a: '#' + o, b: lab ? W_(lab.w) : 'POINT' }; big.push({ t: g[i].s, w: g[i].w }); }
        else if (r && (r.v >= 2 || r.n > 1) && W_(g[i].w) !== 'ONE') { const lab = g.slice(i + r.n).find(x => !STOP.has(W_(x.w))); b = { t: g[i].s, kind: 'number', a: fmtN(r.v), b: lab ? W_(lab.w) : '' }; big.push({ t: g[i + r.n - 1].s, w: g[i + r.n - 1].w }); }
      }
      if (!b && lastKind !== 'scene') {
        const k = g.find(x => WORD2SCENE[W_(x.w)] && !STOP.has(W_(x.w)));
        if (k) { const i = g.indexOf(k), ok = x => x && !STOP.has(W_(x.w)) && W_(x.w).length > 2, nx = g.slice(i + 1, i + 3).find(ok), pv = ok(g[i - 1]) ? g[i - 1] : null;
          b = { t: k.s, kind: 'scene', a: WORD2SCENE[W_(k.w)], b: [pv, k, nx].filter(Boolean).slice(0, 2).map(x => W_(x.w)).join(' ') }; }
      }
      if (!b) {
        const keys = g.filter(x => WORD2ICON[W_(x.w)] && !STOP.has(W_(x.w)) && W_(x.w).length > 3 && !['LOOK', 'HEAR', 'WORD', 'WORDS', 'TIME', 'READ', 'MAKE', 'TALK'].includes(W_(x.w)));
        if (keys.length && lastKind !== 'tags') b = { t: keys[0].s, kind: 'tags', a: WORD2ICON[W_(keys[0].w)], b: [...new Set(keys.map(x => W_(x.w)))].slice(0, 2).join(', ') };
      }
      if (!b) {
        let best = [], run = [];
        for (const x of g) { if (!STOP.has(W_(x.w)) && W_(x.w).length > 2) { run.push(x); if (run.length > best.length) best = run.slice(); } else run = []; }
        if (best.length) b = { t: best[0].s, kind: 'card', a: lastKind === 'card' ? 'REMEMBER THIS' : 'KEY IDEA', b: best.slice(0, 4).map(x => W_(x.w)).join(' ') };
      }
      if (b) { b.t = Math.max(start, g[0].s); beats.push(b); lastKind = b.kind; }
      const c = g.filter(x => !STOP.has(W_(x.w)) && W_(x.w).length > 3).pop(); if (c && !big.some(k => Math.abs(k.t - c.s) < 2)) big.push({ t: c.s, w: c.w });
    }
    return { beats, big };
  }
  // the scene list as editable text, times in seconds from the clip start
  function beatsToText(plan, start) {
    const r = t => (Math.max(0, t - start)).toFixed(1);
    return [...plan.beats.map(b => `${r(b.t)} | ${b.kind} | ${b.a} | ${b.b}`), ...plan.big.map(k => `${r(k.t)} | big | ${W_(k.w)}`)].sort((a, b) => parseFloat(a) - parseFloat(b)).join('\n');
  }
  function textToBeats(text) {
    const beats = [], big = [];
    for (const line of text.split('\n')) {
      const p = line.split('|').map(s => s.trim()); if (p.length < 3 || !isFinite(parseFloat(p[0]))) continue;
      const t = parseFloat(p[0]), kind = p[1].toLowerCase();
      if (kind === 'big') big.push({ t, w: p[2].toUpperCase() });
      else if (['card', 'tags', 'number', 'tiles', 'compare', 'verse', 'quote', 'scene'].includes(kind)) beats.push({ t, kind, a: p[2] || '', b: p.slice(3).join(' | ') });
    }
    return { beats: beats.sort((a, b) => a.t - b.t), big };
  }

  function blobBg(g, M, dark, t, seed) {
    if (dark) { const gr = g.createLinearGradient(0, 0, W * 0.3, H); gr.addColorStop(0, M.dark[0]); gr.addColorStop(1, M.dark[1]); g.fillStyle = gr; }
    else g.fillStyle = M.light;
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 3; i++) {
      const x = W * (0.2 + 0.6 * ((Math.sin(seed * 3.1 + i * 2.3) + 1) / 2)) + Math.sin(t * 0.15 + i) * 40, y = H * (0.2 + 0.25 * i) + Math.cos(t * 0.12 + i * 1.7) * 50;
      const rg = g.createRadialGradient(x, y, 0, x, y, 520);
      if (dark) { rg.addColorStop(0, 'rgba(255,255,255,0.07)'); rg.addColorStop(1, 'rgba(255,255,255,0)'); } else { rg.addColorStop(0, M.blob + '33'); rg.addColorStop(1, M.blob + '00'); }
      g.fillStyle = rg; g.fillRect(0, 0, W, H);
    }
  }
  function mHeader(g, st, ink, line) {
    const th = st.theme, L = img(th.logo === 'pod' ? 'podLogo' : 'acadBadge');
    if (L) { const h = 92, w = h * L.width / L.height; g.drawImage(L, 56, 58, w, h); }
    g.fillStyle = ink; g.globalAlpha = .75; g.font = `700 22px ${MONO}`; g.textAlign = 'left';
    const lab = (CTA[th.group].label + (st.series ? '  ·  ' + st.series.toUpperCase() : '')).slice(0, 56);
    g.fillText(lab, 190, 100); g.globalAlpha = .5; g.font = `400 20px ${MONO}`;
    g.fillText(th.group === 'academy' ? 'ACADEMY.CHARISFOLKS.ORG' : 'SPOTIFY  ·  CHARISFOLKS.ORG', 190, 132);
    g.globalAlpha = .25; g.fillStyle = line; g.fillRect(56, 172, W - 112, 3); g.globalAlpha = 1;
  }
  // words of the current phrase typed in the upper left as they are spoken; key words land big in the accent colour
  function kinetic(g, st, t, ink, acc) {
    const ph = st.phrases.find(p => t >= p.s - 0.05 && t < p.until); if (!ph) return;
    const x0 = 64, maxW = W - 128; let x = x0, y = 300; const size = 60, lh = 74;
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    for (const w of ph.words) {
      if (t < w.s - 0.02) break;
      const a = calm((t - w.s) / 0.3), isBig = st.bigSet.has(w.s.toFixed(2)) && y < 640;
      if (isBig) {
        const word = w.w.charAt(0) + w.w.slice(1).toLowerCase(), bs = fitFont(g, word, SERIF, '900', maxW, 1, 150, 64).size; g.font = `900 ${bs}px ${SERIF}`;
        if (x > x0) { x = x0; y += lh; } y += bs * 0.78;
        g.save(); g.globalAlpha = a; g.fillStyle = acc; g.translate(0, (1 - a) * 16); g.fillText(word, x0, y); g.restore();
        y += size + 24; x = x0; continue;
      }
      g.font = `900 ${size}px Montserrat`; const ww = g.measureText(w.w).width;
      if (x + ww > x0 + maxW) { x = x0; y += lh; }
      if (y > 860) break;
      g.save(); g.globalAlpha = a; g.fillStyle = ink; g.translate(0, (1 - a) * 10); g.fillText(w.w, x, y); g.restore();
      x += ww + 18;
      if (y > 820) break;
    }
  }
  // small word-by-word captions low on the screen, with the current word bold
  function lowCaps(g, st, t, ink) {
    const c = st.chunks.find(k => t >= k.s - 0.05 && t < k.until); if (!c) return;
    const items = c.words.filter(w => t >= w.s - 0.03).map(w => { const on = t < (c.words[c.words.indexOf(w) + 1]?.s ?? c.until); const big = st.bigSet.has(w.s.toFixed(2)); return { w, on, big, f: big ? `900 76px Montserrat` : on ? `800 46px Montserrat` : `500 38px Montserrat` }; });
    let tot = 0; items.forEach(it => { g.font = it.f; it.wd = g.measureText(it.big ? it.w.w.toLowerCase() + '.' : it.w.w.toLowerCase()).width; tot += it.wd + 22; });
    let x = (W - tot + 22) / 2; const y = 1560; g.textAlign = 'left';
    for (const it of items) { g.font = it.f; g.fillStyle = ink; g.globalAlpha = it.on || it.big ? 1 : 0.8; g.fillText(it.big ? it.w.w.toLowerCase() + '.' : it.w.w.toLowerCase(), x, y); x += it.wd + 22; }
    g.globalAlpha = 1;
  }
  function shadowed(g, fn) { g.save(); g.shadowColor = 'rgba(0,0,0,.16)'; g.shadowBlur = 50; g.shadowOffsetY = 20; fn(); g.restore(); }
  function pill(g, x, y, text, bg, fg, size = 34) {
    g.font = `900 ${size}px Montserrat`; const w = g.measureText(text).width + size * 1.3, h = size * 1.75;
    shadowed(g, () => { g.fillStyle = bg; rr(g, x, y - h / 2, w, h, h / 2); g.fill(); });
    g.fillStyle = fg; g.textAlign = 'left'; g.fillText(text, x + size * 0.65, y + size * 0.36); return w;
  }
  /* ================= ILLUSTRATED SCENES: calm, flat drawings in the theme colours ================= */
  // each scene draws inside a w x h panel centred on the origin; p = entrance (0..1), t = seconds since the scene began
  const SC = {};
  const light = c => { if (!c || c[0] !== '#') return false; const n = parseInt(c.slice(1), 16); return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) > 170; };
  const sm = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const col = (c, a) => { if (c[0] !== '#') return c; const n = parseInt(c.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  function strokeIt(g, c, w) { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(); }
  function rays(g, x, y, r0, r1, n, rot, c, a) { g.save(); g.translate(x, y); g.rotate(rot); g.strokeStyle = col(c, a); g.lineWidth = 10; g.lineCap = 'round'; for (let i = 0; i < n; i++) { const q = i / n * Math.PI * 2; g.beginPath(); g.moveTo(Math.cos(q) * r0, Math.sin(q) * r0); g.lineTo(Math.cos(q) * r1, Math.sin(q) * r1); g.stroke(); } g.restore(); }
  function glow(g, x, y, r, c, a) { const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col(c, a)); rg.addColorStop(1, col(c, 0)); g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2); }
  function hills(g, w, h, y, c) { g.beginPath(); g.moveTo(-w / 2, h / 2); g.lineTo(-w / 2, y + 30); g.bezierCurveTo(-w / 4, y - 40, -w / 10, y - 30, 0, y + 10); g.bezierCurveTo(w / 6, y + 50, w / 3, y - 50, w / 2, y); g.lineTo(w / 2, h / 2); g.closePath(); g.fillStyle = c; g.fill(); }
  SC.sunrise = (g, w, h, p, t, C) => {
    const hy = h * 0.18, sy = hy - 20 - 150 * p;
    glow(g, 0, sy, 420, C.acc, 0.35 * p);
    g.save(); g.beginPath(); g.rect(-w / 2, -h / 2, w, hy + h / 2); g.clip();
    rays(g, 0, sy, 170, 260 + 20 * Math.sin(t * 1.2), 14, t * 0.08, C.acc, 0.55 * p);
    g.beginPath(); g.arc(0, sy, 140, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); g.restore();
    hills(g, w, h, hy, C.ink);
    g.globalAlpha *= 0.4; hills(g, w * 1.2, h, hy + 70, C.soft); g.globalAlpha /= 0.4;
  };
  SC.cross = (g, w, h, p, t, C) => {
    const base = h * 0.26; glow(g, 0, -40, 360, C.acc, 0.4 * sm(0.3, 1, p));
    rays(g, 0, -60, 220, 300 + 15 * Math.sin(t), 18, t * 0.05, C.acc, 0.4 * sm(0.4, 1, p));
    const v = sm(0, 0.6, p), hz = sm(0.45, 1, p);
    g.fillStyle = C.ink; rr(g, -26, base - 430 * v, 52, 430 * v, 10); g.fill();
    if (hz > 0) { rr(g, -150 * hz, base - 330, 300 * hz, 50, 10); g.fill(); }
    g.beginPath(); g.ellipse(0, base + 40, w * 0.42, 60, 0, Math.PI, 0); g.fillStyle = C.acc; g.fill();
    g.fillStyle = C.ink; g.fillRect(-w / 2, base + 40, w, h / 2 - base - 40);
  };
  SC.bible = (g, w, h, p, t, C) => {
    const y = 120; glow(g, 0, y - 160, 330, C.acc, 0.45 * p); rays(g, 0, y - 60, 170, 250 + 12 * Math.sin(t * 1.3), 11, -Math.PI / 2 + Math.sin(t * 0.4) * 0.05, C.acc, 0.5 * p);
    const pw = 260, open = sm(0, 0.7, p);
    for (const s of [-1, 1]) {
      g.save(); g.scale(s, 1); g.beginPath(); g.moveTo(0, y - 110); g.bezierCurveTo(80, y - 140 * open - 20, 180, y - 140 * open - 10, pw, y - 120 * open); g.lineTo(pw, y + 70); g.bezierCurveTo(180, y + 50, 80, y + 50, 0, y + 80); g.closePath();
      g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 10);
      for (let i = 0; i < 5; i++) { const k = sm(0.4 + i * 0.1, 0.6 + i * 0.1, p); if (!k) continue; g.beginPath(); const ly = y - 70 * open + i * 26; g.moveTo(40, ly); g.lineTo(40 + (pw - 80) * k * (i === 4 ? 0.6 : 1), ly - 6 * open); strokeIt(g, col(C.ink, 0.35), 7); }
      g.restore();
    }
    g.beginPath(); g.moveTo(-pw - 14, y + 80); g.quadraticCurveTo(0, y + 130, pw + 14, y + 80); strokeIt(g, C.acc, 18);
  };
  SC.dove = (g, w, h, p, t, C) => {
    g.save(); g.globalAlpha *= 0.35 * p; g.beginPath(); g.moveTo(-60, -h / 2); g.lineTo(60, -h / 2); g.lineTo(220, h / 2); g.lineTo(-220, h / 2); g.closePath(); const lg = g.createLinearGradient(0, -h / 2, 0, h / 2); lg.addColorStop(0, col(C.acc, 0.9)); lg.addColorStop(1, col(C.acc, 0)); g.fillStyle = lg; g.fill(); g.restore();
    const y = -40 - 120 * (1 - p) + Math.sin(t * 1.4) * 10, f = Math.sin(t * 2.4) * 0.35;
    g.save(); g.translate(0, y); g.fillStyle = C.light;
    for (const s of [-1, 1]) { g.save(); g.scale(s, 1); g.rotate(-f); g.beginPath(); g.moveTo(10, -10); g.bezierCurveTo(90, -120, 200, -130, 260, -100); g.bezierCurveTo(200, -60, 150, -10, 40, 20); g.closePath(); g.fill(); strokeIt(g, C.ink, 8); g.restore(); }
    g.beginPath(); g.ellipse(0, 10, 50, 80, 0, 0, Math.PI * 2); g.fill(); strokeIt(g, C.ink, 8);
    g.beginPath(); g.arc(0, -78, 32, 0, Math.PI * 2); g.fill(); strokeIt(g, C.ink, 8);
    g.beginPath(); g.moveTo(-10, -60); g.lineTo(0, -40); g.lineTo(10, -60); g.fillStyle = C.acc; g.fill();
    g.beginPath(); g.moveTo(-30, 80); g.lineTo(0, 150); g.lineTo(30, 80); g.closePath(); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 8);
    g.restore();
  };
  SC.flame = (g, w, h, p, t, C) => {
    const s = 0.4 + 0.6 * p, fl = Math.sin(t * 7) * 0.04 + Math.sin(t * 11.3) * 0.03; glow(g, 0, 0, 360, C.acc, 0.45 * p);
    const shape = (k, c) => { g.save(); g.translate(0, 180); g.scale(k * s * (1 - fl), k * s * (1 + fl)); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-170, -10, -170, -200, -60, -300); g.bezierCurveTo(-40, -230, -10, -220, 0, -200); g.bezierCurveTo(20, -300, 40, -360, 10, -440); g.bezierCurveTo(160, -360, 190, -160, 140, -60); g.bezierCurveTo(110, -10, 60, 0, 0, 0); g.closePath(); g.fillStyle = c; g.fill(); g.restore(); };
    shape(1, C.acc); shape(0.62, C.light); shape(0.3, col(C.acc, 0.8));
    g.fillStyle = C.ink; rr(g, -150, 190, 300, 36, 18); g.fill();
  };
  SC.path = (g, w, h, p, t, C) => {
    const hy = -h * 0.12; g.fillStyle = col(C.acc, 0.25); g.fillRect(-w / 2, hy, w, h / 2 - hy);
    g.beginPath(); g.arc(0, hy, 90, Math.PI, 0); g.fillStyle = C.acc; g.fill(); glow(g, 0, hy, 300, C.acc, 0.3);
    g.beginPath(); g.moveTo(-14, hy); g.lineTo(14, hy); g.lineTo(w * 0.36, h / 2); g.lineTo(-w * 0.36, h / 2); g.closePath(); g.fillStyle = C.ink; g.fill();
    g.save(); g.clip(); g.strokeStyle = C.light; g.lineCap = 'round';
    for (let i = 0; i < 9; i++) { const z = ((i + t * 0.5) % 9) / 9, y = hy + (h / 2 - hy) * z * z, ww = 3 + 14 * z * z, len = 6 + 50 * z * z; g.globalAlpha = sm(0, 0.15, z) * p; g.lineWidth = ww; g.beginPath(); g.moveTo(0, y); g.lineTo(0, y + len); g.stroke(); }
    g.restore();
    g.fillStyle = C.ink; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * w / 2, hy + 60); g.quadraticCurveTo(s * w * 0.3, hy - 10, s * 60, hy); g.lineTo(s * w / 2, hy); g.fill(); }
  };
  SC.mountain = (g, w, h, p, t, C) => {
    const b = h * 0.35;
    g.beginPath(); g.moveTo(-w / 2, b); g.lineTo(-w * 0.22, -40); g.lineTo(0, b); g.fillStyle = col(C.ink, 0.45); g.fill();
    g.beginPath(); g.moveTo(-w * 0.32, b); g.lineTo(w * 0.08, -h * 0.36); g.lineTo(w * 0.5, b); g.closePath(); g.fillStyle = C.ink; g.fill();
    g.beginPath(); g.moveTo(w * 0.08 - 70, -h * 0.36 + 105); g.lineTo(w * 0.08, -h * 0.36); g.lineTo(w * 0.08 + 70, -h * 0.36 + 105); g.lineTo(w * 0.08 + 30, -h * 0.36 + 80); g.lineTo(w * 0.08, -h * 0.36 + 110); g.lineTo(w * 0.08 - 30, -h * 0.36 + 80); g.closePath(); g.fillStyle = C.light; g.fill();
    // a trail climbing to the top, then a flag
    const pts = [[-w * 0.28, b - 10], [-60, b - 70], [60, b - 130], [-20, b - 210], [80, -h * 0.36 + 150], [w * 0.08, -h * 0.36 + 10]], k = sm(0, 0.8, p) * (pts.length - 1);
    g.beginPath(); g.moveTo(...pts[0]); for (let i = 1; i <= Math.floor(k); i++) g.lineTo(...pts[i]); const i0 = Math.floor(k); if (i0 < pts.length - 1) { const f = k - i0; g.lineTo(pts[i0][0] + (pts[i0 + 1][0] - pts[i0][0]) * f, pts[i0][1] + (pts[i0 + 1][1] - pts[i0][1]) * f); }
    g.setLineDash([2, 22]); strokeIt(g, C.acc, 12); g.setLineDash([]);
    const fk = sm(0.75, 1, p); if (fk) { const x = w * 0.08, y = -h * 0.36; g.fillStyle = C.light; g.fillRect(x - 3, y - 120 * fk, 7, 120 * fk); g.beginPath(); g.moveTo(x + 4, y - 120 * fk); g.quadraticCurveTo(x + 50, y - 120 * fk + 10 + Math.sin(t * 3) * 8, x + 90, y - 105 * fk); g.lineTo(x + 4, y - 70 * fk); g.fillStyle = C.acc; g.fill(); }
  };
  SC.seed = (g, w, h, p, t, C) => {
    const gy = h * 0.22, grow = sm(0.05, 1, p) * (0.8 + 0.2 * sm(0, 6, t));
    g.beginPath(); g.ellipse(0, gy + 40, w * 0.4, 70, 0, Math.PI, 0); g.fillStyle = C.ink; g.fill(); g.fillRect(-w / 2, gy + 40, w, h / 2 - gy - 40);
    const top = gy - 360 * grow, sway = Math.sin(t * 1.1) * 8 * grow;
    g.beginPath(); g.moveTo(0, gy); g.quadraticCurveTo(-20, (gy + top) / 2, sway, top); strokeIt(g, C.acc, 16);
    const leaf = (y, s, k) => { if (k <= 0) return; g.save(); g.translate(sway * 0.5, y); g.scale(s * k, k); g.rotate(-0.4 + Math.sin(t * 1.3 + y) * 0.04); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(40, -70, 130, -70, 170, -20); g.bezierCurveTo(120, 20, 50, 20, 0, 0); g.fillStyle = C.acc; g.fill(); g.beginPath(); g.moveTo(10, -4); g.lineTo(140, -24); strokeIt(g, col(C.light, 0.6), 5); g.restore(); };
    leaf(gy - 120 * grow, 1, sm(0.3, 0.6, p)); leaf(gy - 220 * grow, -1, sm(0.45, 0.75, p)); leaf(top + 30, 0.7, sm(0.65, 0.95, p));
    const bk = sm(0.85, 1, p); if (bk) { g.beginPath(); g.arc(sway, top - 16, 30 * bk, 0, Math.PI * 2); g.fillStyle = C.light; g.fill(); strokeIt(g, C.acc, 8); }
  };
  SC.lamp = (g, w, h, p, t, C) => {
    const fl = 1 + Math.sin(t * 6) * 0.05 + Math.sin(t * 9.7) * 0.04; glow(g, 0, -120, 420 * (0.6 + 0.4 * p) * fl, C.acc, 0.55);
    g.fillStyle = C.light; rr(g, -70, -40, 140, 280, 18); g.fill(); g.fillStyle = col(C.ink, 0.12); g.fillRect(30, -40, 40, 280);
    g.beginPath(); g.moveTo(0, -40); g.lineTo(0, -70); strokeIt(g, C.ink, 8);
    g.save(); g.translate(0, -70); g.scale(fl * p, (2 - fl) * p); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-46, -10, -36, -80, 0, -140); g.bezierCurveTo(36, -80, 46, -10, 0, 0); g.fillStyle = C.acc; g.fill(); g.beginPath(); g.moveTo(0, -6); g.bezierCurveTo(-20, -14, -16, -50, 0, -80); g.bezierCurveTo(16, -50, 20, -14, 0, -6); g.fillStyle = C.light; g.fill(); g.restore();
    g.fillStyle = C.ink; rr(g, -150, 240, 300, 40, 20); g.fill();
  };
  SC.heart = (g, w, h, p, t, C) => {
    const s = (1 + Math.sin(t * 3.2) * 0.035 * sm(0.8, 1, p)) * 1.25; glow(g, 0, 0, 380, C.acc, 0.35 * p);
    g.save(); g.scale(s, s); g.beginPath(); g.moveTo(0, 150); g.bezierCurveTo(-260, -20, -180, -230, 0, -120); g.bezierCurveTo(180, -230, 260, -20, 0, 150); g.closePath();
    const k = sm(0.35, 0.9, p); g.globalAlpha *= k; g.fillStyle = C.acc; g.fill(); g.globalAlpha /= k || 1;
    g.setLineDash([1400 * sm(0, 0.7, p), 1400]); strokeIt(g, C.ink, 12); g.setLineDash([]);
    g.beginPath(); g.moveTo(-110, -60); g.quadraticCurveTo(-120, -110, -70, -120); g.globalAlpha *= k; strokeIt(g, col(C.light, 0.7), 12); g.restore();
  };
  SC.storm = (g, w, h, p, t, C) => {
    const calmK = sm(2.2, 4, t), amp = 34 * (1 - calmK) + 8;
    if (calmK > 0) { g.save(); g.globalAlpha *= calmK; g.beginPath(); g.arc(w * 0.24, -h * 0.22, 80, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); glow(g, w * 0.24, -h * 0.22, 240, C.acc, 0.4); g.restore(); }
    g.save(); g.globalAlpha *= 1 - calmK; g.fillStyle = col(C.ink, 0.55); for (const [x, y, r] of [[-200, -200, 90], [-80, -230, 110], [60, -210, 90], [170, -190, 70]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = col(C.ink, 0.5); g.lineWidth = 6; g.lineCap = 'round'; for (let i = 0; i < 14; i++) { const x = -w / 2 + ((i * 97 + t * 260) % w), y = -140 + ((i * 53 + t * 520) % 260); g.beginPath(); g.moveTo(x, y); g.lineTo(x - 14, y + 40); g.stroke(); }
    g.restore();
    const wave = (yy, ph, c) => { g.beginPath(); g.moveTo(-w / 2, h / 2); for (let x = -w / 2; x <= w / 2; x += 20) g.lineTo(x, yy + Math.sin(x / 70 + t * 1.6 + ph) * amp); g.lineTo(w / 2, h / 2); g.closePath(); g.fillStyle = c; g.fill(); };
    wave(90, 0, col(C.acc, 0.5));
    const by = 60 + Math.sin(t * 1.6 + 0.0) * amp, rot = Math.cos(t * 1.6) * amp / 260;
    g.save(); g.translate(0, by); g.rotate(rot); g.beginPath(); g.moveTo(-150, 0); g.lineTo(150, 0); g.lineTo(100, 60); g.lineTo(-100, 60); g.closePath(); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 9);
    g.fillStyle = C.ink; g.fillRect(-4, -190, 8, 190); g.beginPath(); g.moveTo(8, -180); g.lineTo(110, -20); g.lineTo(8, -20); g.closePath(); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 8); g.restore();
    wave(140, 1.4, C.ink);
  };
  SC.door = (g, w, h, p, t, C) => {
    const dw = 260, dh = 460, o = sm(0.1, 1, p);
    g.save(); g.globalAlpha *= o; g.beginPath(); g.moveTo(-dw / 2, dh / 2 - 40); g.lineTo(dw / 2, dh / 2 - 40); g.lineTo(dw * 1.4, h / 2); g.lineTo(-dw * 1.4, h / 2); g.closePath(); const lg = g.createLinearGradient(0, dh / 2, 0, h / 2); lg.addColorStop(0, col(C.acc, 0.7)); lg.addColorStop(1, col(C.acc, 0)); g.fillStyle = lg; g.fill(); g.restore();
    g.fillStyle = C.acc; g.fillRect(-dw / 2, -dh / 2 - 40, dw, dh); glow(g, 0, -40, 260, C.light, 0.5 * o);
    rays(g, 0, -40, 60, 120, 10, t * 0.1, C.light, 0.5 * o);
    const ow = dw * (1 - 0.8 * o); g.beginPath(); g.moveTo(-dw / 2, -dh / 2 - 40); g.lineTo(-dw / 2 + ow, -dh / 2 - 40 + 30 * o); g.lineTo(-dw / 2 + ow, dh / 2 - 40 - 30 * o); g.lineTo(-dw / 2, dh / 2 - 40); g.closePath(); g.fillStyle = C.ink; g.fill();
    g.beginPath(); g.arc(-dw / 2 + ow - 30 * (1 - o) - 8, -20, 12, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill();
    g.strokeStyle = C.ink; g.lineWidth = 20; g.strokeRect(-dw / 2 - 10, -dh / 2 - 50, dw + 20, dh + 10);
  };
  SC.chains = (g, w, h, p, t, C) => {
    const br = sm(0.55, 0.85, p), link = (x, y, r, c) => { g.save(); g.translate(x, y); g.rotate(r); rr(g, -80, -38, 160, 76, 38); strokeIt(g, c, 22); g.restore(); };
    const gap = 140 * br;
    link(-330 - gap, 0, 0, C.ink); link(-200 - gap, 0, Math.PI / 2 * 0 + 0.0, C.ink);
    g.save(); g.translate(-gap * 0.5, 0); g.rotate(-0.5 * br); g.beginPath(); g.arc(-60, 0, 38, Math.PI / 2, Math.PI * 1.5); g.lineTo(10, -38); strokeIt(g, C.ink, 22); g.restore();
    g.save(); g.translate(gap * 0.5, 0); g.rotate(0.5 * br); g.beginPath(); g.arc(60, 0, 38, -Math.PI / 2, Math.PI / 2); g.lineTo(-10, 38); strokeIt(g, C.ink, 22); g.restore();
    link(200 + gap, 0, 0, C.ink); link(330 + gap, 0, 0, C.ink);
    if (br > 0) { g.save(); g.globalAlpha *= sm(0, 0.3, br) * (1 - sm(0.6, 1, br) * 0.6); rays(g, 0, 0, 40 + 60 * br, 120 + 120 * br, 10, 0.3, C.acc, 1); g.restore(); glow(g, 0, 0, 260, C.acc, 0.5 * br); }
  };
  SC.anchor = (g, w, h, p, t, C) => {
    const sway = Math.sin(t * 1.1) * 0.06; g.save(); g.translate(0, -h / 2 + 30 + (1 - p) * -80); g.rotate(sway);
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 80); g.setLineDash([18, 14]); strokeIt(g, col(C.ink, 0.6), 10); g.setLineDash([]);
    g.translate(0, 150); g.beginPath(); g.arc(0, 0, 40, 0, Math.PI * 2); strokeIt(g, C.ink, 18);
    g.beginPath(); g.moveTo(0, 40); g.lineTo(0, 330); g.moveTo(-110, 110); g.lineTo(110, 110); g.moveTo(-190, 230); g.quadraticCurveTo(-170, 340, 0, 340); g.quadraticCurveTo(170, 340, 190, 230); strokeIt(g, C.ink, 26);
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * 190, 200); g.lineTo(s * 160, 250); g.lineTo(s * 220, 250); g.closePath(); g.fillStyle = C.ink; g.fill(); }
    g.restore();
    g.globalAlpha *= 0.5; g.beginPath(); g.moveTo(-w / 2, -h / 2); for (let x = -w / 2; x <= w / 2; x += 20) g.lineTo(x, -h / 2 + 24 + Math.sin(x / 60 + t * 1.5) * 10); g.lineTo(w / 2, -h / 2); g.fillStyle = C.acc; g.fill(); g.globalAlpha /= 0.5;
  };
  SC.shield = (g, w, h, p, t, C) => {
    g.save(); g.scale(0.8 + 0.2 * p, 0.8 + 0.2 * p); glow(g, 0, 0, 360, C.acc, 0.35 * p);
    const path = () => { g.beginPath(); g.moveTo(0, -250); g.quadraticCurveTo(120, -200, 210, -210); g.quadraticCurveTo(220, 100, 0, 260); g.quadraticCurveTo(-220, 100, -210, -210); g.quadraticCurveTo(-120, -200, 0, -250); g.closePath(); };
    path(); g.fillStyle = C.ink; g.fill(); g.save(); path(); g.clip(); g.fillStyle = C.acc; g.fillRect(0, -260, 230, 530);
    const sx = -400 + ((t * 300) % 1400); g.globalAlpha *= 0.35; g.fillStyle = C.light; g.beginPath(); g.moveTo(sx, -260); g.lineTo(sx + 70, -260); g.lineTo(sx - 60, 270); g.lineTo(sx - 130, 270); g.fill(); g.restore();
    const k = sm(0.4, 1, p); g.fillStyle = C.light; rr(g, -18, -150, 36, 280 * k, 8); g.fill(); if (k > 0.5) { rr(g, -90, -80, 180 * sm(0.5, 1, k), 36, 8); g.fill(); }
    g.restore();
  };
  SC.water = (g, w, h, p, t, C) => {
    const cy = 120; g.fillStyle = col(C.acc, 0.25); g.beginPath(); g.ellipse(0, cy, w * 0.45, 120, 0, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 4; i++) { const k = ((t * 0.35 + i / 4) % 1); g.beginPath(); g.ellipse(0, cy, 40 + 360 * k, 12 + 100 * k, 0, 0, Math.PI * 2); g.globalAlpha = (1 - k) * p; strokeIt(g, C.ink, 8); }
    g.globalAlpha = p; const dy = -260 + ((t * 1.0) % 1.4) / 1.4 * 360, dk = dy < cy - 20 ? 1 : 0;
    if (dk) { g.beginPath(); g.moveTo(0, dy - 60); g.bezierCurveTo(30, dy - 10, 40, dy + 30, 0, dy + 40); g.bezierCurveTo(-40, dy + 30, -30, dy - 10, 0, dy - 60); g.fillStyle = C.acc; g.fill(); }
  };
  SC.crown = (g, w, h, p, t, C) => {
    const y = -120 * (1 - p) + 30; glow(g, 0, y, 360, C.acc, 0.4 * p);
    g.save(); g.translate(0, y); g.beginPath(); g.moveTo(-230, 120); g.lineTo(-250, -110); g.lineTo(-120, 0); g.lineTo(0, -160); g.lineTo(120, 0); g.lineTo(250, -110); g.lineTo(230, 120); g.closePath(); g.fillStyle = C.acc; g.fill(); strokeIt(g, C.ink, 12);
    g.fillStyle = C.ink; rr(g, -240, 120, 480, 60, 14); g.fill();
    for (const [x, yy] of [[-250, -110], [0, -160], [250, -110]]) { g.beginPath(); g.arc(x, yy - 10, 24, 0, Math.PI * 2); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 8); }
    for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(-140 + i * 140, 150, 16, 0, Math.PI * 2); g.fillStyle = i === 1 ? C.acc : C.light; g.fill(); }
    const tw = (x, yy, ph) => { const k = Math.max(0, Math.sin(t * 2.4 + ph)) * p; if (!k) return; g.save(); g.translate(x, yy); g.scale(k, k); g.beginPath(); for (let i = 0; i < 4; i++) { g.lineTo(0, -40); g.lineTo(8, -8); g.rotate(Math.PI / 2); } g.fillStyle = C.light; g.fill(); g.restore(); };
    tw(-300, -200, 0); tw(310, -40, 2); tw(130, -250, 4);
    g.restore();
  };
  SC.stars = (g, w, h, p, t, C) => {
    g.fillStyle = C.ink; rr(g, -w / 2, -h / 2, w, h, 30); g.fill();
    let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60; i++) { const x = (rnd() - 0.5) * w * 0.95, y = (rnd() - 0.5) * h * 0.9, r = 2 + rnd() * 5, ph = rnd() * 6; g.globalAlpha = p * (0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * 2 + ph))); g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = C.light; g.fill(); }
    g.globalAlpha = p; const pts = [[-260, 40], [-150, -60], [-30, -20], [80, -140], [200, -90], [260, 60]], k = sm(0.2, 1, p) * (pts.length - 1);
    g.beginPath(); g.moveTo(...pts[0]); for (let i = 1; i <= Math.floor(k); i++) g.lineTo(...pts[i]); strokeIt(g, col(C.acc, 0.8), 5);
    pts.forEach(([x, y], i) => { if (i > k + 0.01) return; g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); glow(g, x, y, 50, C.acc, 0.5); });
    const sh = (t * 0.45) % 3; if (sh < 0.6) { const q = sh / 0.6, x = -w * 0.4 + w * 0.6 * q, y = -h * 0.4 + h * 0.25 * q; g.globalAlpha = p * (1 - q); g.beginPath(); g.moveTo(x, y); g.lineTo(x - 120, y - 50); strokeIt(g, C.light, 5); }
  };
  SC.hourglass = (g, w, h, p, t, C) => {
    const k = clamp(0.15 + t / 8, 0, 0.95), H2 = 240, W2 = 170;
    g.fillStyle = C.ink; rr(g, -W2 - 40, -H2 - 40, 2 * W2 + 80, 40, 14); g.fill(); rr(g, -W2 - 40, H2, 2 * W2 + 80, 40, 14); g.fill();
    g.beginPath(); g.moveTo(-W2, -H2); g.lineTo(W2, -H2); g.bezierCurveTo(W2, -60, 18, -30, 18, 0); g.bezierCurveTo(18, 30, W2, 60, W2, H2); g.lineTo(-W2, H2); g.bezierCurveTo(-W2, 60, -18, 30, -18, 0); g.bezierCurveTo(-18, -30, -W2, -60, -W2, -H2); g.closePath();
    g.fillStyle = col(C.light, 0.35); g.fill(); strokeIt(g, C.ink, 10);
    g.save(); g.clip(); g.fillStyle = C.acc; const top = -H2 + (H2 - 20) * k; g.fillRect(-W2, top, 2 * W2, -top); const bh = (H2 - 20) * k; g.beginPath(); g.moveTo(-W2, H2); g.lineTo(-W2 + 30, H2 - bh * 0.8); g.quadraticCurveTo(0, H2 - bh * 1.3, W2 - 30, H2 - bh * 0.8); g.lineTo(W2, H2); g.fill();
    g.fillRect(-4, 0, 8, H2 - bh); g.restore();
  };
  SC.tree = (g, w, h, p, t, C) => {
    const gy = h * 0.12, k = sm(0, 0.7, p), r = sm(0.3, 1, p);
    g.fillStyle = col(C.ink, 0.25); g.fillRect(-w / 2, gy, w, h / 2 - gy);
    const roots = [[-200, 160], [-90, 230], [30, 250], [160, 200], [240, 120]];
    for (const [x, y] of roots) { g.beginPath(); g.moveTo(0, gy); g.quadraticCurveTo(x * 0.3, gy + y * 0.6, x * r, gy + y * r); strokeIt(g, C.ink, 12); }
    g.fillStyle = C.ink; g.beginPath(); g.moveTo(-34, gy); g.lineTo(-18, gy - 200 * k); g.lineTo(18, gy - 200 * k); g.lineTo(34, gy); g.fill();
    const sway = Math.sin(t * 0.9) * 6;
    for (const [x, y, rad, c] of [[-130, -190, 100, C.acc], [120, -200, 105, C.acc], [0, -270, 125, C.acc], [-50, -300, 34, col(C.light, 0.3)]]) { const q = sm(0.2, 0.9, p); g.beginPath(); g.arc(x + sway, gy + y * k, rad * q, 0, Math.PI * 2); g.fillStyle = c; g.fill(); }
  };
  SC.people = (g, w, h, p, t, C) => {
    const n = 5, xs = [-300, -150, 0, 150, 300], hs = [0.9, 1, 1.12, 1, 0.9];
    g.beginPath(); g.ellipse(0, 40, 360, 300, 0, Math.PI * 1.08, Math.PI * 1.92); g.setLineDash([2, 22]); strokeIt(g, col(C.acc, sm(0.6, 1, p)), 10); g.setLineDash([]);
    for (let i = 0; i < n; i++) {
      const k = sm(i * 0.12, i * 0.12 + 0.4, p); if (!k) continue; const s = hs[i], x = xs[i], bob = Math.sin(t * 1.5 + i) * 4;
      g.save(); g.globalAlpha *= k; g.translate(x, 220 + (1 - k) * 40 + bob); g.scale(s, s);
      g.fillStyle = i === 2 ? C.acc : C.ink; g.beginPath(); g.moveTo(-70, 0); g.quadraticCurveTo(-70, -160, 0, -160); g.quadraticCurveTo(70, -160, 70, 0); g.closePath(); g.fill();
      g.beginPath(); g.arc(0, -215, 48, 0, Math.PI * 2); g.fill(); g.restore();
    }
    g.save(); g.globalAlpha *= sm(0.7, 1, p); g.translate(0, -230); g.scale(0.5, 0.5); g.beginPath(); g.moveTo(0, 50); g.bezierCurveTo(-130, -20, -90, -120, 0, -60); g.bezierCurveTo(90, -120, 130, -20, 0, 50); g.fillStyle = C.acc; g.fill(); g.restore();
  };
  SC.bread = (g, w, h, p, t, C) => {
    g.fillStyle = col(C.ink, 0.25); rr(g, -w * 0.42, 150, w * 0.84, 30, 15); g.fill();
    g.save(); g.translate(-130, 80 + (1 - p) * 30); g.beginPath(); g.ellipse(0, 0, 190, 80, 0, Math.PI, 0); g.lineTo(190, 60); g.lineTo(-190, 60); g.closePath(); g.fillStyle = C.acc; g.fill(); strokeIt(g, C.ink, 10);
    for (const x of [-90, -20, 50]) { g.beginPath(); g.moveTo(x, -50); g.lineTo(x + 40, -20); strokeIt(g, col(C.light, 0.8), 8); } g.restore();
    g.save(); g.translate(180, 0 + (1 - p) * 30); g.beginPath(); g.moveTo(-90, -120); g.lineTo(90, -120); g.quadraticCurveTo(90, 10, 0, 20); g.quadraticCurveTo(-90, 10, -90, -120); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 10);
    g.beginPath(); g.moveTo(-80, -80); g.lineTo(80, -80); g.quadraticCurveTo(74, 8, 0, 14); g.quadraticCurveTo(-74, 8, -80, -80); g.fillStyle = '#8f1d2c'; g.fill();
    g.fillStyle = C.ink; g.fillRect(-8, 20, 16, 110); rr(g, -70, 130, 140, 24, 12); g.fill(); g.restore();
    for (let i = 0; i < 3; i++) { const x = -190 + i * 60, ph = t * 1.2 + i; g.save(); g.globalAlpha *= p * (0.35 + 0.25 * Math.sin(ph)); g.beginPath(); g.moveTo(x, -30); g.bezierCurveTo(x - 30, -90, x + 30, -130, x, -200 - 10 * Math.sin(ph)); strokeIt(g, C.ink, 8); g.restore(); }
  };
  SC.key = (g, w, h, p, t, C) => {
    const k = sm(0, 0.7, p), un = sm(0.75, 1, p);
    g.save(); g.translate(180, -20); g.fillStyle = C.ink; rr(g, -120, -40, 240, 230, 30); g.fill();
    g.beginPath(); g.moveTo(-80, -40); g.lineTo(-80, -110 - 40 * un); g.arc(0, -110 - 40 * un, 80, Math.PI, 0); g.lineTo(80, -40 - 60 * un); strokeIt(g, C.ink, 30);
    g.beginPath(); g.arc(0, 50, 26, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); g.fillRect(-10, 60, 20, 60); g.restore();
    g.save(); g.translate(-420 + 420 * k, 70); g.rotate(un * Math.PI / 2 * 0.5); g.beginPath(); g.arc(-200, 0, 60, 0, Math.PI * 2); strokeIt(g, C.acc, 26); g.beginPath(); g.moveTo(-140, 0); g.lineTo(150, 0); g.moveTo(90, 0); g.lineTo(90, 50); g.moveTo(140, 0); g.lineTo(140, 40); strokeIt(g, C.acc, 26); g.restore();
    if (un) glow(g, 180, 30, 300, C.acc, 0.4 * un);
  };
  SC.world = (g, w, h, p, t, C) => {
    const R = 260; glow(g, 0, 0, 400, C.acc, 0.3 * p); g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill();
    g.save(); g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.clip();
    for (let i = 0; i < 6; i++) { const ph = ((i / 6 + t * 0.05) % 1) * Math.PI, rx = Math.abs(Math.cos(ph)) * R; g.beginPath(); g.ellipse(0, 0, rx, R, 0, 0, Math.PI * 2); strokeIt(g, col(C.light, 0.5), 5); }
    for (const y of [-150, -60, 30, 120]) { const rx = Math.sqrt(Math.max(0, R * R - y * y)); g.beginPath(); g.moveTo(-rx, y); g.lineTo(rx, y); strokeIt(g, col(C.light, 0.4), 5); }
    g.fillStyle = C.ink; const off = (t * 40) % (R * 4); for (const [x, y, a, b] of [[-120, -80, 90, 60], [100, 40, 120, 80], [-40, 140, 70, 40]]) { for (const d of [0, R * 4]) { g.beginPath(); g.ellipse(((x + off + R * 2) % (R * 4)) - R * 2 - d + R * 0, y, a, b, 0.3, 0, Math.PI * 2); g.fill(); } }
    g.restore(); g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); strokeIt(g, C.ink, 10);
    const q = t * 0.6; g.beginPath(); g.ellipse(0, 0, R + 70, 90, -0.35, 0, Math.PI * 2); strokeIt(g, col(C.ink, 0.35), 4);
    g.beginPath(); g.arc(Math.cos(q) * (R + 70) * Math.cos(-0.35) - Math.sin(q) * 90 * Math.sin(-0.35), Math.cos(q) * (R + 70) * Math.sin(-0.35) + Math.sin(q) * 90 * Math.cos(-0.35), 16, 0, Math.PI * 2); g.fillStyle = C.light; g.fill();
  };
  // scenes drawn from Victor's books (God's Purpose for You, Be Focused & Valuable, 20 Healing Scriptures, Your Quiet Time with God, Relationship Nuggets, 7 Christian FAQs)
  SC.net = (g, w, h, p, t, C) => {   // cast the net on the right side (John 21:6)
    const sea = 20; g.fillStyle = col(C.acc, 0.3); g.fillRect(-w / 2, sea, w, h / 2 - sea);
    for (let i = 0; i < 3; i++) { g.beginPath(); for (let x = -w / 2; x <= w / 2; x += 20) g.lineTo(x, sea + 40 + i * 60 + Math.sin(x / 60 + t * 1.3 + i) * 6); strokeIt(g, col(C.light, 0.35), 5); }
    const bob = Math.sin(t * 1.3) * 6; g.save(); g.translate(-170, sea - 10 + bob);
    g.beginPath(); g.moveTo(-170, -40); g.lineTo(170, -40); g.lineTo(120, 30); g.lineTo(-130, 30); g.closePath(); g.fillStyle = C.ink; g.fill();
    g.fillRect(-6, -230, 12, 190); g.beginPath(); g.moveTo(10, -220); g.lineTo(120, -60); g.lineTo(10, -60); g.closePath(); g.fillStyle = C.light; g.fill(); g.restore();
    const k = sm(0, 0.8, p), full = sm(0.5, 1, p), nx = 0, ny = sea + bob - 30;   // net on the right side, filling with fish
    g.save(); g.beginPath(); g.moveTo(nx, ny); g.quadraticCurveTo(nx + 160 * k, ny + 40, nx + 300 * k, ny + 30 + 200 * k); g.quadraticCurveTo(nx + 140 * k, ny + 260 * k, nx - 20, ny + 150 * k); g.closePath();
    g.save(); g.clip(); g.strokeStyle = col(C.light, 0.7); g.lineWidth = 3; for (let i = -10; i < 20; i++) { g.beginPath(); g.moveTo(nx + i * 26, ny - 10); g.lineTo(nx + i * 26 + 260, ny + 300); g.stroke(); g.beginPath(); g.moveTo(nx + i * 26, ny + 300); g.lineTo(nx + i * 26 + 260, ny - 10); g.stroke(); }
    let s = 3; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 16; i++) { if (rnd() > full) continue; const x = nx + 40 + rnd() * 220, y = ny + 60 + rnd() * 160, d = rnd() > .5 ? 1 : -1; g.save(); g.translate(x + Math.sin(t * 3 + i) * 4, y); g.scale(d, 1); g.beginPath(); g.ellipse(0, 0, 30, 13, 0, 0, Math.PI * 2); g.fillStyle = i % 3 ? C.acc : C.light; g.fill(); g.beginPath(); g.moveTo(-26, 0); g.lineTo(-44, -12); g.lineTo(-44, 12); g.closePath(); g.fill(); g.restore(); }
    g.restore(); strokeIt(g, C.light, 6); g.restore();
  };
  SC.hands = (g, w, h, p, t, C) => {   // in His hands; healing hands
    const y = 150, k = sm(0, 0.7, p); glow(g, 0, y - 140, 320, C.acc, 0.5 * sm(0.3, 1, p));
    const orb = sm(0.35, 1, p), fl = 1 + Math.sin(t * 2) * 0.04; g.beginPath(); g.arc(0, y - 150, 70 * orb * fl, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); rays(g, 0, y - 150, 100, 150, 12, t * 0.12, C.acc, 0.6 * orb);
    for (const s of [-1, 1]) {
      g.save(); g.translate(s * (170 - 50 * k), y + (1 - k) * 40); g.scale(s, 1);
      g.beginPath(); g.moveTo(-160, 120); g.quadraticCurveTo(-170, 20, -120, -10); g.lineTo(-20, -60); g.quadraticCurveTo(10, -78, 20, -50); g.quadraticCurveTo(20, -30, -40, 0); g.lineTo(60, -20); g.quadraticCurveTo(110, -20, 110, 20); g.quadraticCurveTo(100, 70, 20, 90); g.lineTo(-60, 120); g.closePath();
      g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 9); g.restore();
    }
  };
  SC.vision = (g, w, h, p, t, C) => {   // write the vision, make it plain (Habakkuk 2:2)
    g.save(); g.rotate(-0.04); g.fillStyle = C.light; rr(g, -240, -270, 480, 540, 34); g.fill(); strokeIt(g, C.ink, 10);
    g.fillStyle = C.acc; rr(g, -240, -270, 480, 90, 34); g.fill(); g.fillStyle = C.light; g.font = '900 40px Montserrat'; g.textAlign = 'left'; g.fillText('THE VISION', -200, -210);
    for (let i = 0; i < 4; i++) { const y = -120 + i * 95, k = sm(0.15 + i * 0.18, 0.35 + i * 0.18, p);
      g.lineWidth = 7; g.strokeStyle = C.ink; g.strokeRect(-195, y - 26, 52, 52);
      if (k) { g.beginPath(); g.moveTo(-185, y); g.lineTo(-172, y + 14 * Math.min(1, k * 2)); if (k > .5) g.lineTo(-172 + 36 * (k - .5) * 2, y - 22 * (k - .5) * 2); strokeIt(g, C.acc, 10); }
      g.beginPath(); g.moveTo(-110, y); g.lineTo(-110 + (i === 3 ? 220 : 300), y); strokeIt(g, col(C.ink, 0.25 + 0.5 * k), 14); }
    g.restore();
    const px = 210 + Math.sin(t * 3) * 6, py = 200 - p * 40; g.save(); g.translate(px, py); g.rotate(-0.7); g.fillStyle = C.ink; rr(g, -14, -150, 28, 200, 8); g.fill(); g.beginPath(); g.moveTo(-14, 50); g.lineTo(0, 86); g.lineTo(14, 50); g.fillStyle = C.acc; g.fill(); g.restore();
  };
  SC.target = (g, w, h, p, t, C) => {   // focus: one purpose at a time
    const R = 230; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(60, 0, R * (1 - i / 5), 0, Math.PI * 2); g.fillStyle = i % 2 ? '#ffffff' : C.acc; g.fill(); if (i % 2) strokeIt(g, col(C.ink === '#ffffff' ? '#000000' : C.ink, 0.15), 4); }
    g.beginPath(); g.arc(60, 0, R * 0.2, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill();
    let s = 5; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647; g.save(); g.globalAlpha *= 1 - sm(0.2, 0.9, p);
    for (let i = 0; i < 8; i++) { const a = rnd() * 6.28, d = 300 + rnd() * 80; g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d * 0.6, 18 + rnd() * 18, 0, Math.PI * 2); g.fillStyle = col(C.ink, 0.35); g.fill(); } g.restore();
    const k = sm(0.2, 0.75, p), ax = -w / 2 - 100 + (w / 2 + 160) * k, hit = k >= 1, wob = hit ? Math.sin(t * 30) * 4 * Math.exp(-(t - 0.85) * 4) : 0;
    g.save(); g.translate(ax, wob); g.beginPath(); g.moveTo(-300, 0); g.lineTo(0, 0); strokeIt(g, C.ink, 12); g.beginPath(); g.moveTo(0, 0); g.lineTo(-40, -22); g.lineTo(-40, 22); g.closePath(); g.fillStyle = C.ink; g.fill();
    for (const d of [-1, 1]) { g.beginPath(); g.moveTo(-300, 0); g.lineTo(-340, d * 34); g.lineTo(-280, d * 34); g.lineTo(-250, 0); g.closePath(); g.fillStyle = C.acc; g.fill(); } g.restore();
    if (hit) rays(g, 60, 0, 60, 110, 8, 0.2, C.light, 0.7 * (1 - sm(1, 2, t)));
  };
  SC.healing = (g, w, h, p, t, C) => {   // by His stripes you are healed: a weak pulse becomes strong
    glow(g, 0, 0, 380, C.acc, 0.3 * p); const strong = sm(0.3, 1, p), k = sm(0, 0.9, p);
    g.save(); g.translate(0, -60); g.scale(0.9 + 0.08 * strong * (1 + Math.sin(t * 6) * 0.3), 0.9 + 0.08 * strong * (1 + Math.sin(t * 6) * 0.3)); g.beginPath(); g.moveTo(0, 110); g.bezierCurveTo(-200, -10, -140, -170, 0, -90); g.bezierCurveTo(140, -170, 200, -10, 0, 110); g.fillStyle = C.acc; g.fill();
    g.fillStyle = C.light; rr(g, -18, -80, 36, 130, 8); g.fill(); rr(g, -60, -40, 120, 36, 8); g.fill(); g.restore();
    g.beginPath(); const y0 = 190, L = w * 0.86, x0 = -L / 2;
    for (let i = 0; i <= 200 * k; i++) { const x = x0 + L * i / 200, ph = ((i / 200) * 4 + t * 0.6) % 1, a = ph > 0.4 && ph < 0.55 ? Math.sin((ph - 0.4) / 0.15 * Math.PI * 2) * (20 + 90 * strong) : 0; i ? g.lineTo(x, y0 - a) : g.moveTo(x, y0 - a); }
    strokeIt(g, C.ink, 9);
  };
  SC.quiettime = (g, w, h, p, t, C) => {   // rising early to pray in a solitary place (Mark 1:35)
    const wx = -120, wy = -60, ww = 360, wh = 380;
    g.save(); g.beginPath(); g.rect(wx - ww / 2, wy - wh / 2, ww, wh); g.clip(); g.fillStyle = col(C.acc, 0.35); g.fillRect(wx - ww / 2, wy - wh / 2, ww, wh);
    const sy = wy + 120 - 120 * p; glow(g, wx, sy, 220, C.acc, 0.6); g.beginPath(); g.arc(wx, sy, 60, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill();
    g.beginPath(); g.moveTo(wx - ww / 2, wy + 140); g.quadraticCurveTo(wx, wy + 90, wx + ww / 2, wy + 130); g.lineTo(wx + ww / 2, wy + wh / 2); g.lineTo(wx - ww / 2, wy + wh / 2); g.fillStyle = C.ink; g.fill(); g.restore();
    g.strokeStyle = C.ink; g.lineWidth = 16; g.strokeRect(wx - ww / 2, wy - wh / 2, ww, wh); g.beginPath(); g.moveTo(wx, wy - wh / 2); g.lineTo(wx, wy + wh / 2); g.moveTo(wx - ww / 2, wy); g.lineTo(wx + ww / 2, wy); strokeIt(g, C.ink, 10);
    g.fillStyle = C.ink; g.fillRect(-w / 2, 170, w, 26);
    g.save(); g.translate(230, 160); g.fillStyle = C.light; g.beginPath(); g.moveTo(-130, 0); g.lineTo(0, -12); g.lineTo(130, 0); g.lineTo(130, -8); g.lineTo(0, -20); g.lineTo(-130, -8); g.fill();
    g.beginPath(); g.moveTo(-130, -8); g.lineTo(-110, -90); g.lineTo(0, -100); g.lineTo(0, -20); g.closePath(); g.moveTo(130, -8); g.lineTo(110, -90); g.lineTo(0, -100); g.lineTo(0, -20); g.closePath(); g.fill(); strokeIt(g, C.ink, 6);
    for (let i = 0; i < 3; i++) { const k = sm(0.3 + i * 0.2, 0.5 + i * 0.2, p); if (!k) continue; g.beginPath(); g.moveTo(20, -78 + i * 18); g.lineTo(20 + 80 * k, -80 + i * 18); strokeIt(g, col(C.acc, 0.9), 5); } g.restore();
    g.save(); g.translate(400, 120); g.fillStyle = C.acc; rr(g, -40, -60, 80, 80, 12); g.fill(); g.beginPath(); g.arc(46, -22, 20, -1.4, 1.4); strokeIt(g, C.acc, 9);
    for (let i = 0; i < 2; i++) { g.save(); g.globalAlpha *= 0.4 + 0.3 * Math.sin(t * 1.5 + i); g.beginPath(); g.moveTo(-14 + i * 26, -70); g.bezierCurveTo(-30 + i * 26, -100, 0 + i * 26, -120, -14 + i * 26, -150); strokeIt(g, C.ink, 6); g.restore(); } g.restore();
  };
  SC.rings = (g, w, h, p, t, C) => {   // love that keeps no record of wrongs (1 Corinthians 13)
    const k = sm(0, 0.8, p), gap = 150 * (1 - k) + 70; glow(g, 0, -10, 360, C.acc, 0.35 * p);
    g.beginPath(); g.arc(-gap, 20, 130, 0, Math.PI * 2); strokeIt(g, C.acc, 34);
    g.beginPath(); g.arc(gap, 20, 130, 0, Math.PI * 2); strokeIt(g, C.ink, 34);
    g.beginPath(); g.arc(-gap, 20, 130, -0.6, 0.6); strokeIt(g, C.acc, 34);   // rings link: redraw the front of the first over the second
    const d = sm(0.6, 1, p); g.save(); g.translate(-gap + Math.cos(-1.2) * 130, 20 + Math.sin(-1.2) * 130); g.scale(d, d); g.beginPath(); g.moveTo(0, -60); g.lineTo(40, -20); g.lineTo(0, 30); g.lineTo(-40, -20); g.closePath(); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 6); g.restore();
    const tw = Math.max(0, Math.sin(t * 2.2)) * d; if (tw) { g.save(); g.translate(-gap + 40, -170); g.scale(tw, tw); g.beginPath(); for (let i = 0; i < 4; i++) { g.lineTo(0, -30); g.lineTo(6, -6); g.rotate(Math.PI / 2); } g.fillStyle = C.light; g.fill(); g.restore(); }
  };
  SC.foundation = (g, w, h, p, t, C) => {   // Christ the sure foundation: the house on the rock
    const rk = 120; g.beginPath(); g.moveTo(-260, h / 2); g.lineTo(-230, rk); g.quadraticCurveTo(-60, rk - 40, 120, rk - 10); g.lineTo(250, rk + 20); g.lineTo(290, h / 2); g.closePath(); g.fillStyle = C.ink; g.fill();
    const k = sm(0, 0.7, p); g.save(); g.translate(-20, rk - 30 + (1 - k) * -60); g.globalAlpha *= k;
    g.fillStyle = C.light; g.fillRect(-150, -200, 300, 200); g.beginPath(); g.moveTo(-180, -190); g.lineTo(0, -330); g.lineTo(180, -190); g.closePath(); g.fillStyle = C.acc; g.fill();
    g.fillStyle = C.ink; rr(g, -30, -110, 60, 110, 6); g.fill(); g.fillStyle = C.acc; g.fillRect(-120, -160, 60, 50); g.fillRect(60, -160, 60, 50); g.restore();
    const amp = 16 + 14 * Math.sin(t * 0.8); for (let i = 0; i < 2; i++) { g.beginPath(); g.moveTo(-w / 2, h / 2); for (let x = -w / 2; x <= w / 2; x += 16) g.lineTo(x, rk + 90 + i * 50 + Math.sin(x / 50 + t * 2 + i) * amp); g.lineTo(w / 2, h / 2); g.closePath(); g.fillStyle = i ? col(C.acc, 0.6) : col(C.acc, 0.35); g.fill(); }
    g.save(); g.globalAlpha *= 0.5; g.strokeStyle = C.ink; g.lineWidth = 5; for (let i = 0; i < 10; i++) { const x = -w / 2 + ((i * 113 + t * 200) % w), y = -h / 2 + ((i * 71 + t * 500) % (h * 0.5)); g.beginPath(); g.moveTo(x, y); g.lineTo(x - 10, y + 34); g.stroke(); } g.restore();
  };
  SC.fasting = (g, w, h, p, t, C) => {   // why Christians fast: an empty plate and time with God
    g.beginPath(); g.ellipse(-60, 80, 250, 110, 0, 0, Math.PI * 2); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 10); g.beginPath(); g.ellipse(-60, 80, 170, 72, 0, 0, Math.PI * 2); strokeIt(g, col(C.ink, 0.3), 6);
    g.fillStyle = C.ink; rr(g, -360, -20, 20, 220, 10); g.fill(); for (let i = 0; i < 3; i++) { rr(g, -372 + i * 14, -60, 8, 60, 4); g.fill(); } rr(g, 220, -60, 26, 260, 12); g.fill();
    const cx = 330, cy = -150; g.beginPath(); g.arc(cx, cy, 90, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); strokeIt(g, C.ink, 9);
    const a = -Math.PI / 2 + t * 0.9 + p * 2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * 66, cy + Math.sin(a) * 66); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a / 12) * 44, cy + Math.sin(a / 12) * 44); strokeIt(g, C.light, 8);
    g.save(); g.globalAlpha *= sm(0.4, 1, p); glow(g, -60, 40, 220, C.acc, 0.45); g.translate(-60, 60); g.scale(0.55, 0.55); g.fillStyle = C.acc; rr(g, -18, -120, 36, 200, 8); g.fill(); rr(g, -70, -70, 140, 36, 8); g.fill(); g.restore();
  };
  SC.church = (g, w, h, p, t, C) => {   // the called-out assembly
    const k = sm(0, 0.7, p), gy = 220; g.fillStyle = col(C.ink, 0.2); g.fillRect(-w / 2, gy, w, h / 2 - gy);
    g.save(); g.translate(0, gy); g.scale(1, k); g.fillStyle = C.light; g.fillRect(-200, -260, 400, 260); g.beginPath(); g.moveTo(-230, -250); g.lineTo(0, -390); g.lineTo(230, -250); g.closePath(); g.fillStyle = C.acc; g.fill();
    g.fillStyle = C.ink; g.fillRect(-36, -470, 72, 100); g.beginPath(); g.moveTo(-50, -470); g.lineTo(0, -530); g.lineTo(50, -470); g.fill(); g.fillStyle = C.ink; g.fillRect(-4, -600, 8, 70); g.fillRect(-26, -580, 52, 8);
    g.fillStyle = C.ink; g.beginPath(); g.moveTo(-50, 0); g.lineTo(-50, -100); g.arc(0, -100, 50, Math.PI, 0); g.lineTo(50, 0); g.fill();
    for (const x of [-140, 100]) { g.fillStyle = C.acc; g.beginPath(); g.moveTo(x, -120); g.lineTo(x, -170); g.arc(x + 20, -170, 20, Math.PI, 0); g.lineTo(x + 40, -120); g.fill(); } g.restore();
    for (let i = 0; i < 6; i++) { const a = sm(0.4 + i * 0.08, 0.6 + i * 0.08, p); if (!a) continue; const x = (i < 3 ? -400 + i * 60 : 280 + (i - 3) * 60), bob = Math.sin(t * 2 + i) * 3; g.save(); g.globalAlpha *= a; g.translate(x, gy + 10 + bob); g.fillStyle = i % 2 ? C.acc : C.ink; g.beginPath(); g.moveTo(-26, 0); g.quadraticCurveTo(-26, -60, 0, -60); g.quadraticCurveTo(26, -60, 26, 0); g.fill(); g.beginPath(); g.arc(0, -82, 18, 0, Math.PI * 2); g.fill(); g.restore(); }
  };
  SC.sheep = (g, w, h, p, t, C) => {   // feed my sheep (John 21:16)
    g.fillStyle = col(C.acc, 0.3); g.beginPath(); g.ellipse(0, 260, w * 0.5, 90, 0, Math.PI, 0); g.fill();
    const k = sm(0, 0.7, p), bob = Math.sin(t * 1.6) * 4; g.save(); g.translate(-60, 70 + bob); g.scale(0.9 + 0.1 * k, 0.9 + 0.1 * k); g.globalAlpha *= k;
    g.fillStyle = C.ink; for (const x of [-90, -40, 50, 100]) rr(g, x - 10, 60, 20, 110, 8), g.fill();
    g.fillStyle = C.light; for (const [x, y, r] of [[-110, 0, 70], [-40, -40, 80], [50, -40, 80], [110, 10, 70], [0, 40, 80], [-70, 50, 60], [80, 55, 60]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
    g.save(); g.translate(170, -30); g.rotate(0.2 + Math.sin(t * 1.2) * 0.06); g.fillStyle = C.ink; g.beginPath(); g.ellipse(0, 0, 55, 75, 0.3, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(-50, -40, 30, 14, -0.6, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(14, -12, 8, 0, Math.PI * 2); g.fillStyle = C.light; g.fill(); g.restore();
    g.restore();
    const sk = sm(0.4, 1, p); g.save(); g.globalAlpha *= sk; g.translate(330, 260); g.rotate(-0.08); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -420); g.arc(-50, -420, 50, 0, Math.PI, true); strokeIt(g, C.acc, 18); g.restore();
  };
  SC.eagle = (g, w, h, p, t, C) => {   // focus like the eagle; mount up with wings
    g.fillStyle = col(C.ink, 0.25); g.beginPath(); g.moveTo(-w / 2, h / 2); g.lineTo(-w * 0.2, 120); g.lineTo(0, h / 2); g.moveTo(-60, h / 2); g.lineTo(w * 0.25, 60); g.lineTo(w / 2, h / 2); g.fill();
    const x = -300 + 380 * p + Math.sin(t * 0.7) * 20, y = -30 - 60 * p + Math.sin(t * 1.1) * 14, f = Math.sin(t * 1.8) * 0.18;
    g.save(); g.translate(x, y); g.rotate(-0.08); g.fillStyle = C.ink;
    for (const s of [-1, 1]) { g.save(); g.scale(s, 1); g.rotate(s < 0 ? f : f); g.beginPath(); g.moveTo(10, -6); g.bezierCurveTo(100, -90, 220, -110, 320, -70); g.lineTo(290, -50); g.lineTo(300, -30); g.lineTo(260, -20); g.lineTo(265, 0); g.lineTo(220, 4); g.bezierCurveTo(150, 10, 80, 20, 10, 24); g.closePath(); g.fill(); g.restore(); }
    g.beginPath(); g.ellipse(0, 20, 40, 90, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.moveTo(-30, 100); g.lineTo(0, 160); g.lineTo(30, 100); g.fill();
    g.beginPath(); g.arc(0, -70, 34, 0, Math.PI * 2); g.fillStyle = C.light; g.fill(); g.beginPath(); g.moveTo(20, -70); g.lineTo(54, -60); g.lineTo(24, -48); g.fillStyle = C.acc; g.fill(); g.restore();
    const tx = 400, ty = -230; g.save(); g.globalAlpha *= sm(0.5, 1, p); g.beginPath(); g.arc(tx, ty, 60, 0, Math.PI * 2); strokeIt(g, C.acc, 8); g.beginPath(); g.arc(tx, ty, 26, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); g.restore();
  };
  SC.ladder = (g, w, h, p, t, C) => {   // a ladder leaning against the wrong wall
    const sw = sm(0.35, 0.85, p), gy = 260;
    g.fillStyle = col(C.ink, 0.35); rr(g, -380, -260, 170, 520, 8); g.fill(); g.fillStyle = C.acc; rr(g, 210, -260, 170, 520, 8); g.fill();
    g.save(); g.globalAlpha *= 1 - sw * 0.6; g.font = '900 30px Montserrat'; g.fillStyle = C.light; g.textAlign = 'center'; g.fillText('BUSY', -295, -200); g.restore();
    g.save(); g.globalAlpha *= 0.4 + 0.6 * sw; g.font = '900 30px Montserrat'; g.fillStyle = C.light; g.textAlign = 'center'; g.fillText('PURPOSE', 295, -200); g.restore();
    const ang = (-1 + 2 * sw) * 0.42; g.save(); g.translate(0, gy); g.rotate(ang);
    for (const x of [-50, 50]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, -500); strokeIt(g, C.ink, 16); }
    for (let i = 1; i < 8; i++) { g.beginPath(); g.moveTo(-50, -i * 62); g.lineTo(50, -i * 62); strokeIt(g, C.ink, 10); }
    g.restore(); g.fillStyle = C.ink; g.fillRect(-w / 2, gy, w, h / 2 - gy);
    if (sw >= 1) glow(g, 260, -220, 200, C.light, 0.35 + 0.15 * Math.sin(t * 2));
  };
  // scenes from the Discipleship Series episodes
  SC.vine = (g, w, h, p, t, C) => {   // I am the vine, you are the branches (John 15)
    const k = sm(0, 0.8, p), sway = Math.sin(t * 1.1) * 6;
    g.fillStyle = C.ink; g.fillRect(-w / 2 + 60, -h / 2 + 90, w - 120, 14); for (const x of [-w / 2 + 70, w / 2 - 84]) g.fillRect(x, -h / 2 + 90, 14, h);
    g.beginPath(); g.moveTo(-20, h / 2); g.bezierCurveTo(-60, 150, 40, 40, 0, -h / 2 + 100); strokeIt(g, C.ink, 26);
    const br = [[-10, 80, -1], [10, -20, 1], [-5, -120, -1], [5, 40, 1]];
    br.forEach(([x, y, d], i) => { const q = sm(0.1 + i * 0.12, 0.5 + i * 0.12, p); if (!q) return; const ex = x + d * 300 * q, ey = y - 60 * q + sway * d;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + d * 150 * q, y - 90 * q, ex, ey); strokeIt(g, C.ink, 12);
      g.save(); g.translate(x + d * 150 * q, y - 70 * q); g.rotate(d * 0.5); g.beginPath(); g.ellipse(0, -30, 26, 44, 0, 0, Math.PI * 2); g.fillStyle = col(C.acc, 0.55); g.fill(); g.restore();
      const gk = sm(0.55 + i * 0.08, 0.9 + i * 0.05, p); if (gk) for (let r = 0; r < 4; r++) for (let c = 0; c <= 3 - r; c++) { g.beginPath(); g.arc(ex - 36 + c * 24 + r * 12, ey + 20 + r * 22, 13 * gk, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); }
    });
  };
  SC.basin = (g, w, h, p, t, C) => {   // Jesus washing the disciples' feet (John 13)
    g.beginPath(); g.ellipse(0, 150, 260, 60, 0, 0, Math.PI * 2); g.fillStyle = C.ink; g.fill();
    g.beginPath(); g.moveTo(-260, 150); g.lineTo(-210, 260); g.quadraticCurveTo(0, 300, 210, 260); g.lineTo(260, 150); g.fillStyle = C.ink; g.fill();
    g.beginPath(); g.ellipse(0, 150, 230, 46, 0, 0, Math.PI * 2); g.fillStyle = col(C.acc, 0.6); g.fill();
    for (let i = 0; i < 3; i++) { const q = ((t * 0.5 + i / 3) % 1); g.beginPath(); g.ellipse(0, 150, 40 + 170 * q, 8 + 34 * q, 0, 0, Math.PI * 2); g.globalAlpha = (1 - q) * p; strokeIt(g, C.light, 4); } g.globalAlpha = p;
    const jy = -250 + 60 * (1 - sm(0, 0.5, p)); g.save(); g.translate(-90, jy); g.rotate(0.5); g.fillStyle = C.light; g.beginPath(); g.moveTo(-60, -80); g.lineTo(60, -80); g.quadraticCurveTo(80, 40, 30, 80); g.lineTo(-30, 80); g.quadraticCurveTo(-80, 40, -60, -80); g.fill(); strokeIt(g, C.ink, 8); g.beginPath(); g.moveTo(60, -50); g.quadraticCurveTo(110, -10, 60, 30); strokeIt(g, C.ink, 8); g.restore();
    const pour = sm(0.4, 0.8, p); if (pour) { g.beginPath(); g.moveTo(-20, jy + 60); g.quadraticCurveTo(-10, jy + 150, -6, 120); strokeIt(g, col(C.acc, 0.9), 14 * pour); }
    g.save(); g.translate(170, -60); g.fillStyle = C.acc; g.beginPath(); g.moveTo(-40, -110); g.lineTo(40, -110); g.lineTo(50 + Math.sin(t * 1.4) * 5, 120); g.lineTo(-30 + Math.sin(t * 1.4) * 5, 120); g.closePath(); g.fill(); g.fillStyle = C.ink; rr(g, -60, -126, 120, 22, 10); g.fill();
    for (let i = 0; i < 3; i++) { g.fillStyle = col(C.light, 0.5); g.fillRect(-36, 60 + i * 16, 80, 6); } g.restore();
  };
  SC.well = (g, w, h, p, t, C) => {   // the woman at the well (John 4); dig your well deep
    g.fillStyle = C.ink; g.fillRect(-200, -60, 400, 260); g.fillStyle = col(C.light, 0.18); for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) rr(g, -195 + c * 80 + (r % 2) * 40, -55 + r * 64, 70, 54, 8), g.fill();
    g.beginPath(); g.ellipse(0, -60, 200, 40, 0, 0, Math.PI * 2); g.fillStyle = C.ink; g.fill(); g.beginPath(); g.ellipse(0, -60, 170, 28, 0, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill();
    g.fillStyle = C.ink; g.fillRect(-190, -280, 18, 220); g.fillRect(172, -280, 18, 220); g.beginPath(); g.moveTo(-230, -270); g.lineTo(0, -330); g.lineTo(230, -270); strokeIt(g, C.ink, 18);
    const by = -230 + 120 * (0.5 - 0.5 * Math.cos(t * 0.9)) * p; g.beginPath(); g.moveTo(0, -300); g.lineTo(0, by); strokeIt(g, C.light, 4);
    g.fillStyle = C.light; g.beginPath(); g.moveTo(-36, by); g.lineTo(36, by); g.lineTo(28, by + 56); g.lineTo(-28, by + 56); g.closePath(); g.fill(); strokeIt(g, C.ink, 6);
    if (by < -150) { for (let i = 0; i < 3; i++) { const d = ((t * 1.6 + i / 3) % 1); g.beginPath(); g.arc(-10 + i * 10, by + 60 + d * 60, 6 * (1 - d), 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); } }
    glow(g, 0, -60, 260, C.acc, 0.25 * p);
  };
  SC.refuel = (g, w, h, p, t, C) => {   // they that wait on the Lord renew their strength (Isaiah 40:31)
    const R = 220, k = sm(0.1, 1, p), a0 = Math.PI * 0.85, a1 = Math.PI * 2.15, a = a0 + (a1 - a0) * (0.08 + 0.9 * k);
    g.beginPath(); g.arc(0, 60, R, a0, a1); strokeIt(g, col(C.ink, 0.25), 40);
    g.beginPath(); g.arc(0, 60, R, a0, a); strokeIt(g, C.acc, 40);
    for (let i = 0; i <= 8; i++) { const q = a0 + (a1 - a0) * i / 8; g.beginPath(); g.moveTo(Math.cos(q) * (R - 40), 60 + Math.sin(q) * (R - 40)); g.lineTo(Math.cos(q) * (R - 62), 60 + Math.sin(q) * (R - 62)); strokeIt(g, C.ink, 6); }
    g.font = '900 44px Montserrat'; g.textAlign = 'center'; g.fillStyle = C.ink; g.fillText('E', Math.cos(a0) * (R - 100), 60 + Math.sin(a0) * (R - 100) + 10); g.fillStyle = C.acc; g.fillText('F', Math.cos(a1) * (R - 100), 60 + Math.sin(a1) * (R - 100) + 10);
    g.save(); g.translate(0, 60); g.rotate(a); g.beginPath(); g.moveTo(-20, -10); g.lineTo(R - 70, 0); g.lineTo(-20, 10); g.closePath(); g.fillStyle = C.ink; g.fill(); g.restore(); g.beginPath(); g.arc(0, 60, 26, 0, Math.PI * 2); g.fillStyle = C.ink; g.fill();
    g.save(); g.translate(0, -60); g.globalAlpha *= sm(0.7, 1, p); g.fillStyle = C.acc; g.beginPath(); g.moveTo(0, -70); g.bezierCurveTo(50, 0, 40, 40, 0, 40); g.bezierCurveTo(-40, 40, -50, 0, 0, -70); g.fill(); g.restore();
  };
  SC.chat = (g, w, h, p, t, C) => {   // an accountability group chat: "praying for you"
    g.fillStyle = '#0e2132'; rr(g, -190, -300, 380, 600, 50); g.fill(); g.fillStyle = '#ffffff'; rr(g, -170, -250, 340, 500, 24); g.fill();
    g.fillStyle = '#ffffff'; rr(g, -50, -285, 100, 16, 8); g.fill();
    const msgs = [[-1, 'struggling tonight...'], [1, 'praying for you'], [1, 'Isaiah 41:10'], [-1, 'thank you, brothers']];
    msgs.forEach(([s, m], i) => { const q = sm(0.1 + i * 0.2, 0.3 + i * 0.2, p); if (!q) return; g.save(); g.globalAlpha *= q; const y = -200 + i * 105 + (1 - q) * 20; g.font = '700 24px Montserrat'; const tw = Math.min(310, g.measureText(m).width + 36), x = s < 0 ? -155 : 155 - tw;
      g.fillStyle = s < 0 ? col(C.ink === '#ffffff' ? '#0e2132' : C.ink, 0.12) : C.acc; rr(g, x, y, tw, 62, 24); g.fill(); g.fillStyle = s < 0 || light(C.acc) ? '#0e2132' : '#ffffff'; g.textAlign = 'left'; g.fillText(m, x + 18, y + 40); g.restore(); });
    const hk = sm(0.85, 1, p); if (hk) { g.save(); g.translate(120, 210); g.scale(hk * (1 + Math.sin(t * 4) * 0.08), hk * (1 + Math.sin(t * 4) * 0.08)); g.beginPath(); g.moveTo(0, 22); g.bezierCurveTo(-46, -6, -30, -40, 0, -18); g.bezierCurveTo(30, -40, 46, -6, 0, 22); g.fillStyle = C.acc; g.fill(); g.restore(); }
  };
  SC.multiply = (g, w, h, p, t, C) => {   // disciples who make disciples who make disciples (2 Timothy 2:2)
    const levels = [[[0, -230]], [[-200, -70], [200, -70]], [[-300, 90], [-100, 90], [100, 90], [300, 90]]], n8 = []; for (let i = 0; i < 8; i++) n8.push([-385 + i * 110, 240]); levels.push(n8);
    levels.forEach((lv, li) => { const q = sm(li * 0.22, li * 0.22 + 0.3, p); if (!q) return;
      if (li) lv.forEach(([x, y], i) => { const [px, py] = levels[li - 1][Math.floor(i / 2)]; g.beginPath(); g.moveTo(px, py); g.lineTo(px + (x - px) * q, py + (y - py) * q); strokeIt(g, col(C.ink, 0.5), 6); });
      lv.forEach(([x, y]) => { const r = [46, 38, 30, 22][li] * q * (1 + 0.05 * Math.sin(t * 2 + x)); g.beginPath(); g.arc(x, y - r * 0.4, r * 0.55, 0, Math.PI * 2); g.fillStyle = li === 0 ? C.acc : C.ink; g.fill(); g.beginPath(); g.moveTo(x - r, y + r); g.quadraticCurveTo(x - r, y + r * 0.2, x, y + r * 0.2); g.quadraticCurveTo(x + r, y + r * 0.2, x + r, y + r); g.fill(); });
    });
  };
  SC.weights = (g, w, h, p, t, C) => {   // grow step by step, like adding weight to the bar
    const plates = 1 + Math.floor(sm(0, 0.9, p) * 3.99), lift = 40 * (0.5 - 0.5 * Math.cos(t * 1.6)) * sm(0.8, 1, p), y = 40 - lift;
    g.fillStyle = C.ink; rr(g, -260, 200, 520, 30, 12); g.fill(); for (const x of [-200, 200]) { g.fillRect(x - 10, 60, 20, 150); }
    g.fillStyle = C.ink; rr(g, -380, y - 10, 760, 20, 10); g.fill();
    for (const s of [-1, 1]) for (let i = 0; i < plates; i++) { const x = s * (250 + i * 34), hh = 220 - i * 30; g.fillStyle = i % 2 ? C.light : C.acc; rr(g, x - 15, y - hh / 2, 30, hh, 10); g.fill(); strokeIt(g, C.ink, 4); }
    const lbl = ['5 MIN', '10 MIN', '30 MIN', '1 HOUR'][plates - 1]; g.font = '900 54px Montserrat'; g.textAlign = 'center'; g.fillStyle = C.acc; g.fillText(lbl, 0, -150);
    g.font = '700 22px ' + MONO; g.fillStyle = C.ink; g.globalAlpha *= 0.7; g.fillText('WITH GOD EACH DAY', 0, -100);
  };
  SC.shorefire = (g, w, h, p, t, C) => {   // "Come and dine": breakfast on the shore (John 21:12)
    g.fillStyle = col(C.acc, 0.3); g.fillRect(-w / 2, -h / 2, w, 120); g.fillStyle = col(C.ink, 0.25); g.beginPath(); g.moveTo(-w / 2, -h / 2 + 120); g.quadraticCurveTo(0, -h / 2 + 90, w / 2, -h / 2 + 130); g.lineTo(w / 2, h / 2); g.lineTo(-w / 2, h / 2); g.fill();
    g.save(); g.translate(260, -h / 2 + 80); g.fillStyle = C.ink; g.beginPath(); g.moveTo(-70, 0); g.lineTo(70, 0); g.lineTo(50, 24); g.lineTo(-50, 24); g.fill(); g.fillRect(-3, -70, 6, 70); g.restore();
    for (const [x, r] of [[-60, -0.3], [60, 0.3], [0, 0]]) { g.save(); g.translate(x * 1.2, 200); g.rotate(r); g.fillStyle = C.ink; rr(g, -110, -14, 220, 28, 14); g.fill(); g.restore(); }
    const fl = 1 + Math.sin(t * 7) * 0.06 + Math.sin(t * 11) * 0.04, k = sm(0, 0.6, p); glow(g, 0, 120, 300, C.acc, 0.5 * k);
    const flame = (s, c) => { g.save(); g.translate(0, 190); g.scale(s * k * (2 - fl), s * k * fl); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-90, -10, -80, -110, -30, -160); g.bezierCurveTo(-20, -110, 0, -110, 10, -120); g.bezierCurveTo(20, -170, 40, -200, 30, -240); g.bezierCurveTo(110, -170, 100, -40, 60, -10); g.closePath(); g.fillStyle = c; g.fill(); g.restore(); };
    flame(1, C.acc); flame(0.55, C.light);
    const fk = sm(0.5, 1, p); if (fk) { g.save(); g.globalAlpha *= fk; g.fillStyle = C.ink; g.fillRect(-170, 30, 340, 8); for (const x of [-110, 20]) { g.beginPath(); g.ellipse(x + 40, 20, 42, 16, 0, 0, Math.PI * 2); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 5); g.beginPath(); g.moveTo(x, 20); g.lineTo(x - 22, 6); g.lineTo(x - 22, 34); g.closePath(); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 5); }
      g.translate(-320, 170); g.beginPath(); g.ellipse(0, 0, 70, 34, 0, Math.PI, 0); g.lineTo(70, 16); g.lineTo(-70, 16); g.closePath(); g.fillStyle = C.acc; g.fill(); strokeIt(g, C.ink, 5); g.restore(); }
  };
  SC.harvest = (g, w, h, p, t, C) => {   // the harvest is plentiful, the labourers are few (Luke 10:2)
    g.beginPath(); g.arc(w * 0.3, -h * 0.22, 70, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); glow(g, w * 0.3, -h * 0.22, 220, C.acc, 0.35);
    g.fillStyle = col(C.acc, 0.3); g.fillRect(-w / 2, 40, w, h / 2);
    for (let row = 0; row < 3; row++) for (let i = 0; i < 16; i++) {
      const x = -w / 2 + 20 + i * (w / 15) + (row % 2) * 20, base = 140 + row * 70, k = sm(row * 0.15 + i * 0.01, row * 0.15 + 0.5, p), ht = (130 + (i * 37 % 40)) * k, sway = Math.sin(t * 1.4 + i * 0.5 + row) * 10 * k;
      if (!k) continue; g.beginPath(); g.moveTo(x, base); g.quadraticCurveTo(x, base - ht * 0.6, x + sway, base - ht); strokeIt(g, row === 2 ? C.ink : col(C.ink, 0.6), 5);
      for (let j = 0; j < 5; j++) for (const d of [-1, 1]) { g.save(); g.translate(x + sway * (1 - j * 0.12), base - ht + j * 14); g.rotate(d * 0.5); g.beginPath(); g.ellipse(d * 8, 0, 9, 5, 0, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); g.restore(); }
    }
    const lk = sm(0.6, 1, p); for (let i = 0; i < 2; i++) { if (!lk) break; const x = -120 + i * 200 + Math.sin(t * 0.8 + i) * 10; g.save(); g.globalAlpha *= lk; g.translate(x, 90); g.fillStyle = C.ink; g.beginPath(); g.moveTo(-26, 0); g.quadraticCurveTo(-26, -70, 0, -70); g.quadraticCurveTo(26, -70, 26, 0); g.fill(); g.beginPath(); g.arc(0, -94, 20, 0, Math.PI * 2); g.fill(); g.restore(); }
  };
  // scenes from "Lessons from the Early Christians: Boldness" (Acts 2-4)
  SC.gate = (g, w, h, p, t, C) => {   // rise up and walk (Acts 3:6-8)
    g.fillStyle = C.ink; g.fillRect(-300, -100, 70, 330); g.fillRect(230, -100, 70, 330); g.beginPath(); g.moveTo(-300, -100); g.arc(0, -100, 300, Math.PI, 0); g.lineTo(230, -100); g.arc(0, -100, 230, 0, Math.PI, true); g.closePath(); g.fill();
    glow(g, 0, -100, 300, C.acc, 0.45 * p); g.fillStyle = col(C.ink, 0.3); g.fillRect(-w / 2, 220, w, h / 2 - 220);
    const up = sm(0.35, 1, p), x = 0, base = 220, hy = base - 150 - 120 * up;
    g.save(); g.fillStyle = C.acc;   // the man rising from the ground
    g.beginPath(); g.arc(x, hy - 40, 34, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.moveTo(x - 46, hy); g.quadraticCurveTo(x, hy - 20, x + 46, hy); g.lineTo(x + 40, base - 70 * (1 - up) - 20); g.lineTo(x - 40, base - 70 * (1 - up) - 20); g.closePath(); g.fill();
    g.strokeStyle = C.acc; g.lineWidth = 22; g.lineCap = 'round'; for (const d of [-1, 1]) { g.beginPath(); g.moveTo(x + d * 22, base - 70 * (1 - up) - 30); g.lineTo(x + d * (22 + 50 * (1 - up)), base - 10); g.stroke(); }
    g.beginPath(); g.moveTo(x - 40, hy + 10); g.lineTo(x - 120, hy - 30 - 40 * up); g.stroke(); g.restore();
    const hk = sm(0, 0.4, p); g.save(); g.globalAlpha *= hk; g.translate(x - 150, hy - 50 - 40 * up); g.fillStyle = C.light; g.beginPath(); g.ellipse(0, 0, 40, 26, -0.5, 0, Math.PI * 2); g.fill(); strokeIt(g, C.ink, 6); g.beginPath(); g.moveTo(-30, 10); g.lineTo(-160, 60); strokeIt(g, C.light, 30); g.restore();
    if (up >= 1) rays(g, x, hy - 40, 60, 100 + 10 * Math.sin(t * 3), 10, t * 0.2, C.light, 0.6);
  };
  SC.pentecost = (g, w, h, p, t, C) => {   // tongues of fire, the rushing wind (Acts 2:1-4)
    for (let i = 0; i < 3; i++) { const k = sm(0, 0.6, p); g.beginPath(); for (let x = -w / 2; x < w / 2; x += 16) g.lineTo(x, -230 + i * 40 + Math.sin(x / 80 + t * 2 + i) * 14); g.globalAlpha = 0.35 * k; strokeIt(g, C.ink, 6); } g.globalAlpha = 1;
    const xs = [-330, -165, 0, 165, 330];
    xs.forEach((x, i) => { const bob = Math.sin(t * 1.5 + i) * 3; g.save(); g.translate(x, 230 + bob); g.fillStyle = C.ink; g.beginPath(); g.moveTo(-60, 0); g.quadraticCurveTo(-60, -140, 0, -140); g.quadraticCurveTo(60, -140, 60, 0); g.fill(); g.beginPath(); g.arc(0, -185, 42, 0, Math.PI * 2); g.fill();
      const fk = sm(0.25 + i * 0.1, 0.55 + i * 0.1, p); if (fk) { const fl = 1 + Math.sin(t * 8 + i) * 0.08; glow(g, 0, -280, 90, C.acc, 0.6 * fk); g.translate(0, -240); g.scale(fk * (2 - fl) * 0.5, fk * fl * 0.5); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-60, -10, -50, -90, 0, -150); g.bezierCurveTo(50, -90, 60, -10, 0, 0); g.fillStyle = C.acc; g.fill(); g.beginPath(); g.moveTo(0, -8); g.bezierCurveTo(-26, -14, -22, -60, 0, -90); g.bezierCurveTo(22, -60, 26, -14, 0, -8); g.fillStyle = C.light; g.fill(); }
      g.restore(); });
  };
  SC.megaphone = (g, w, h, p, t, C) => {   // we cannot but speak what we have seen and heard (Acts 4:20)
    g.save(); g.translate(-120, 40); g.rotate(-0.12); g.fillStyle = C.acc; g.beginPath(); g.moveTo(-160, -50); g.lineTo(60, -150); g.lineTo(60, 150); g.lineTo(-160, 50); g.closePath(); g.fill(); g.fillStyle = C.ink; rr(g, -210, -60, 60, 120, 16); g.fill(); g.beginPath(); g.ellipse(60, 0, 30, 150, 0, 0, Math.PI * 2); g.fillStyle = C.ink; g.fill(); g.fillRect(-150, 40, 30, 110);
    for (let i = 0; i < 4; i++) { const q = ((t * 0.8 + i / 4) % 1) * sm(0.2, 0.6, p); g.beginPath(); g.arc(80, 0, 80 + 300 * q, -0.6, 0.6); g.globalAlpha = (1 - q); strokeIt(g, C.ink === C.light ? C.light : C.acc, 14); } g.restore();
  };
  SC.coffee = (g, w, h, p, t, C) => {   // kindness opens the door: a free coffee (The Ember)
    g.fillStyle = col(C.ink, 0.25); g.beginPath(); g.ellipse(0, 230, 260, 40, 0, 0, Math.PI * 2); g.fill();
    const k = sm(0, 0.6, p); g.save(); g.translate(0, 40 + (1 - k) * 40);
    g.fillStyle = C.light; g.beginPath(); g.moveTo(-170, -120); g.lineTo(170, -120); g.quadraticCurveTo(160, 170, 0, 180); g.quadraticCurveTo(-160, 170, -170, -120); g.fill(); strokeIt(g, C.ink, 10);
    g.beginPath(); g.arc(190, 0, 60, -1.3, 1.3); strokeIt(g, C.ink, 22);
    g.beginPath(); g.ellipse(0, -120, 170, 40, 0, 0, Math.PI * 2); g.fillStyle = '#7a4a2a'; g.fill(); strokeIt(g, C.ink, 10);
    const hk = sm(0.4, 0.9, p); g.save(); g.translate(0, -120); g.scale(hk, hk * 0.24); g.beginPath(); g.moveTo(0, 60); g.bezierCurveTo(-130, -10, -90, -110, 0, -50); g.bezierCurveTo(90, -110, 130, -10, 0, 60); g.fillStyle = '#f6e7d6'; g.fill(); g.restore(); g.restore();
    for (let i = 0; i < 3; i++) { g.save(); g.globalAlpha *= p * (0.35 + 0.3 * Math.sin(t * 1.5 + i)); g.beginPath(); const x = -60 + i * 60; g.moveTo(x, -110); g.bezierCurveTo(x - 30, -170, x + 30, -210, x, -270 - 10 * Math.sin(t + i)); strokeIt(g, C.ink, 8); g.restore(); }
  };
  SC.jail = (g, w, h, p, t, C) => {   // jailed and warned, yet they spoke boldly (Acts 4)
    const o = sm(0.35, 1, p); glow(g, 0, 0, 340, C.acc, 0.5 * o); g.fillStyle = col(C.acc, 0.35 * o); g.fillRect(-180, -240, 360, 480);
    rays(g, 0, 0, 60, 200, 12, t * 0.1, C.light, 0.5 * o);
    g.fillStyle = C.ink; g.fillRect(-w / 2, -260, w, 30); g.fillRect(-w / 2, 230, w, 30);
    for (let i = -6; i <= 6; i++) { const x = i * 70, inDoor = Math.abs(x) < 180; if (inDoor) continue; g.fillRect(x - 9, -240, 18, 480); }
    g.save(); g.translate(-180, 0); g.scale(1 - 0.85 * o, 1); for (let i = 0; i < 5; i++) { g.fillRect(20 + i * 70 - 9, -240, 18, 480); } g.fillRect(0, -40, 360, 18); g.restore();
    const ck = sm(0.1, 0.4, p); g.save(); g.translate(0, -40); g.globalAlpha *= 1 - o; g.fillStyle = C.acc; rr(g, -30, -20, 60, 60, 10); g.fill(); g.beginPath(); g.arc(0, -20, 22, Math.PI, 0); strokeIt(g, C.acc, 10); g.restore();
  };
  // scenes from "The Training of the Spirit" series
  SC.milk = (g, w, h, p, t, C) => {   // from milk to solid food (1 Corinthians 3:2, 1 Peter 2:2)
    p = calm(Math.min(1, t / 2.6));   // a slower story than the other scenes: it plays over the whole beat
    const a = sm(0, 0.35, p), b = sm(0.45, 0.85, p), sw = Math.sin(t * 2) * 0.05;
    g.save(); g.translate(-230, 40 + (1 - a) * 40); g.globalAlpha *= a; g.rotate(sw);
    g.fillStyle = C.light; rr(g, -70, -110, 140, 250, 40); g.fill(); strokeIt(g, C.ink, 8);
    const lv = 0.25 + 0.55 * (1 - b); g.save(); g.beginPath(); rr(g, -66, -106, 132, 242, 36); g.clip(); g.fillStyle = '#ffffff'; g.fillRect(-70, 140 - 250 * lv, 140, 250 * lv); g.restore(); strokeIt(g, C.ink, 8);
    for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(-70, -110 + i * 55); g.lineTo(-40, -110 + i * 55); strokeIt(g, C.ink, 5); }
    g.fillStyle = C.acc; rr(g, -80, -150, 160, 46, 14); g.fill(); g.beginPath(); g.moveTo(-30, -150); g.quadraticCurveTo(-30, -230, 0, -235); g.quadraticCurveTo(30, -230, 30, -150); g.fillStyle = C.acc; g.fill(); g.restore();
    const ak = sm(0.35, 0.5, p); g.save(); g.globalAlpha *= ak; g.translate(0, 40); g.beginPath(); g.moveTo(-70, 0); g.lineTo(50, 0); strokeIt(g, C.ink, 12); g.beginPath(); g.moveTo(40, -30); g.lineTo(80, 0); g.lineTo(40, 30); strokeIt(g, C.ink, 12); g.restore();
    g.save(); g.translate(240, 80 + (1 - b) * 40); g.globalAlpha *= b;
    g.beginPath(); g.ellipse(0, 40, 190, 54, 0, 0, Math.PI * 2); g.fillStyle = C.light; g.fill(); strokeIt(g, C.ink, 8); g.beginPath(); g.ellipse(0, 34, 130, 32, 0, 0, Math.PI * 2); strokeIt(g, col(C.ink, 0.35), 5);
    g.fillStyle = '#c98a4b'; g.beginPath(); g.moveTo(-110, 30); g.quadraticCurveTo(-110, -60, -20, -64); g.quadraticCurveTo(70, -60, 70, 30); g.closePath(); g.fill(); strokeIt(g, C.ink, 7);
    for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(-70 + i * 45, -30); g.lineTo(-50 + i * 45, -50); strokeIt(g, col(C.ink, 0.5), 5); }
    g.beginPath(); g.arc(100, 0, 28, 0, Math.PI * 2); g.fillStyle = C.acc; g.fill(); strokeIt(g, C.ink, 6); g.restore();
    g.font = '900 34px Montserrat'; g.textAlign = 'center'; g.fillStyle = C.ink; g.globalAlpha *= 1; g.save(); g.globalAlpha *= a; g.fillText('MILK', -230, 260); g.restore(); g.save(); g.globalAlpha *= b; g.fillStyle = C.acc; g.fillText('SOLID FOOD', 240, 260); g.restore();
  };
  SC.stature = (g, w, h, p, t, C) => {   // the fullness of the stature of Christ (Ephesians 4:13)
    p = calm(Math.min(1, t / 2.6));   // a slower story than the other scenes: it plays over the whole beat
    g.fillStyle = col(C.ink, 0.12); rr(g, -120, -270, 240, 530, 20); g.fill();
    for (let i = 0; i <= 20; i++) { const y = 240 - i * 24; g.beginPath(); g.moveTo(-120, y); g.lineTo(i % 5 ? -95 : -70, y); strokeIt(g, col(C.ink, 0.6), 4); }
    const top = -230, k = sm(0.05, 0.9, p), ht = 150 + (240 - top - 150 - 20) * k + Math.sin(t * 1.6) * 3 * k;
    g.save(); g.setLineDash([18, 14]); g.beginPath(); g.moveTo(-200, top); g.lineTo(200, top); strokeIt(g, C.acc, 6); g.restore();
    glow(g, 0, top, 160, C.acc, 0.35 + 0.35 * k);
    g.font = '900 28px Montserrat'; g.textAlign = 'left'; g.fillStyle = C.acc; g.fillText('CHRIST', 140, top - 16);
    const s = ht / 470, y0 = 240; g.save(); g.translate(20, y0); g.scale(s, s); g.fillStyle = C.ink;
    g.beginPath(); g.arc(0, -420, 50, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.moveTo(-70, -350); g.quadraticCurveTo(0, -375, 70, -350); g.lineTo(60, -170); g.lineTo(-60, -170); g.closePath(); g.fill();
    g.fillRect(-55, -175, 45, 175); g.fillRect(10, -175, 45, 175); g.restore();
    if (k > 0.97) rays(g, 20, y0 - ht + 50 * s, 60, 120 + 10 * Math.sin(t * 3), 10, t * 0.2, C.light, 0.5);
  };
  SC.roots = (g, w, h, p, t, C) => {   // let your roots grow deep into Him (Colossians 2:7)
    p = calm(Math.min(1, t / 2.6));   // a slower story than the other scenes: it plays over the whole beat
    const gy = 10; g.fillStyle = col(C.ink, 0.22); g.fillRect(-w / 2, gy, w, h / 2 - gy);
    for (let i = 0; i < 18; i++) { g.beginPath(); g.arc(-w / 2 + (i * 137) % w, gy + 40 + (i * 89) % 260, 6, 0, Math.PI * 2); g.fillStyle = col(C.ink, 0.18); g.fill(); }
    const rk = sm(0, 0.85, p), sway = Math.sin(t * 1.2) * 4;
    const root = (x, y, a, len, d) => { if (d > 4 || len < 14) return; const L = len * Math.min(1, Math.max(0, rk * 5 - d)); if (L <= 0) return; const x2 = x + Math.cos(a) * L, y2 = y + Math.sin(a) * L; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 0.3) * L * 0.5, y + Math.sin(a + 0.3) * L * 0.5, x2, y2); strokeIt(g, d < 2 ? C.acc : col(C.acc, 0.75), 18 - d * 3.5); if (L >= len * 0.99) { root(x2, y2, a - 0.45, len * 0.72, d + 1); root(x2, y2, a + 0.4, len * 0.68, d + 1); } };
    root(0, gy, Math.PI / 2, 120, 0); root(-10, gy, Math.PI / 2 + 0.7, 100, 1); root(10, gy, Math.PI / 2 - 0.7, 100, 1);
    g.save(); g.translate(0, gy); g.fillStyle = C.ink; g.beginPath(); g.moveTo(-26, 0); g.lineTo(-14, -120); g.lineTo(14, -120); g.lineTo(26, 0); g.fill();
    const ck = 0.45 + 0.25 * rk; g.translate(sway, -170); g.scale(ck, ck); for (const [x, y, r, c] of [[0, -40, 110, C.ink], [-100, 10, 80, C.ink], [100, 10, 80, C.ink], [0, 40, 90, C.ink], [-40, -50, 40, col(C.acc, 0.5)], [60, 10, 30, col(C.acc, 0.5)]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = c; g.fill(); } g.restore();
  };
  SC.newheart = (g, w, h, p, t, C) => {   // a new heart and a new spirit (Ezekiel 36:25-27)
    p = calm(Math.min(1, t / 2.6));   // a slower story than the other scenes: it plays over the whole beat
    const hp = (s) => { g.beginPath(); g.moveTo(0, 160 * s); g.bezierCurveTo(-260 * s, 0, -200 * s, -200 * s, 0, -90 * s); g.bezierCurveTo(200 * s, -200 * s, 260 * s, 0, 0, 160 * s); g.closePath(); };
    for (let i = 0; i < 14; i++) { const q = ((t * 0.6 + i / 14) % 1), x = -300 + (i * 97) % 600; g.save(); g.globalAlpha *= sm(0, 0.3, p) * (1 - q) * 0.8; g.translate(x, -300 + q * 260); g.beginPath(); g.moveTo(0, -16); g.quadraticCurveTo(12, 4, 0, 10); g.quadraticCurveTo(-12, 4, 0, -16); g.fillStyle = C.light; g.fill(); g.restore(); }
    const open = sm(0.5, 0.85, p), beat = 1 + 0.05 * Math.max(0, Math.sin(t * 5)) * open;
    g.save(); g.translate(0, 40); g.scale(beat, beat); hp(1); g.fillStyle = C.acc; g.fill(); glow(g, 0, 0, 260, C.acc, 0.4 * open); g.restore();
    const cr = sm(0.2, 0.5, p); const parts = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    parts.forEach(([sx, sy], i) => { const d = open * 180; g.save(); g.translate(sx * d, 40 + sy * d * 0.6 + open * open * 200); g.rotate(sx * open * 0.6); g.globalAlpha *= 1 - open; g.beginPath(); g.rect(sx < 0 ? -300 : 0, sy < 0 ? -220 : 0, 300, 220); g.clip(); hp(1.02); g.fillStyle = '#8a8f98'; g.fill(); strokeIt(g, '#5b6068', 8);
      if (cr) { g.beginPath(); g.moveTo(0, -90); g.lineTo(-20 * cr, -20); g.lineTo(15 * cr, 40); g.lineTo(0, 160); g.moveTo(-200, -10); g.lineTo(-60 * cr, 10); g.lineTo(60 * cr, -5); g.lineTo(200, 10); strokeIt(g, '#3c4048', 7); } g.restore(); });
  };
  // starter idea library, taken from Victor's books (Dec 2026); transcripts add to it
  const STARTER_IDEAS = { sources: ["God's Purpose for You", 'Be Focused & Valuable', '20 Healing Scriptures for You', 'Your Quiet Time with God', 'Relationship Nuggets (vol. 1)', '7 Christian FAQs (vol. 1)', 'E1 The Abiding Disciple', 'E2 The Heart of a Discipler', 'E3 Sharing Jesus with Strangers', 'E4 The Praying Discipler', 'E5 Persistent Discipleship', 'Lessons from the Early Christians: Boldness', 'Training of the Spirit 1: Regeneration', 'Training of the Spirit 2: Revelation', 'Training of the Spirit 3: Spiritual Growth', 'Training of the Spirit 4: The Right Diet', 'Training of the Spirit 5: The End Goal'], items: [
    ['God knew you before you were born', ['JEREMIAH 1:5'], 'Before I formed you in the womb I knew you', 'hands', ['WOMB', 'FORMED', 'KNEW'], "God's Purpose for You"],
    ['Your purpose is the meaning of your life', ['GENESIS 1:26'], 'Even a grain of sand exists for a purpose. How much more you?', 'path', ['PURPOSE', 'MEANING', 'EXIST'], "God's Purpose for You"],
    ['Seek first the kingdom', ['MATTHEW 6:33'], 'Seek first the kingdom of God and all these things shall be added', 'crown', ['SEEK', 'KINGDOM'], "God's Purpose for You"],
    ['Purpose is not your career', ['ACTS 9'], 'Your career is a platform through which God fulfils His purpose', 'ladder', ['CAREER', 'JOB', 'PLATFORM'], "God's Purpose for You"],
    ['Cast the net on the right side', ['JOHN 21:6'], 'Jesus meets your need to draw your attention to Himself', 'net', ['NET', 'FISH', 'FISHING'], "God's Purpose for You"],
    ['Do not idolise the miracle', ['JOHN 21:7'], 'We must not stay with the fish and forget Jesus', 'net', ['MIRACLE', 'MIRACLES', 'BREAKTHROUGH'], "God's Purpose for You"],
    ['Love the Provider, not the provision', ['JOHN 21:15'], 'Lovest thou me more than these? Feed my sheep', 'sheep', ['SHEEP', 'FEED', 'LOVEST'], "God's Purpose for You"],
    ['Power to be His witnesses', ['ACTS 1:8'], 'You shall receive power and be witnesses to the uttermost part', 'world', ['WITNESS', 'WITNESSES', 'POWER'], "God's Purpose for You"],
    ['God purpose is bigger than you', ['JEREMIAH 1:7'], 'If you can do it without God, it is not His purpose', 'mountain', ['BIGGER', 'IMPOSSIBLE', 'ACHIEVE'], "God's Purpose for You"],
    ['New creation, ministry of reconciliation', ['2 CORINTHIANS 5:17'], 'Old things are passed away; all things are become new', 'sunrise', ['NEW', 'CREATURE', 'RECONCILIATION'], "God's Purpose for You"],
    ['Focus is ignoring distractions', ['LUKE 10:41'], 'Focus is not the absence of distraction but the ability to ignore it', 'target', ['FOCUS', 'DISTRACTION', 'DISTRACTIONS'], 'Be Focused & Valuable'],
    ['Focus like the eagle', ['ISAIAH 40:31'], 'Desire fuelled by hunger is what sharpens the eagle\'s focus', 'eagle', ['EAGLE', 'HUNGER', 'DESIRE'], 'Be Focused & Valuable'],
    ['Ladder on the wrong wall', ['PROVERBS 14:12'], 'Years climbing a ladder only to find it on the wrong wall', 'ladder', ['LADDER', 'WALL', 'BUSY'], 'Be Focused & Valuable'],
    ['Write the vision, make it plain', ['HABAKKUK 2:2'], 'Without a written plan your purpose remains a wish', 'vision', ['VISION', 'WRITE', 'PLAN'], 'Be Focused & Valuable'],
    ['Less is more: give your one thing your first fruits', ['PROVERBS 3:9'], 'Do not give your one thing the leftovers of your day', 'seed', ['FIRSTFRUITS', 'LEFTOVERS'], 'Be Focused & Valuable'],
    ['Movement without direction is a treadmill', ['EPHESIANS 5:15'], 'Busyness is not progress; movement without direction is a treadmill', 'path', ['BUSYNESS', 'DIRECTION', 'MOVING'], 'Be Focused & Valuable'],
    ['God wants you well', ['COLOSSIANS 1:15'], 'Every sick person who encountered Jesus got their healing', 'healing', ['HEALING', 'HEALED', 'WELL'], '20 Healing Scriptures for You'],
    ['By His stripes you are healed', ['ISAIAH 53:5', '1 PETER 2:24'], 'He took our sicknesses and removed our diseases', 'healing', ['STRIPES', 'SICKNESS', 'DISEASE'], '20 Healing Scriptures for You'],
    ["God's word is health to all your flesh", ['PROVERBS 4:20-22'], 'They are life to those who find them, and health to all their flesh', 'bible', ['HEALTH', 'FLESH', 'WORD'], '20 Healing Scriptures for You'],
    ['Healing hands', ['MARK 16:18'], 'They shall lay hands on the sick and they shall recover', 'hands', ['HANDS', 'LAY', 'RECOVER'], '20 Healing Scriptures for You'],
    ['Nothing is impossible with God', ['LUKE 1:37'], 'You are not incurable; all hope is not lost', 'sunrise', ['INCURABLE', 'HOPE', 'IMPOSSIBLE'], '20 Healing Scriptures for You'],
    ['Quiet time: dedicated time alone with God', ['MARK 1:35'], 'Rising a great while before day, He went to a solitary place and prayed', 'quiettime', ['QUIET', 'ALONE', 'MORNING'], 'Your Quiet Time with God'],
    ['Not by might, nor by power, but by My Spirit', ['ZECHARIAH 4:6'], 'You never lack God\'s presence, whether you feel it or not', 'dove', ['SPIRIT', 'PRESENCE'], 'Your Quiet Time with God'],
    ['Your body is the temple of the Holy Ghost', ['1 CORINTHIANS 6:19'], 'God is in you because His Spirit is in you', 'lamp', ['TEMPLE', 'INDWELLING'], 'Your Quiet Time with God'],
    ['Keep a journal of what God says', ['HABAKKUK 2:2'], 'Write down the words you receive from the Lord', 'quiettime', ['JOURNAL', 'NOTES', 'WRITE'], 'Your Quiet Time with God'],
    ["God's love in relationships", ['1 CORINTHIANS 13:4-7'], 'Love your partner when you do and don\'t feel they deserve it', 'rings', ['PARTNER', 'LOVE', 'PATIENT'], 'Relationship Nuggets (vol. 1)'],
    ['Christ the sure foundation', ['1 CORINTHIANS 3:11'], 'Build your relationship on Christ, the sure foundation', 'foundation', ['FOUNDATION', 'ROCK', 'BUILD'], 'Relationship Nuggets (vol. 1)'],
    ['Shun insecurity and fear', ['1 JOHN 4:18'], 'Your identity is in Christ, not in your partner', 'shield', ['INSECURITY', 'IDENTITY', 'FEAR'], 'Relationship Nuggets (vol. 1)'],
    ['Heavenly wisdom', ['JAMES 3:17'], 'The wisdom from above is pure, peaceable and gentle', 'key', ['WISDOM', 'PURE', 'GENTLE'], 'Relationship Nuggets (vol. 1)'],
    ['Why Christians read the Bible', ['2 TIMOTHY 3:16'], 'All scripture is given by inspiration of God', 'bible', ['READ', 'BIBLE', 'SCRIPTURE'], '7 Christian FAQs (vol. 1)'],
    ['Why Christians go to church: the called-out assembly', ['MATTHEW 16:18'], 'Church, ekklesia, literally means the called-out assembly', 'church', ['CHURCH', 'ASSEMBLY'], '7 Christian FAQs (vol. 1)'],
    ['Why Christians fast', ['DANIEL 10:3'], 'Fasting sets aside the appetite to seek God', 'fasting', ['FAST', 'FASTING', 'APPETITE'], '7 Christian FAQs (vol. 1)'],
    ['Staying spiritual in a toxic environment', ['2 TIMOTHY 3:14'], 'Continue in the things you have learned', 'anchor', ['TOXIC', 'ENVIRONMENT', 'CONTINUE'], '7 Christian FAQs (vol. 1)'],
    ['Freedom from sin and habits', ['ROMANS 8:2'], 'The law of the Spirit of life has made me free', 'chains', ['FREE', 'HABIT', 'ADDICTION'], '7 Christian FAQs (vol. 1)'],
    ["I am the vine, you are the branches", ["JOHN 15:5"], "Jesus is the vine and you are the branch, and you are in Him", "vine", ["VINE", "BRANCH", "BRANCHES"], "E1 The Abiding Disciple"],
    ["Oneness with Christ", ["1 CORINTHIANS 6:17"], "Whoever is joined to the Lord becomes one spirit with Him", "vine", ["ONENESS", "JOINED", "IDENTIFICATION"], "E1 The Abiding Disciple"],
    ["The cross terminates the flesh", ["ROMANS 6:6"], "The cross doesn't refurbish the flesh; the cross terminates the flesh", "cross", ["FLESH", "TERMINATES", "OLD"], "E1 The Abiding Disciple"],
    ["The Father lifts up the fruitless branch", ["JOHN 15:2"], "He will bear you up and expose you to godly relationships", "vine", ["AIRO", "LIFT", "PRUNE"], "E1 The Abiding Disciple"],
    ["Abide in His love", ["JOHN 15:9"], "Base your relationship on His love for you, not your love for Him", "heart", ["ABIDE", "ABIDING", "LOVE"], "E1 The Abiding Disciple"],
    ["You cannot give what you don't have", ["EPHESIANS 3:19"], "When life squeezes you, what comes out is the fullness of God", "heart", ["GIVE", "FULLNESS", "SQUEEZES"], "E1 The Abiding Disciple"],
    ["Christianity is not a bed of roses", ["JOHN 15:18"], "It is an invitation into work and enduring persecution in love", "mountain", ["PERSECUTION", "SUFFERING", "ROSES"], "E1 The Abiding Disciple"],
    ["Jesus washed their feet", ["JOHN 13:14"], "Jesus is Lord and King, yet He washed their feet", "basin", ["FEET", "WASH", "SERVANT"], "E2 The Heart of a Discipler"],
    ["Be a disciple before a discipler", ["1 CORINTHIANS 11:1"], "You lead effectively when you first learn how to follow", "path", ["FOLLOW", "DISCIPLE", "LEAD"], "E2 The Heart of a Discipler"],
    ["Make disciples who make disciples", ["2 TIMOTHY 2:2"], "Make disciples who make disciples who make disciples", "multiply", ["DISCIPLES", "MULTIPLY", "REPLICATE"], "E2 The Heart of a Discipler"],
    ["Dig your well in the secret place", ["LUKE 10:42"], "You can't draw water from a well that isn't deep enough", "well", ["WELL", "DIG", "SECRET"], "E2 The Heart of a Discipler"],
    ["Accountability and vulnerability", ["HEBREWS 10:24"], "Praying for you, at 1 a.m., in the group chat", "chat", ["ACCOUNTABILITY", "VULNERABILITY", "STRUGGLING"], "E2 The Heart of a Discipler"],
    ["You don't need a special call", ["MATTHEW 28:19"], "God's Word already commanded us to go and make disciples", "world", ["CALLING", "CALL", "COMMANDED"], "E2 The Heart of a Discipler"],
    ["Let the Holy Spirit be the Teacher", ["JOHN 14:26"], "Sometimes doing nothing is doing something", "dove", ["TEACHER", "HELPER", "SILENCE"], "E2 The Heart of a Discipler"],
    ["Jesus at the well with a stranger", ["JOHN 4:7"], "Jesus was tired, yet He started a conversation by asking for water", "well", ["SAMARITAN", "STRANGER", "STRANGERS"], "E3 Sharing Jesus with Strangers"],
    ["From religion to relationship", ["JOHN 17:3"], "Hitting rock bottom, I stopped seeing God as religion", "sunrise", ["RELIGION", "RELATIONSHIP", "BOTTOM"], "E3 Sharing Jesus with Strangers"],
    ["Refuel at the gas station of God's presence", ["ISAIAH 40:31"], "Your tank is empty, you go to God, He fills your tank", "refuel", ["TANK", "TIRED", "RENEW"], "E3 Sharing Jesus with Strangers"],
    ["What's the worst that can happen?", ["ROMANS 1:16"], "What if one person comes to know God?", "target", ["WORST", "BOLD", "ASHAMED"], "E3 Sharing Jesus with Strangers"],
    ["Live fearlessly, He has overcome the world", ["JOHN 16:33"], "Take heart, I have overcome the world", "shield", ["FEARLESS", "OVERCOME", "FEAR"], "E3 Sharing Jesus with Strangers"],
    ["Prayer and fasting", ["MATTHEW 17:21"], "This kind goes out only by prayer and fasting", "fasting", ["FASTING", "FAST", "PRAYER"], "E4 The Praying Discipler"],
    ["The spirit is willing, the flesh is weak", ["MATTHEW 26:41"], "We don't lack the will; we lack the power", "chains", ["WILLING", "WEAK", "POWER"], "E4 The Praying Discipler"],
    ["A prayer routine, not a feeling", ["MARK 1:35"], "If you base discipleship on feelings, you will be inconsistent", "quiettime", ["ROUTINE", "SCHEDULE", "ALARM"], "E4 The Praying Discipler"],
    ["Jesus went a little farther", ["MATTHEW 26:39"], "You cannot take your disciples beyond where you have been", "path", ["FARTHER", "GETHSEMANE", "BEYOND"], "E4 The Praying Discipler"],
    ["Pray and do not faint", ["LUKE 18:1"], "Choose to pray instead of fainting", "lamp", ["FAINT", "PERSISTENT", "WIDOW"], "E4 The Praying Discipler"],
    ["Pray the Lord of the harvest", ["LUKE 10:2"], "Pray for labourers; your disciples are the labourers", "harvest", ["HARVEST", "LABOURERS", "LABORERS"], "E4 The Praying Discipler"],
    ["Shut the door and pray in secret", ["MATTHEW 6:6"], "God is interested in your secret prayer life", "door", ["SECRET", "RETREAT", "ROOM"], "E4 The Praying Discipler"],
    ["Come and dine", ["JOHN 21:12"], "He didn't scold them; He made them breakfast", "shorefire", ["BREAKFAST", "DINE", "SHORE"], "E5 Persistent Discipleship"],
    ["Do you love me? Feed my sheep", ["JOHN 21:17"], "Three denials, three questions: do you love Me?", "sheep", ["LOVE", "SHEEP", "DENIED"], "E5 Persistent Discipleship"],
    ["Persistent discipleship: remind them of the basics", ["2 PETER 1:12"], "Discipleship is simple in principle but hard in practice", "multiply", ["PERSISTENT", "REMIND", "BASICS"], "E5 Persistent Discipleship"],
    ["Grow step by step", ["1 PETER 2:2"], "Start with five minutes, then add weight like at the gym", "weights", ["WEIGHT", "MINUTES", "PROGRESSION"], "E5 Persistent Discipleship"],
    ["Godly community keeps you going", ["HEBREWS 10:25"], "Graduates drift when they don't plug into community", "church", ["COMMUNITY", "DRIFT", "BACKSLIDE"], "E5 Persistent Discipleship"],
    ["The Holy Spirit is the cheat code", ["JOHN 16:7"], "Disciples should look like Jesus, not like us", "dove", ["HELPER", "COUNSELOR", "BOLDNESS"], "E5 Persistent Discipleship"],
    ["From timid to bold", ["ACTS 2:4"], "Peter was a normal person; the Holy Spirit made the difference", "pentecost", ["TIMID", "BOLD", "FILLED"], "Lessons from the Early Christians: Boldness"],
    ["Yield to the Holy Spirit", ["ACTS 4:31"], "Let go and let the Holy Spirit guide your words", "dove", ["YIELD", "ALLOW", "GUIDE"], "Lessons from the Early Christians: Boldness"],
    ["Die to your reputation", ["GALATIANS 2:20"], "I want my reputation to scream Jesus", "cross", ["REPUTATION", "THINK", "SELF"], "Lessons from the Early Christians: Boldness"],
    ["Fear is bigger than the moment", ["2 TIMOTHY 1:7"], "The worst that happens: they disagree and walk away", "megaphone", ["FEAR", "AFRAID", "WORST"], "Lessons from the Early Christians: Boldness"],
    ["Share your testimony", ["MARK 5:19"], "I may not know much, but I know what Jesus did in me", "megaphone", ["TESTIMONY", "STORY", "SHARE"], "Lessons from the Early Christians: Boldness"],
    ["Rise up and walk", ["ACTS 3:6"], "Such as I have, I give you: in Jesus' name, rise up and walk", "gate", ["RISE", "WALK", "CRIPPLED"], "Lessons from the Early Christians: Boldness"],
    ["Bold but not proud", ["ACTS 3:12"], "Why look at us, as if by our own power he walks?", "gate", ["PROUD", "PRIDE", "GLORY"], "Lessons from the Early Christians: Boldness"],
    ["From self-conscious to Jesus-conscious", ["COLOSSIANS 3:2"], "Move from being self-conscious to being Jesus-conscious", "target", ["CONSCIOUS", "CONSCIOUSNESS"], "Lessons from the Early Christians: Boldness"],
    ["We cannot but speak", ["ACTS 4:20"], "You can't speak of what you've seen if you've seen nothing", "megaphone", ["SEEN", "HEARD", "SPEAK"], "Lessons from the Early Christians: Boldness"],
    ["Pray for loved ones", ["1 TIMOTHY 2:1"], "I prayed for my dad two years; now he's on fire for Jesus", "lamp", ["DAD", "FAMILY", "LOVED"], "Lessons from the Early Christians: Boldness"],
    ["Kindness invites, pride pushes away", ["1 CORINTHIANS 8:1"], "A free coffee opens the door to why: Jesus", "coffee", ["KINDNESS", "KIND", "INVITE"], "Lessons from the Early Christians: Boldness"],
    ["Plant the seed anyway", ["1 CORINTHIANS 3:6"], "Even if they walk away, you still planted the seed", "seed", ["SEED", "PLANT", "RECEPTIVE"], "Lessons from the Early Christians: Boldness"],
    ["Not refurbished, made new", ["TITUS 3:5"], "The old you was not refurbished; it was put away, and a new you came alive", "newheart", ["REGENERATION", "RENEWAL", "REFURBISHED"], "Training of the Spirit 1: Regeneration"],
    ["A new heart, soft towards God", ["EZEKIEL 36:26"], "He takes away the stony heart and gives you a tender, responsive heart", "newheart", ["STONY", "TENDER", "SOFT"], "Training of the Spirit 1: Regeneration"],
    ["Fellowship is who you are, communion is what you do", ["1 JOHN 1:3"], "Fellowship is who you are; communion is what you do", "people", ["FELLOWSHIP", "COMMUNION", "KOINONIA"], "Training of the Spirit 1: Regeneration"],
    ["Run to God like a child to Dad", ["ROMANS 8:15"], "Like a child who runs to the door when Dad comes home", "door", ["CHILD", "DAD", "EAGER"], "Training of the Spirit 1: Regeneration"],
    ["He gives the desire and the power", ["PHILIPPIANS 2:13"], "The Spirit gives you both the desire and the power to please Him", "dove", ["DESIRE", "POWER", "PLEASE"], "Training of the Spirit 1: Regeneration"],
    ["Pray instead of worry", ["PHILIPPIANS 4:6"], "Prioritise prayer and thanksgiving over worry", "storm", ["WORRY", "ANXIOUS", "THANKSGIVING"], "Training of the Spirit 1: Regeneration"],
    ["Guard your heart and your thoughts", ["PHILIPPIANS 4:8", "PROVERBS 4:23"], "The first territory a watchman guards is the heart", "shield", ["THOUGHTS", "WATCHMAN", "GUARD"], "Training of the Spirit 1: Regeneration"],
    ["Revelation is knowledge born of intimacy", ["EPHESIANS 1:17"], "You can Google a place, or you can live there", "vision", ["REVELATION", "EPIGNOSIS", "INTIMATE"], "Training of the Spirit 2: Revelation"],
    ["Not smart, just Spirit-taught", ["1 CORINTHIANS 2:10"], "We did not embrace salvation because we were smart", "dove", ["WISDOM", "SMART", "INTELLECT"], "Training of the Spirit 2: Revelation"],
    ["What no eye has seen", ["1 CORINTHIANS 2:9"], "God has revealed it to us by His Spirit", "stars", ["REVEALED", "HIDDEN", "MYSTERY"], "Training of the Spirit 2: Revelation"],
    ["Everything except self-reliance", ["REVELATION 21:23"], "Even in eternity we will not be self-sufficient", "lamp", ["RELIANCE", "RELY", "SELF-SUFFICIENT"], "Training of the Spirit 2: Revelation"],
    ["Saved spirit, soul and body", ["1 THESSALONIANS 5:23"], "Your spirit is saved now; your soul is being renewed", "sunrise", ["SOUL", "SANCTIFICATION", "RENEWING"], "Training of the Spirit 3: Spiritual Growth"],
    ["Don't stay a baby Christian", ["1 CORINTHIANS 3:1"], "It's okay to start carnal; don't stay carnal too long", "milk", ["CARNAL", "BABY", "INFANTS"], "Training of the Spirit 3: Spiritual Growth"],
    ["Be holy, for He is holy", ["1 PETER 1:16"], "Holy means pure and set apart for God", "flame", ["HOLY", "HOLINESS", "PURE"], "Training of the Spirit 3: Spiritual Growth"],
    ["Love is the first measure of growth", ["1 PETER 1:22", "1 CORINTHIANS 13:2"], "Growth isn't measured by how loud you pray, but by your love walk", "heart", ["LOVE", "GRUDGES", "FORGIVE"], "Training of the Spirit 3: Spiritual Growth"],
    ["Born of imperishable seed", ["1 PETER 1:23"], "The Word of the Lord endures forever", "seed", ["IMPERISHABLE", "SEED", "ENDURES"], "Training of the Spirit 3: Spiritual Growth"],
    ["Crave the pure milk of the Word", ["1 PETER 2:2"], "Like a newborn, cry out for the pure Word", "milk", ["CRAVE", "MILK", "NEWBORN"], "Training of the Spirit 4: The Right Diet"],
    ["The proof of growth is fruit", ["HEBREWS 5:14"], "The proof of growth is not excitement; it is fruitfulness", "vine", ["FRUIT", "FRUITFULNESS", "EXCITEMENT"], "Training of the Spirit 4: The Right Diet"],
    ["Keep feeding the basics", ["1 CORINTHIANS 3:2"], "Don't give up on a new believer; keep feeding them the basics", "sheep", ["BASICS", "FEEDING", "NEW"], "Training of the Spirit 4: The Right Diet"],
    ["Scripture like brushing your teeth", ["JOSHUA 1:8"], "A daily routine in the Word, like brushing your teeth", "quiettime", ["ROUTINE", "DAILY", "NOTES"], "Training of the Spirit 4: The Right Diet"],
    ["Christ is the right diet", ["COLOSSIANS 2:6"], "Milk or solid food, the nutrient in both is Christ", "roots", ["DIET", "NUTRIENT", "ROOTS"], "Training of the Spirit 4: The Right Diet"],
    ["Let your roots grow deep", ["COLOSSIANS 2:7"], "Let your roots grow down into Him and your life be built on Him", "roots", ["ROOTED", "BUILT", "OVERFLOWING"], "Training of the Spirit 4: The Right Diet"],
    ["Know the end goal of your training", ["EPHESIANS 4:13"], "A striker and a goalkeeper don't train the same way", "target", ["GOAL", "TRAINING", "DESTINATION"], "Training of the Spirit 5: The End Goal"],
    ["Grow to the stature of Christ", ["EPHESIANS 4:13"], "Jesus is the peak of what it means to be a man in Christ", "stature", ["STATURE", "FULLNESS", "MATURE"], "Training of the Spirit 5: The End Goal"],
    ["What would Jesus do in your shoes?", ["1 JOHN 2:6"], "If Jesus grew up in a bar, would He leave it the same?", "path", ["PICTURE", "SITUATION", "BAR"], "Training of the Spirit 5: The End Goal"],
    ["Maturity cannot be faked", ["EPHESIANS 4:15"], "You can't fake it; you grow into it", "stature", ["FAKE", "GROW", "MATURITY"], "Training of the Spirit 5: The End Goal"],
    ["From knowledge to conviction", ["PSALM 119:11"], "Take one verse into your day until conviction is formed", "bible", ["CONVICTION", "CONVICTED", "MEDITATE"], "Training of the Spirit 5: The End Goal"],
    ["It's Christ in me", ["GALATIANS 2:20", "HEBREWS 4:10"], "It's not just Victor taking this exam; it's Christ in me", "sunrise", ["REST", "CHRIST", "EXAM"], "Training of the Spirit 5: The End Goal"],
    ["Your future is written in Scripture", ["2 TIMOTHY 3:16"], "Your future isn't found on Instagram or in Nollywood; it's in Scripture", "bible", ["FUTURE", "EQUIPPED", "REPROOF"], "Training of the Spirit 5: The End Goal"]
  ].map(([theme, verses, phrase, picture, words, from]) => ({ theme, verses, phrase, picture, words, from })) };
  /* ---------- more pictures: a main drawing with two small companions, drawn on line by line (from pics.txt) ---------- */
  const PICS = /*PICS*/{ icons: {}, pics: {} };
  const p2d = {}, linesOf = n => p2d[n] ||= (PICS.icons[n] || []).map(d => new Path2D(d));
  function lineArt(g, n, x, y, size, p, C, w = 1.5) {
    if (p <= 0) return; g.save(); g.translate(x - size / 2, y - size / 2); g.scale(size / 24, size / 24); g.lineCap = g.lineJoin = 'round'; const L = linesOf(n);
    g.fillStyle = col(C.acc, 0.3 * sm(0.5, 1, p)); for (const q of L) g.fill(q);
    g.strokeStyle = C.ink; g.lineWidth = w; if (p < 1) g.setLineDash([64, 64]); L.forEach((q, i) => { if (p < 1) g.lineDashOffset = 64 * (1 - clamp(p * 1.25 - i * 0.04, 0, 1)); g.stroke(q); }); g.restore();
  }
  function drawPic(name, [main, a, b]) {
    let h0 = 0; for (const c of name) h0 = (h0 * 31 + c.charCodeAt(0)) >>> 0; const kind = h0 % 4, side = h0 & 16 ? 1 : -1;
    const bub = (g, n, x, y, r, t, at, C) => { const k = calm((t - at) / 0.8); if (k <= 0) return; const yy = y + Math.sin(t * 0.8 + x) * 7; g.save(); g.globalAlpha *= k; g.fillStyle = C.acc; g.beginPath(); g.arc(x, yy, r * (0.8 + 0.2 * k), 0, 7); g.fill(); const D = light(C.acc) ? '#162536' : '#ffffff'; lineArt(g, n, x, yy, r * 1.15, 1, { ink: D, acc: D }, 1.8); g.restore(); };
    return (g, w, h, p, t, C) => {
      const q = clamp(t / 1.5, 0, 1), sway = Math.sin(t * 0.55) * 5;
      if (kind === 0) {          // a disc with the companions at its shoulders
        glow(g, 0, 0, 360, C.acc, 0.28 * p); g.fillStyle = col(C.ink, 0.1); g.beginPath(); g.arc(0, 10, 236 * (0.9 + 0.1 * p), 0, 7); g.fill();
        lineArt(g, main, 0, 10 + sway, 300, q, C); bub(g, a, -side * 268, -128, 66, t, 0.8, C); bub(g, b, side * 268, 132, 66, t, 1.3, C);
      } else if (kind === 1) {   // the main drawing to one side, companions stacked beside it
        const x = -side * 150; g.fillStyle = col(C.acc, 0.16 * p); g.beginPath(); g.ellipse(x, 20, 270, 230, side * 0.3, 0, 7); g.fill();
        lineArt(g, main, x, 10 + sway, 340, q, C); const k = calm((t - 0.6) / 0.8); g.save(); g.globalAlpha *= 0.5 * k; g.beginPath(); g.moveTo(side * 215, -118); g.lineTo(side * 215, 128); strokeIt(g, col(C.ink, 0.6), 4); g.restore(); bub(g, a, side * 215, -124, 78, t, 0.8, C); bub(g, b, side * 215, 134, 78, t, 1.3, C);
      } else if (kind === 2) {   // standing on a hill
        glow(g, side * 220, -170, 260, C.acc, 0.3 * p); g.fillStyle = col(C.ink, 0.12); g.beginPath(); g.moveTo(-w / 2, h / 2); g.lineTo(-w / 2, 190); g.quadraticCurveTo(-side * 60, 40 + 50 * (1 - p), w / 2, 200); g.lineTo(w / 2, h / 2); g.fill();
        g.fillStyle = col(C.acc, 0.22); g.beginPath(); g.moveTo(-w / 2, h / 2); g.lineTo(-w / 2, 262); g.quadraticCurveTo(side * 120, 170, w / 2, 280); g.lineTo(w / 2, h / 2); g.fill();
        lineArt(g, main, -side * 60, -28 + sway * 0.4, 300, q, C); bub(g, a, side * 262, -170, 62, t, 0.8, C); bub(g, b, -side * 330, -110, 52, t, 1.3, C);
      } else {                   // companions travelling round a ring
        const k = calm(t / 1.2); g.save(); g.setLineDash([4, 22]); g.beginPath(); g.ellipse(0, 0, 330, 238, 0, 0, Math.PI * 2 * k); strokeIt(g, col(C.ink, 0.45), 6); g.restore(); g.fillStyle = col(C.acc, 0.18 * p); g.beginPath(); g.arc(0, 0, 178, 0, 7); g.fill();
        lineArt(g, main, 0, 0, 246, q, C); const r = t * 0.1 * side + (side > 0 ? 3.6 : -0.6); bub(g, a, Math.cos(r) * 330, Math.sin(r) * 238, 60, t, 0.8, C); bub(g, b, Math.cos(r + Math.PI) * 330, Math.sin(r + Math.PI) * 238, 60, t, 1.3, C);
      }
    };
  }
  const PIC_WORDS = {};
  for (const [n, [ic, ws]] of Object.entries(PICS.pics)) { const id = SC[n] ? n + '2' : n; SC[id] = drawPic(id, ic); PIC_WORDS[id] = ws; }
  const SCENES = Object.keys(SC);
  // words that suggest a scene, for when Claude is not planning the reel
  const SCENE_WORDS = {
    sunrise: 'HOPE MORNING MERCIES DAWN SUNRISE RESTORE RESTORATION RESURRECTION RISEN TOMORROW', cross: 'CROSS CALVARY JESUS CHRIST SACRIFICE BLOOD SAVED SALVATION SAVIOUR SAVIOR REDEMPTION GRACE FORGIVEN FORGIVENESS',
    bible: 'BIBLE SCRIPTURE SCRIPTURES WRITTEN STUDY TRUTH VERSE GOSPEL', dove: 'SPIRIT HOLY DOVE PEACE COMFORTER ANOINTING PRESENCE', flame: 'FIRE PASSION REVIVAL BURN BURNING ZEAL',
    path: 'PATH JOURNEY WALK ROAD STEPS DIRECTION FOLLOW PURPOSE DESTINY', mountain: 'MOUNTAIN MOUNTAINS CHALLENGE OBSTACLE CLIMB GIANT GIANTS DIFFICULT', seed: 'SEED SEEDS GROW GROWTH GROWING SOW PLANT MUSTARD',
    lamp: 'LIGHT LAMP DARKNESS DARK SHINE CANDLE PRAY PRAYER PRAYING', heart: 'LOVE HEART LOVED LOVES COMPASSION KINDNESS', storm: 'STORM STORMS FEAR AFRAID ANXIETY WORRY WIND WAVES TROUBLE',
    door: 'DOOR DOORS OPPORTUNITY OPENED ACCESS INVITATION', chains: 'FREE FREEDOM CHAINS BONDAGE ADDICTION DELIVERANCE DELIVERED BROKEN', anchor: 'ANCHOR STEADY STABLE SECURE FIRM',
    shield: 'PROTECT PROTECTION SHIELD ARMOUR ARMOR DEFEND SAFE SAFETY FAITHFUL', water: 'WATER RIVER THIRSTY REFRESH', crown: 'KING KINGDOM CROWN REIGN ROYAL THRONE GLORY VICTORY',
    stars: 'STARS PROMISE PROMISES ABRAHAM DESCENDANTS HEAVEN HEAVENS DREAM', hourglass: 'WAIT WAITING PATIENCE PATIENT SEASON SEASONS', tree: 'TREE',
    people: 'FAMILY COMMUNITY TOGETHER BROTHERS SISTERS FELLOWSHIP FRIENDS', bread: 'BREAD COMMUNION TABLE FEAST HUNGRY FOOD SUPPER', key: 'KEY KEYS SECRET UNLOCK AUTHORITY',
    world: 'WORLD NATIONS MISSION MISSIONS EARTH EVERYWHERE GLOBAL',
    net: 'NET NETS FISH FISHING FISHERMAN CATCH BOAT SHIP MULTITUDE', hands: 'HANDS HAND HOLD HELD CARE CARES FORMED WOMB', vision: 'VISION PLAN PLANS GOAL GOALS WRITE TABLET LIST', target: 'FOCUS FOCUSED DISTRACTION DISTRACTIONS PRIORITY PRIORITIES TARGET AIM',
    healing: 'HEAL HEALED HEALING HEALTH SICK SICKNESS DISEASE STRIPES WHOLE CURE', quiettime: 'QUIET ALONE SOLITARY DEVOTION JOURNAL EARLY MEDITATE MEDITATION', rings: 'MARRIAGE MARRIED SPOUSE PARTNER HUSBAND WIFE WEDDING RELATIONSHIP COURTSHIP DATING',
    foundation: 'FOUNDATION ROCK BUILD BUILT HOUSE SURE SOLID', fasting: 'FAST FASTING HUNGER APPETITE', church: 'CHURCH ASSEMBLY GATHERING GATHER CONGREGATION SERVICE', sheep: 'SHEEP LAMB LAMBS SHEPHERD FLOCK FEED', eagle: 'EAGLE EAGLES WINGS SOAR FLY', ladder: 'LADDER BUSY BUSYNESS WALL SUCCESS CAREER',
    vine: 'VINE BRANCH BRANCHES ABIDE ABIDING PRUNE PRUNING VINEDRESSER GRAPES FRUITFUL', basin: 'WASH WASHING FEET SERVE SERVANT SERVING TOWEL HUMBLE', well: 'WELL SAMARITAN THIRST DIG DIGGING BUCKET', refuel: 'RENEW STRENGTH TIRED WEARY EMPTY TANK FILLED REFILL', chat: 'ACCOUNTABILITY GROUPCHAT TEXT TEXTED MESSAGE VULNERABLE VULNERABILITY',
    multiply: 'DISCIPLE DISCIPLES DISCIPLER DISCIPLESHIP MULTIPLY REPLICATE FAITHFUL', weights: 'WEIGHT WEIGHTS PROGRESS PROGRESSION GRADUALLY MUSCLE TRAINING', shorefire: 'BREAKFAST DINE SHORE COALS', harvest: 'HARVEST LABOURERS LABORERS FIELD FIELDS REAP',
    gate: 'RISE WALK CRIPPLED LAME BEAUTIFUL', pentecost: 'PENTECOST TONGUES BAPTISM BAPTIZED FILLED', megaphone: 'BOLD BOLDNESS BOLDLY SPEAK PREACH PREACHED PROCLAIM UNASHAMED ASHAMED', coffee: 'COFFEE KIND KINDNESS GENEROUS WARMTH', jail: 'JAIL PRISON PRISONER CAPTIVE THREATENED WARNED',
    milk: 'MILK SOLID INFANT INFANTS BABY BABIES DIGEST DIET NUTRIENTS CRAVE', stature: 'STATURE FULLNESS MATURE MATURITY MEASURE CHRISTLIKE', roots: 'ROOT ROOTS ROOTED', newheart: 'REGENERATION REGENERATED STONY STONE TENDER BORN'
  };
  const WORD2SCENE = {}; for (const [k, v] of Object.entries(SCENE_WORDS)) for (const w of v.split(' ')) WORD2SCENE[w] ||= k;
  // every word or phrase that calls for a picture -> all the pictures that suit it
  const CALLS = new Map(), stem = w => w.replace(/'S$/, '').replace(/(?:ING|ED|ES|S|LY)$/, m => w.length - m.length >= 4 ? '' : m), call = (k, n) => { const id = k.split(' ').map(stem).join(' '); (CALLS.get(id) || CALLS.set(id, []).get(id)).push(n); };
  for (const [k, v] of Object.entries(PIC_WORDS)) for (const w of new Set(v)) call(w, k); for (const [k, v] of Object.entries(SCENE_WORDS)) for (const w of v.split(' ')) call(w, k);
  /* How well each picture suits a stretch of speech. Phrases count more than words, and words he uses all the time count less.
     ws: bare words in capitals; df: how often each word comes in the whole talk. Gives [{ n, sc, i }], best first; i = the word that called for it. */
  function matchPics(ws, df) {
    const st = ws.map(stem), got = {}; const add = (ns, sc, i, k) => { for (const n of new Set(ns)) { const g = got[n] ||= { n, sc: 0, i, L: 1, top: 0, seen: new Set() }; if (g.seen.has(k)) continue; g.seen.add(k); g.sc += sc / Math.sqrt(g.seen.size); if (sc > g.top) { g.top = sc; g.i = i; g.L = k.split(' ').length; } } };
    for (let i = 0; i < ws.length; i++) for (let L = 4; L >= 1; L--) {
      if (i + L > ws.length) continue; const k = st.slice(i, i + L).join(' '), ns = CALLS.get(k); if (!ns) continue;
      if (L > 1) add(ns, 2.2 + L, i + L - 1, k); else if (!STOP.has(ws[i])) add(ns, clamp(3.4 - Math.log2(1 + (df && df[ws[i]] || 1)) * 0.42, 0.6, 3), i, k);
    }
    return Object.values(got).sort((a, b) => b.sc - a.sc);
  }
  function addSceneWords(map) { for (const [w, k] of Object.entries(map || {})) if (SC[k]) WORD2SCENE[String(w).toUpperCase()] ||= k; }
  function sceneVisual(g, b, since, dark, M) {
    const name = SC[b.a] ? b.a : 'sunrise', p = calm(since / 1.1), pw = W - 120, ph = 640, cy = 1210;
    const C = { ink: dark ? '#ffffff' : M.inkL, acc: dark ? M.accD : M.accL, light: '#ffffff', soft: dark ? M.light : M.dark[1] };
    if (dark && C.acc === '#0e2132') C.acc = M.light;
    if (!dark && C.ink === C.acc) C.ink = M.dark[1];
    g.save(); g.translate(W / 2, cy);
    shadowed(g, () => { g.fillStyle = dark ? 'rgba(255,255,255,.10)' : col(M.dark[1], 0.07); rr(g, -pw / 2, -ph / 2, pw, ph, 40); g.fill(); });
    rr(g, -pw / 2, -ph / 2, pw, ph, 40); g.clip();
    g.lineCap = 'round'; g.lineJoin = 'round';
    try { SC[name](g, pw, ph, p, since, C); } catch (e) {}
    g.restore();
    if (b.b) { g.save(); const a = calm((since - 0.5) / 0.7); g.globalAlpha *= a; g.font = '900 44px Montserrat'; const label = String(b.b).toUpperCase().slice(0, 34), lw = g.measureText(label).width + 58; pill(g, (W - lw) / 2, cy + ph / 2 + (1 - a) * 16, label, C.acc, C.acc === '#ffffff' || C.acc === '#ffe08a' || C.acc === M.light ? '#141414' : '#ffffff', 44); g.restore(); }
  }
  /* ---------- idea library: Victor's recurring themes, verses and pictures, distilled by Claude from his transcripts ---------- */
  function plainTranscript(name, text) {
    text = String(text).replace(/\r/g, '');
    if (/\.(srt|vtt)$/i.test(name) || /-->/.test(text.slice(0, 2000))) text = text.split('\n').filter(l => !/-->/.test(l) && !/^\d+$/.test(l.trim()) && !/^WEBVTT/.test(l)).join(' ').replace(/<[^>]+>/g, '');
    else if (/\.json$/i.test(name)) { try { const j = JSON.parse(text); text = (Array.isArray(j) ? j : j.segments || j.segs || []).map(s => s.text || '').join(' '); } catch (e) {} }
    return text.replace(/\s+/g, ' ').trim();
  }
  async function buildIdeas(sample, files, lib, onProgress) {
    lib = lib && lib.items ? lib : { items: [], sources: [] };
    const jobs = [];
    for (const f of files) { const tx = plainTranscript(f.name, f.text); for (let i = 0; i < tx.length; i += 24000) jobs.push({ name: f.name, part: Math.floor(i / 24000) + 1, text: tx.slice(i, i + 24000) }); }
    let done = 0;
    for (const j of jobs) {
      onProgress && onProgress(done, jobs.length, j.name);
      const prompt = `You help the social media editor of CharisFolks, a Christian ministry hosted by Victor Ojo. Below is part of a transcript of one of his podcast episodes or Bible lessons ("${j.name}").
List the ideas in it that would make strong short-video moments, as JSON only:
{"items":[{"theme":"the idea in 3 to 7 words","verses":["JOHN 15:5"],"phrase":"a memorable line he says, at most 14 words","picture":"one scene name","words":["KEYWORD"]}]}
"picture" must be one of: ${SCENES.join(', ')}, the one that best shows the idea.
"words": 1 to 4 single uppercase words he uses when he talks about this idea (so the app can recognise it later).
Give 4 to 10 items. Quote verses only if he mentions them.

Transcript:
${j.text}`;
      try {
        const r = await sample.json(prompt, { modelTier: 'default' });
        for (const it of (r.items || [])) if (it && it.theme) lib.items.push({ theme: String(it.theme).slice(0, 80), verses: (it.verses || []).map(String).slice(0, 3), phrase: String(it.phrase || '').slice(0, 120), picture: SC[it.picture] ? it.picture : '', words: (it.words || []).map(w => String(w).toUpperCase().replace(/[^A-Z']/g, '')).filter(w => w.length > 2).slice(0, 4), from: j.name });
      } catch (e) { console.error(e); }
      done++;
    }
    lib.sources = [...new Set([...(lib.sources || []), ...files.map(f => f.name)])];
    lib.items = lib.items.slice(-600); lib.updated = new Date().toISOString().slice(0, 10);
    onProgress && onProgress(done, jobs.length, '');
    return lib;
  }
  // the most relevant ideas for a transcript, as short lines for Claude's prompt
  function ideasText(lib, text, max = 30) {
    if (!lib || !lib.items || !lib.items.length) return '';
    const T = ' ' + String(text || '').toUpperCase() + ' ';
    const sc = it => it.words.reduce((s, w) => s + (T.includes(' ' + w + ' ') ? 2 : 0), 0) + it.verses.reduce((s, v) => s + (T.includes(v.toUpperCase().split(' ')[0]) ? 1 : 0), 0);
    return lib.items.map(it => ({ it, s: sc(it) })).sort((a, b) => b.s - a.s).slice(0, max)
      .map(({ it }) => `- ${it.theme}${it.picture ? ' (picture: ' + it.picture + ')' : ''}${it.verses.length ? '; verses: ' + it.verses.join(', ') : ''}${it.phrase ? '; he says: "' + it.phrase + '"' : ''}`).join('\n');
  }
  function ideasWords(lib) { const m = {}; for (const it of (lib && lib.items) || []) if (it.picture) for (const w of it.words) if (!STOP.has(w) && w.length > 3) m[w] ||= it.picture; return m; }
  // the info graphic for the current beat
  function visual(g, st, b, t, dark, M) {
    if (b.kind === 'scene') return sceneVisual(g, b, t - b.t, dark, M);
    const since = t - b.t, inA = calm(since / 0.7), ink = dark ? '#ffffff' : M.inkL, acc = dark ? M.accD : M.accL;
    const cardBg = dark ? 'rgba(255,255,255,.14)' : M.dark[1], cardInk = dark ? M.accD : M.accD === M.dark[1] ? '#ffffff' : M.accD;
    const cy = 1080;
    g.save(); g.translate(0, (1 - inA) * 48); g.globalAlpha = calm(since / 0.5);
    if (b.kind === 'card' || b.kind === 'quote') {
      g.translate(W / 2, cy);
      g.font = `900 72px Montserrat`; const lines = wrap(g, b.b.toUpperCase(), W - 220).slice(0, 3), h = 120 + lines.length * 80;
      shadowed(g, () => { g.fillStyle = cardBg; rr(g, -W / 2 + 60, -h / 2, W - 120, h, 34); g.fill(); });
      g.fillStyle = cardInk; g.globalAlpha *= 0.8; g.font = `700 24px ${MONO}`; g.textAlign = 'left'; g.fillText(b.a.toUpperCase(), -W / 2 + 110, -h / 2 + 64); g.globalAlpha = calm(since / 0.5);
      g.font = `900 72px Montserrat`; lines.forEach((l, i) => g.fillText(l, -W / 2 + 110, -h / 2 + 150 + i * 80));
    } else if (b.kind === 'verse') {
      g.translate(W / 2, cy); g.font = `600 50px ${SERIF}`; const vq = b.b.toLowerCase().replace(/^./, c => c.toUpperCase()), lines = wrap(g, '“' + vq + '”', W - 260).slice(0, 4), h = 230 + lines.length * 64;
      shadowed(g, () => { g.fillStyle = cardBg; rr(g, -W / 2 + 60, -h / 2, W - 120, h, 34); g.fill(); });
      const I = iconImg('book-open', '#ffffff'); g.fillStyle = acc; rr(g, -W / 2 + 100, -h / 2 + 40, 96, 96, 24); g.fill(); if (I) g.drawImage(I, -W / 2 + 116, -h / 2 + 56, 64, 64);
      g.fillStyle = cardInk; g.font = '900 64px Montserrat'; g.textAlign = 'left'; g.fillText(b.a.toUpperCase(), -W / 2 + 224, -h / 2 + 112);
      g.fillStyle = '#ffffff'; g.font = `600 50px ${SERIF}`; lines.forEach((l, i) => g.fillText(l, -W / 2 + 110, -h / 2 + 224 + i * 66));
    } else if (b.kind === 'tags') {
      const items = b.b.split(',').map(s => s.trim().toUpperCase()).filter(Boolean).slice(0, 3), icon = ICONS[b.a] ? b.a : 'sparkles';
      const x0 = 90, y0 = cy - (items.length - 1) * 70; const ip = 0.85 + 0.15 * calm(since / 0.6);
      g.save(); g.translate(x0 + 100, y0); g.scale(ip, ip); shadowed(g, () => { g.fillStyle = acc; rr(g, -100, -100, 200, 200, 46); g.fill(); });
      const I = iconImg(icon, dark && acc === M.accD && M.accD !== '#0e2132' ? M.dark[1] : '#ffffff'); if (I) g.drawImage(I, -70, -70, 140, 140); g.restore();
      items.forEach((s, i) => { const a = calm((since - 0.3 - i * 0.4) / 0.6); if (a <= 0) return; g.save(); g.globalAlpha *= a; g.translate(x0 + 240 + (1 - a) * 30, y0 + i * 140); pill(g, 0, 0, s, i === 1 ? '#e5322d' : '#121212', '#ffffff', 54); g.restore(); });
    } else if (b.kind === 'number' || b.kind === 'tiles') {
      const items = b.kind === 'number' ? [{ v: b.a, l: b.b }] : b.a.split(';').map(s => s.trim()).filter(Boolean).slice(0, 3).map(s => { const m = s.match(/^(\S+)\s*(.*)$/); return { v: m[1], l: m[2] }; });
      const n = items.length, tw = n === 1 ? 420 : 290, gap = 30, x0 = (W - (n * tw + (n - 1) * gap)) / 2;
      items.forEach((it, i) => {
        const a = calm((since - i * 0.45) / 0.7); if (a <= 0) return; const x = x0 + i * (tw + gap), mid = n === 1 || i === 1;
        g.save(); g.globalAlpha *= a; g.translate(x + tw / 2, cy + (1 - a) * 30);
        shadowed(g, () => { g.fillStyle = mid ? acc : '#ffffff'; rr(g, -tw / 2, -tw / 2, tw, tw, 36); g.fill(); });
        const num = parseFloat(String(it.v).replace(/[,#]/g, '')), shown = isFinite(num) && !/#/.test(it.v) ? fmtN(Math.round(num * calm((since - i * 0.45) / 1.1))) : it.v;
        g.fillStyle = mid && acc !== '#ffffff' && acc !== '#ffe08a' ? '#ffffff' : '#141414'; g.textAlign = 'center';
        const fs = fitFont(g, String(shown), 'Montserrat', 900, tw - 40, 1, n === 1 ? 200 : 130, 50).size; g.font = `900 ${fs}px Montserrat`; g.fillText(shown, 0, fs * 0.3);
        g.font = `800 ${n === 1 ? 34 : 26}px Montserrat`; wrap(g, String(it.l).toUpperCase(), tw - 40).slice(0, 2).forEach((l, k) => g.fillText(l, 0, tw / 2 - 70 + k * 32));
        g.restore();
      });
    } else if (b.kind === 'compare') {
      const items = b.a.split(';').map(s => s.trim()).filter(Boolean).slice(0, 3).map(s => { const m = s.match(/^([\d.,]+)\s*(.*)$/); return m ? { v: parseFloat(m[1].replace(/,/g, '')), raw: m[1], l: m[2] } : null; }).filter(Boolean);
      if (items.length) {
        const mx = Math.max(...items.map(i => i.v)), n = items.length, bw = 260, gap = 70, x0 = (W - (n * bw + (n - 1) * gap)) / 2, base = cy + 230;
        items.forEach((it, i) => {
          const gr = calm((since - i * 0.3) / 1.0), h = Math.max(30, 460 * it.v / mx) * gr, x = x0 + i * (bw + gap);
          g.fillStyle = i === n - 1 ? acc : (dark ? 'rgba(255,255,255,.3)' : M.dark[1] + '66'); rr(g, x, base - h, bw, h, 12); g.fill();
          g.fillStyle = ink; g.textAlign = 'center'; g.font = '900 52px Montserrat'; g.fillText(it.raw, x + bw / 2, base - h - 24);
          g.font = `700 24px ${MONO}`; g.fillText(it.l.toUpperCase(), x + bw / 2, base + 44);
        });
        if (b.b) { g.save(); g.translate(W / 2, base + 120); const a = calm((since - 0.8) / 0.6); if (a > 0) { g.globalAlpha *= a; g.font = '900 40px Montserrat'; const w = g.measureText(b.b.toUpperCase()).width + 52; pill(g, -w / 2, 0, b.b.toUpperCase(), acc, acc === '#ffffff' || acc === '#ffe08a' ? '#141414' : '#ffffff', 40); } g.restore(); }
      }
    }
    g.restore();
  }
  // staircase wipe in the accent colour between scenes
  function wipe(g, colour, p, under) {
    if (p <= 0 || p >= 1) return;
    const io = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const band = (c, d) => { const q = clamp((p - d) / 0.85, 0, 1), top = H * (1 - io(clamp(q * 2, 0, 1))), bot = H * (1 - io(clamp(q * 2 - 1, 0, 1))); if (bot > top) { g.fillStyle = c; g.fillRect(0, top, W, bot - top); } };
    band(colour, 0); if (under) band(under, 0.12);
  }
  function wipeOld(g, colour, p) {
    if (p <= 0 || p >= 1) return; const n = 9, sw = W / n; g.fillStyle = colour;
    for (let i = 0; i < n; i++) {
      const k = clamp(p * 2.2 - (n - 1 - i) * 0.12, 0, 2.2);
      if (k <= 1) { const h = H * ease(k); g.fillRect(i * sw, H - h, sw + 1, h); }
      else { const h = H * ease(k - 1.2); if (k < 1.2) g.fillRect(i * sw, 0, sw + 1, H); else g.fillRect(i * sw, 0, sw + 1, H - h); }
    }
  }
  function photoCard(g, ph, cx, cy, w, h, t, ring) {
    shadowed(g, () => { g.fillStyle = ring; rr(g, cx - w / 2 + 18, cy - h / 2 + 18, w, h, 40); g.fill(); });
    g.save(); rr(g, cx - w / 2, cy - h / 2, w, h, 40); g.clip(); g.fillStyle = ring; g.fillRect(cx - w / 2, cy - h / 2, w, h);
    if (ph) { const s = Math.max(w / ph.width, h / ph.height); g.drawImage(ph, cx - ph.width * s / 2, cy - h / 2, ph.width * s, ph.height * s); }
    g.restore();
  }
  const INTRO = 2.6;
  function motionFrame(g, st, t) {
    const th = st.theme, M = st.M;
    if (t >= st.dur) return motionEnd(g, st, t - st.dur);
    const bi = st.beats.reduce((k, b, i) => b.t <= t ? i : k, -1), dark = Math.floor((bi + 1) / 2) % 2 === 0;
    const inIntro = st.intro && t < INTRO;
    if (inIntro) { motionIntro(g, st, t); }
    else {
      blobBg(g, M, dark, t, bi + 1);
      const ink = dark ? '#ffffff' : M.inkL, acc = dark ? M.accD : M.accL;
      mHeader(g, st, ink, ink);
      kinetic(g, st, t, ink, acc);
      if (bi >= 0) visual(g, st, st.beats[bi], t, dark, M);
      speakerChip(g, st, t, ink, acc, dark);
      g.globalAlpha = .25; g.fillStyle = ink; g.fillRect(56, 1700, W - 112, 4); g.globalAlpha = 1; g.fillStyle = acc; g.fillRect(56, 1700, (W - 112) * clamp(t / st.dur, 0, 1), 4);
    }
    // wipes: out of the intro, and on every third scene change
    grain(g);
    const wc = M.accD === '#0e2132' ? '#0e2132' : M.accD;
    if (st.intro) wipe(g, wc, (t - (INTRO - 0.45)) / 0.9, M.dark[1]);
    st.beats.forEach((b, i) => { if (i % 2 === 1) wipe(g, wc, (t - b.t + 0.45) / 0.9, dark ? M.light : M.dark[1]); });
  }
  function speakerChip(g, st, t, ink, acc, dark) {
    if (!st.people || st.people.length < 2 || !st.showPeople) return;
    let cur = st.spkTl[0]; for (const k of st.spkTl) if (k.t <= t) cur = k; const p = st.people[cur.p] || st.people[0], a = calm((t - cur.t) / 0.6);
    g.save(); g.globalAlpha = a; g.translate(60, 1480);
    g.fillStyle = acc; g.beginPath(); g.arc(50, 0, 54, 0, 7); g.fill();
    if (p.photo) { g.save(); g.beginPath(); g.arc(50, 0, 48, 0, 7); g.clip(); g.drawImage(p.photo, 2, -48, 96, 96); g.restore(); }
    pill(g, 118, 0, (p.name || 'Speaker').toUpperCase(), dark ? '#ffffff' : '#121212', dark ? '#121212' : '#ffffff', 30);
    g.restore();
  }
  function motionIntro(g, st, t) {
    const M = st.M, th = st.theme; blobBg(g, M, false, t, 0); mHeader(g, st, M.inkL, M.inkL);
    const a = ease(t / 0.5);
    g.save(); g.globalAlpha = a; pill(g, 60, 250, th.group === 'academy' ? 'BIBLE COURSE' : 'PODCAST', M.accL, '#ffffff', 26); g.restore();
    const f = fitFont(g, st.hook || '', 'Montserrat', 900, W - 120, 3, 112, 60); g.textAlign = 'left';
    f.lines.forEach((l, i) => { const k = calm((t - 0.1 - i * 0.12) / 0.7); g.save(); g.globalAlpha = k; g.translate(0, (1 - k) * 20); g.fillStyle = i === f.lines.length - 1 ? M.accL : M.inkL; g.font = `900 ${f.size}px Montserrat`; g.fillText(l, 60, 300 + f.size * 0.85 + i * f.size * 1.02); g.restore(); });
    const host = st.people && st.people[0], ph = host && host.photo, k = 0.94 + 0.06 * calm((t - 0.2) / 0.9), y0 = 300 + f.lines.length * f.size * 1.02 + 60;
    const h = Math.min(640, 1460 - y0), w = h * 0.8;
    if (ph || true) { g.save(); g.translate(W / 2, y0 + h / 2); g.globalAlpha = calm((t - 0.2) / 0.6); g.scale(k, k); photoCard(g, ph, 0, 0, w, h, t, M.dark[1]); if (!ph) { const I = iconImg(th.group === 'academy' ? 'graduation-cap' : 'mic', '#ffffff'); if (I) g.drawImage(I, -110, -110, 220, 220); } g.restore(); }
    g.save(); g.globalAlpha = ease((t - 0.6) / 0.4); g.fillStyle = M.inkL; g.textAlign = 'left'; g.font = `400 22px ${MONO}`; g.fillText(st.people && st.people.length > 1 ? 'WITH THE HOST AND GUEST' : 'WITH THE HOST', 60, 1560);
    g.font = '900 60px Montserrat'; g.fillText(st.people && st.people.length > 1 ? st.people.map(p => p.name).filter(Boolean).join(' & ') : (host && host.name) || 'Victor Ojo', 60, 1630);
    g.globalAlpha *= .3; g.fillRect(60, 1665, W - 120, 3); g.restore();
  }
  function motionEnd(g, st, t) {
    const M = st.M, th = st.theme, cta = CTA[th.group], a = ease(t / 0.4);
    blobBg(g, M, true, t, 9); mHeader(g, st, '#ffffff', '#ffffff');
    const acad = th.group === 'academy';
    g.save(); g.globalAlpha = a; g.textAlign = 'left';
    const lines = acad ? ['Take the', 'full course.'] : ['Listen to the', 'full episode.'];
    lines.forEach((l, i) => { const k = calm((t - i * 0.15) / 0.7); g.save(); g.globalAlpha = k; g.translate(0, (1 - k) * 24); g.fillStyle = i ? M.accD : '#ffffff'; g.font = '900 128px Montserrat'; g.fillText(l, 60, 420 + i * 140); g.restore(); });
    // the series or course title, big at last
    const title = (st.series || (acad ? 'Charis Folks Academy' : 'The Charis Folks Podcast')).toUpperCase(), k2 = calm((t - 0.35) / 0.7);
    g.save(); g.globalAlpha *= k2; g.translate(60, 720 + (1 - k2) * 20); const f = fitFont(g, title, 'Montserrat', 900, W - 120, 2, 96, 54); g.fillStyle = '#ffffff'; g.font = `900 ${f.size}px Montserrat`; f.lines.forEach((l, i) => g.fillText(l, 0, f.size * 0.9 + i * f.size * 1.05)); g.restore();
    if (st.series) { g.globalAlpha = a * .8; g.font = `700 26px ${MONO}`; g.fillStyle = '#ffffff'; g.fillText(cta.label, 60, 720 + 2 * 100 + 60); g.globalAlpha = a; }
    // address bar that types the website
    const url = cta.url, n = Math.floor(clamp((t - 0.8) / 1.2, 0, 1) * url.length), by = 1120;
    shadowed(g, () => { g.fillStyle = '#ffffff'; rr(g, 60, by, W - 120, 130, 65); g.fill(); });
    const I = iconImg('globe', '#141414'); if (I) g.drawImage(I, 110, by + 37, 56, 56);
    g.fillStyle = '#141414'; g.font = '800 58px Montserrat'; g.fillText(url.slice(0, n), 190, by + 86);
    if (Math.floor(t * 2) % 2 === 0 || n < url.length) { const cw = g.measureText(url.slice(0, n)).width; g.fillRect(196 + cw, by + 34, 5, 64); }
    if (cta.spotify) { const k3 = calm((t - 1.6) / 0.7); if (k3 > 0) { g.save(); g.globalAlpha *= k3; g.translate(W / 2, 1400 + (1 - k3) * 20); spotify(g, -235, -60, 120); g.restore(); } }
    const L = img(th.logo === 'pod' ? 'podLogo' : 'acadBadge'); if (L) { const k4 = ease((t - 1.9) / 0.5); g.globalAlpha = a * k4; const w = 230; g.drawImage(L, W / 2 - w / 2, cta.spotify ? 1560 : 1340, w, w * L.height / L.width); }
    g.restore(); grain(g);
  }
  // phrases for the upper-left kinetic text
  function phrases(words, beats) {
    const out = []; let cur = [];
    const cuts = new Set(beats.map(b => b.t.toFixed(2)));
    words.forEach((w, i) => { const prev = words[i - 1]; const beatCut = beats.some(b => prev && prev.s < b.t && w.s >= b.t - 0.05); if (cur.length && (cur.length >= 11 || (prev && w.s - prev.e > 0.6 && cur.length >= 5) || beatCut)) { out.push(cur); cur = []; } cur.push(w); });
    if (cur.length) out.push(cur);
    return out.map((ws, i) => ({ words: ws, s: ws[0].s, until: out[i + 1] ? out[i + 1][0].s : ws[ws.length - 1].e + 0.8 }));
  }

  function frame(g, st, t) {
    if (st.style === 'motion') return motionFrame(g, st, t);
    const th = st.theme, cta = CTA[th.group];
    if (t < st.dur) {
      background(g, th, t, st.art);
      header(g, th, cta, th.group, st.people && st.people.map(p => p.name).filter(Boolean));
      hookTitle(g, th, st.hook, t);
      if (st.showPeople) speaker(g, th, st, t); else illustration(g, th, st.iconTl, t, st.art);
      captions(g, th, st.chunks, t);
      bars(g, th, st.env, t, st.dur);
    } else endCard(g, th, cta, th.group, t - st.dur, st.art);
  }

  /* ---------------- clip state, preview and recording ---------------- */
  const END = 4.5;
  function build(opts) {
    // opts: {x, sr, start, end, words, iconTl, hook, themeKey, art, artPalette}
    const a = Math.floor(opts.start * opts.sr), b = Math.floor(opts.end * opts.sr), clip = opts.x.slice(a, b);
    const fade = Math.floor(0.12 * opts.sr); for (let i = 0; i < fade && i < clip.length; i++) { clip[i] *= i / fade; clip[clip.length - 1 - i] *= i / fade; }
    const hop = Math.floor(opts.sr / 50), env = new Float32Array(Math.ceil(clip.length / hop)); let mx = 1e-6;
    for (let k = 0; k < env.length; k++) { let s = 0; for (let i = k * hop; i < Math.min(clip.length, (k + 1) * hop); i++) s += clip[i] * clip[i]; env[k] = Math.sqrt(s / hop); mx = Math.max(mx, env[k]); }
    const raw = Float32Array.from(env);
    for (let k = 0; k < env.length; k++) env[k] = Math.pow(env[k] / mx, 0.7);
    const words = opts.words.filter(w => w.s >= opts.start - 0.05 && w.s < opts.end && !FILLER.has(w.w)).map(w => ({ ...w, s: w.s - opts.start, e: Math.min(w.e, opts.end) - opts.start }));
    let theme = { ...THEMES[opts.themeKey] };
    if (opts.matchArt && opts.art) { const p = opts.artPalette; theme = { ...theme, art: true, ink: '#ffffff', cap: '#ffffff', disc: p.accent, accent: p.accent, hiBg: p.accent, hi: '#ffffff', bar: p.accent, icon: '#ffffff' }; }
    const people = opts.people || [], showPeople = opts.showPeople !== false && (people.some(p => p.photo) || people.length > 1);
    const audio = opts.music && opts.music.x ? mixMusic(clip, opts.sr, raw, opts.music.x, opts.music.level || 'medium') : clip;
    let motion = {};
    if (opts.style === 'motion') {
      const plan = opts.plan || { beats: [], big: [] }, beats = [];
      for (const b of plan.beats) { const bt = Math.max(INTRO, b.t); if (bt < clip.length / opts.sr - 1.5 && (!beats.length || bt - beats[beats.length - 1].t >= 3)) beats.push({ ...b, t: bt }); }
      const bigSet = new Set();
      for (const k of plan.big) { let best = null, bd = 0.8; for (const w of words) { const d = Math.abs(w.s - k.t) - (W_(w.w) === W_(k.w) ? 0.5 : 0); if (d < bd) { bd = d; best = w; } } if (best) bigSet.add(best.s.toFixed(2)); }
      motion = { style: 'motion', M: MOTION[opts.themeKey], beats, bigSet, phrases: phrases(words, beats), intro: true, series: (opts.series || '').trim() };
    }
    return { ...motion, clip, audio, sr: opts.sr, dur: clip.length / opts.sr, env, chunks: chunks(words), iconTl: opts.iconTl.map(k => ({ t: Math.max(0, k.t - opts.start), icon: k.icon })), hook: opts.hook, theme, art: opts.art,
      people, showPeople, spkTl: (opts.spkTl && opts.spkTl.length ? opts.spkTl : [{ t: opts.start, p: 0 }]).map(k => ({ t: Math.max(0, k.t - opts.start), p: k.p })) };
  }
  // One shared AudioContext, unlocked on the first tap. iPhone and iPad keep a context created
  // after an await "suspended", which froze previews and recordings; the shared one avoids that.
  let sharedAc = null;
  function audioCtx() {
    if (!sharedAc || sharedAc.state === 'closed') { sharedAc = new (window.AudioContext || window.webkitAudioContext)(); }
    if (sharedAc.state !== 'running') sharedAc.resume().catch(() => {});
    return sharedAc;
  }
  function unlockAudio() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}   // play even with the iPhone silent switch on
    try { const ac = audioCtx(), b = ac.createBuffer(1, 1, 22050), s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); s.start(0); } catch (e) {}
  }
  ['pointerdown', 'touchend', 'keydown'].forEach(t => addEventListener(t, unlockAudio, { capture: true, passive: true }));
  async function runningCtx() {
    const ac = audioCtx(); if (ac.state !== 'running') { try { await ac.resume(); } catch (e) {} }
    if (ac.state !== 'running') throw new Error('Sound is blocked on this device. Tap the button again.');
    return ac;
  }
  // Preview player with pause, resume and seek. onTick(t, total, playing) drives the on-video controls.
  async function play(st, canvas, onEnd, onTick) {
    const g = canvas.getContext('2d'), ac = await runningCtx(), buf = ac.createBuffer(1, st.audio.length, st.sr), total = st.dur + END;
    buf.copyToChannel(st.audio, 0);
    let src = null, t0 = 0, pos = 0, playing = false, dead = false, raf = 0;
    const halt = () => { if (src) { try { src.stop(); } catch (e) {} src.disconnect(); src = null; } };
    const now = () => playing ? Math.max(0, ac.currentTime - t0) : pos;
    const draw = t => { frame(g, st, Math.min(t, total)); onTick && onTick(Math.min(t, total), total, playing); };
    const loop = () => {
      raf = 0; if (dead || !playing) return; const t = now();
      if (t >= total) { halt(); playing = false; pos = 0; draw(total); onEnd && onEnd(); return; }
      draw(t); raf = requestAnimationFrame(loop);
    };
    const c = {
      get playing() { return playing; }, get t() { return now(); }, total,
      async resume() {
        if (dead || playing) return; if (pos >= total - 0.05) pos = 0;
        if (ac.state !== 'running') await ac.resume().catch(() => {});
        src = ac.createBufferSource(); src.buffer = buf; src.connect(ac.destination);
        const at = ac.currentTime + 0.04; if (pos < buf.duration) src.start(at, pos); t0 = at - pos; playing = true;
        if (!raf) raf = requestAnimationFrame(loop);
      },
      pause() { if (!playing) return; pos = now(); playing = false; halt(); draw(pos); },
      toggle() { return playing ? c.pause() : c.resume(); },
      seek(t) { const was = playing; if (was) { playing = false; halt(); } pos = Math.max(0, Math.min(total, t)); draw(pos); if (was) c.resume(); },
      stop() { dead = true; playing = false; halt(); if (raf) cancelAnimationFrame(raf); raf = 0; }
    };
    await c.resume(); return c;
  }
  function pickMime() {
    const c = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return c.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }
  async function record(st, canvas, progress) {
    const mime = pickMime(); if (!mime) throw new Error('This browser cannot record video. Update the browser (Safari 15+, Chrome 126+) or use a computer.');
    if (!canvas.captureStream) throw new Error('This browser cannot record video from the preview. Update the browser or use a computer.');
    const g = canvas.getContext('2d'), ac = await runningCtx();
    let hidden = false; const onVis = () => { if (document.hidden) hidden = true; }; document.addEventListener('visibilitychange', onVis);
    const buf = ac.createBuffer(1, st.audio.length, st.sr); buf.copyToChannel(st.audio, 0);
    const src = ac.createBufferSource(); src.buffer = buf; const dest = ac.createMediaStreamDestination(); src.connect(dest);
    frame(g, st, 0);
    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 160_000 }), parts = [];
    rec.ondataavailable = e => e.data.size && parts.push(e.data);
    const done = new Promise(r => rec.onstop = r);
    rec.start(500); const t0 = ac.currentTime + 0.1; src.start(t0);
    await new Promise(res => {
      const loop = () => { const t = Math.max(0, ac.currentTime - t0); frame(g, st, t); progress(t / (st.dur + END)); if (t < st.dur + END) requestAnimationFrame(loop); else res(); };
      requestAnimationFrame(loop);
    });
    rec.stop(); await done; src.disconnect(); stream.getTracks().forEach(t => t.stop()); document.removeEventListener('visibilitychange', onVis);
    if (hidden) throw new Error('The app went into the background while recording, so the video would have gaps. Keep the screen on and the app open, then tap Create video again.');
    return { blob: new Blob(parts, { type: mime.split(';')[0] }), ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm', h264: mime.includes('avc1') };
  }

  function fromSegs(segs) { return toWords(segs); }
  // SRT / VTT captions (for example from YouTube Studio): spread each cue's words over its time
  function fromSubtitles(text) {
    const segs = [], re = /(\d+:)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+:)?(\d{1,2}):(\d{2})[,.](\d{1,3})[^\n]*\n([\s\S]*?)(?=\n\s*\n|$)/g;
    const sec = (h, m, s, ms) => (h ? parseInt(h) : 0) * 3600 + parseInt(m) * 60 + parseInt(s) + parseInt(ms.padEnd(3, '0')) / 1000;
    let m; const t = text.replace(/\r/g, '');
    while ((m = re.exec(t))) {
      const a = sec(m[1], m[2], m[3], m[4]), b = sec(m[5], m[6], m[7], m[8]);
      const words = m[9].replace(/<[^>]+>/g, '').replace(/\n/g, ' ').trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      const chars = words.reduce((x, w) => x + w.length + 1, 0); let acc = 0;
      segs.push({ start: a, end: b, text: words.join(' '), tokens: words.map(w => ' ' + w), ts: words.map(w => { const v = acc / chars * (b - a); acc += w.length + 1; return v; }) });
    }
    return toWords(segs);
  }
  // drawing and wording helpers shared with the full-length lesson video (video.js)
  const kit = { matchPics, SC, MOTION, WORD2ICON, WORD2SCENE, STOP, FILLER, PROPER, SERIF, MONO, clamp, calm, col, glow, rr, wrap, fitFont, img, iconImg, visual, spotify, shadowed, titleFor, bare: W_ };
  return { kit, transcriptLines, claudePunctuate, captionCues, transcriptText, toSRT, toVTT, STARTER_IDEAS, SCENES, addSceneWords, buildIdeas, ideasText, ideasWords, plainTranscript, audioCtx, runningCtx, parseGlossary, applyGlossary, claudeSpell, parseTimes, autoBeats, beatsToText, textToBeats, hostPhoto, voices, voiceAt, BEDS, makeBed, decodeTrack, cropPhoto, lenRange, fromSegs, fromSubtitles, transcribe, heuristicHighlights, claudeHighlights, applyFixes, retime, iconsFor, THEMES, CTA, ICONS, ready, palette, build, frame, play, record, fmt, END, W, H };
})();
