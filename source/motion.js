  /* ================= MOTION style: kinetic text, info cards, tags, tiles, wipes ================= */
  const MOTION = {
    'pod-cream': { dark: ['#ef4138', '#7a1020'], light: '#fdeee9', accD: '#ffe08a', accL: '#ef4138', inkL: '#1a0d0b', blob: '#ffb199' },
    'pod-sunset': { dark: ['#f25c05', '#8f1239'], light: '#fff3e6', accD: '#ffe08a', accL: '#e8420c', inkL: '#2a0a10', blob: '#faaa13' },
    'pod-night': { dark: ['#1b3d5e', '#0b1a28'], light: '#eef1f5', accD: '#f06023', accL: '#f06023', inkL: '#0e2132', blob: '#f06023' },
    'acad-orange': { dark: ['#f47a3c', '#c0410c'], light: '#fff3ec', accD: '#0e2132', accL: '#f06023', inkL: '#0e2132', blob: '#ffc29e' },
    'acad-navy': { dark: ['#1d4266', '#0e2132'], light: '#eef1f5', accD: '#f06023', accL: '#f06023', inkL: '#0e2132', blob: '#f06023' },
    'acad-paper': { dark: ['#13304a', '#08141f'], light: '#ffffff', accD: '#f06023', accL: '#f06023', inkL: '#0e2132', blob: '#f9b48f' }
  };
  const MONO = '"Space Mono", ui-monospace, monospace';
  const BOOKS = 'GENESIS EXODUS LEVITICUS NUMBERS DEUTERONOMY JOSHUA JUDGES RUTH SAMUEL KINGS CHRONICLES EZRA NEHEMIAH ESTHER JOB PSALM PSALMS PROVERBS ECCLESIASTES ISAIAH JEREMIAH LAMENTATIONS EZEKIEL DANIEL HOSEA JOEL AMOS OBADIAH JONAH MICAH NAHUM HABAKKUK ZEPHANIAH HAGGAI ZECHARIAH MALACHI MATTHEW MARK LUKE JOHN ACTS ROMANS CORINTHIANS GALATIANS EPHESIANS PHILIPPIANS COLOSSIANS THESSALONIANS TIMOTHY TITUS PHILEMON HEBREWS JAMES PETER JUDE REVELATION'.split(' ');
  const NUMW = { ZERO: 0, ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10, ELEVEN: 11, TWELVE: 12, THIRTEEN: 13, FOURTEEN: 14, FIFTEEN: 15, SIXTEEN: 16, SEVENTEEN: 17, EIGHTEEN: 18, NINETEEN: 19, TWENTY: 20, THIRTY: 30, FORTY: 40, FIFTY: 50, SIXTY: 60, SEVENTY: 70, EIGHTY: 80, NINETY: 90 };
  const ORD = { FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4, FIFTH: 5, SIXTH: 6, SEVENTH: 7, EIGHTH: 8, NINTH: 9, TENTH: 10 };
  const STOP = new Set('THE A AN AND OR BUT SO TO OF IN ON AT FOR WITH IS ARE WAS WERE BE BEEN IT THIS THAT THESE THOSE I YOU WE HE SHE THEY ME US HIM HER THEM MY YOUR OUR HIS THEIR ITS AM DO DOES DID HAVE HAS HAD NOT NO YES IF THEN THAN AS BY FROM UP OUT ABOUT INTO OVER JUST VERY REALLY CAN WILL WOULD SHOULD COULD GOING GONNA WANT KNOW LIKE GET GOT WHAT WHICH WHO WHEN WHERE HOW ALL SOME ANY THERE HERE ONE ALSO BECAUSE LET LETS THING THINGS WAY OKAY YEAH RIGHT WELL SAY SAID TELL MEAN SEE YOU\'RE IT\'S I\'M THAT\'S DON\'T WE\'RE THERE\'S'.split(' '));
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
        if (o && g[i + 1]) { const lab = g.slice(i + 1).find(x => !STOP.has(W_(x.w))); b = { t: g[i].s, kind: 'number', a: '#' + o, b: lab ? W_(lab.w) : 'POINT' }; big.push({ t: g[i].s, w: g[i].w }); }
        else if (r && (r.v >= 2 || r.n > 1) && W_(g[i].w) !== 'ONE') { const lab = g.slice(i + r.n).find(x => !STOP.has(W_(x.w))); b = { t: g[i].s, kind: 'number', a: fmtN(r.v), b: lab ? W_(lab.w) : '' }; big.push({ t: g[i + r.n - 1].s, w: g[i + r.n - 1].w }); }
      }
      if (!b) {
        const keys = g.filter(x => WORD2ICON[W_(x.w)]);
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
      else if (['card', 'tags', 'number', 'tiles', 'compare', 'verse', 'quote'].includes(kind)) beats.push({ t, kind, a: p[2] || '', b: p.slice(3).join(' | ') });
    }
    return { beats: beats.sort((a, b) => a.t - b.t), big };
  }

  function blobBg(g, M, dark, t, seed) {
    if (dark) { const gr = g.createLinearGradient(0, 0, W * 0.3, H); gr.addColorStop(0, M.dark[0]); gr.addColorStop(1, M.dark[1]); g.fillStyle = gr; }
    else g.fillStyle = M.light;
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 3; i++) {
      const x = W * (0.2 + 0.6 * ((Math.sin(seed * 3.1 + i * 2.3) + 1) / 2)) + Math.sin(t * 0.4 + i) * 60, y = H * (0.2 + 0.25 * i) + Math.cos(t * 0.3 + i * 1.7) * 80, r = 520;
      const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, (dark ? 'rgba(255,255,255,' : hexA(M.blob, '')) + (dark ? '0.10)' : '')); rg.addColorStop(1, dark ? 'rgba(255,255,255,0)' : M.blob + '00');
      if (!dark) { rg.addColorStop(0, M.blob + '40'); }
      g.fillStyle = rg; g.fillRect(0, 0, W, H);
    }
  }
  function hexA(h) { return h; }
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
    const x0 = 60, maxW = W - 120; let x = x0, y = 270; const size = 50, lh = 60;
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    for (const w of ph.words) {
      if (t < w.s - 0.02) break;
      const a = ease((t - w.s) / 0.18), isBig = st.bigSet.has(w.s.toFixed(2));
      if (isBig) {
        const bs = fitFont(g, w.w, 'Montserrat', 900, maxW, 1, 170, 70).size; g.font = `900 ${bs}px Montserrat`;
        if (x > x0) { x = x0; y += lh; } y += bs * 0.82;
        g.save(); g.globalAlpha = a; g.fillStyle = acc; g.translate(0, (1 - a) * 30); g.fillText(w.w, x0, y); g.restore();
        y += 26; x = x0; continue;
      }
      g.font = `900 ${size}px Montserrat`; const ww = g.measureText(w.w).width;
      if (x + ww > x0 + maxW) { x = x0; y += lh; }
      g.save(); g.globalAlpha = a; g.fillStyle = ink; g.translate(0, (1 - a) * 18); g.fillText(w.w, x, y); g.restore();
      x += ww + 16;
      if (y > 760) break;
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
  function shadowed(g, fn) { g.save(); g.shadowColor = 'rgba(0,0,0,.28)'; g.shadowBlur = 40; g.shadowOffsetY = 18; fn(); g.restore(); }
  function pill(g, x, y, text, bg, fg, size = 34) {
    g.font = `900 ${size}px Montserrat`; const w = g.measureText(text).width + size * 1.3, h = size * 1.75;
    shadowed(g, () => { g.fillStyle = bg; rr(g, x, y - h / 2, w, h, h / 2); g.fill(); });
    g.fillStyle = fg; g.textAlign = 'left'; g.fillText(text, x + size * 0.65, y + size * 0.36); return w;
  }
  // the info graphic for the current beat
  function visual(g, st, b, t, dark, M) {
    const since = t - b.t, inA = back(since / 0.5), ink = dark ? '#ffffff' : M.inkL, acc = dark ? M.accD : M.accL;
    const cardBg = dark ? 'rgba(255,255,255,.14)' : M.dark[1], cardInk = dark ? M.accD : M.accD === M.dark[1] ? '#ffffff' : M.accD;
    const cy = 1080;
    g.save(); g.translate(0, (1 - inA) * 120); g.globalAlpha = clamp(since / 0.25, 0, 1);
    if (b.kind === 'card' || b.kind === 'quote') {
      const tilt = (1 - ease(since / 0.6)) * -0.06; g.translate(W / 2, cy); g.rotate(tilt);
      g.font = `900 72px Montserrat`; const lines = wrap(g, b.b.toUpperCase(), W - 220).slice(0, 3), h = 120 + lines.length * 80;
      shadowed(g, () => { g.fillStyle = cardBg; rr(g, -W / 2 + 60, -h / 2, W - 120, h, 34); g.fill(); });
      g.fillStyle = cardInk; g.globalAlpha *= 0.8; g.font = `700 24px ${MONO}`; g.textAlign = 'left'; g.fillText(b.a.toUpperCase(), -W / 2 + 110, -h / 2 + 64); g.globalAlpha = clamp(since / 0.25, 0, 1);
      g.font = `900 72px Montserrat`; lines.forEach((l, i) => g.fillText(l, -W / 2 + 110, -h / 2 + 150 + i * 80));
    } else if (b.kind === 'verse') {
      g.translate(W / 2, cy); g.font = '600 50px Montserrat'; const lines = wrap(g, '“' + b.b.toLowerCase() + '”', W - 260).slice(0, 4), h = 230 + lines.length * 64;
      shadowed(g, () => { g.fillStyle = cardBg; rr(g, -W / 2 + 60, -h / 2, W - 120, h, 34); g.fill(); });
      const I = iconImg('book-open', '#ffffff'); g.fillStyle = acc; rr(g, -W / 2 + 100, -h / 2 + 40, 96, 96, 24); g.fill(); if (I) g.drawImage(I, -W / 2 + 116, -h / 2 + 56, 64, 64);
      g.fillStyle = cardInk; g.font = '900 64px Montserrat'; g.textAlign = 'left'; g.fillText(b.a.toUpperCase(), -W / 2 + 224, -h / 2 + 112);
      g.fillStyle = dark ? '#ffffff' : '#ffffff'; g.font = '600 50px Montserrat'; lines.forEach((l, i) => g.fillText(l, -W / 2 + 110, -h / 2 + 220 + i * 64));
    } else if (b.kind === 'tags') {
      const items = b.b.split(',').map(s => s.trim().toUpperCase()).filter(Boolean).slice(0, 3), icon = ICONS[b.a] ? b.a : 'sparkles';
      const x0 = 120, y0 = cy - 40 - (items.length - 1) * 55; const ip = back(since / 0.4);
      g.save(); g.translate(x0 + 70, y0); g.scale(ip, ip); shadowed(g, () => { g.fillStyle = acc; rr(g, -70, -70, 140, 140, 34); g.fill(); });
      const I = iconImg(icon, dark && acc === M.accD && M.accD !== '#0e2132' ? M.dark[1] : '#ffffff'); if (I) g.drawImage(I, -48, -48, 96, 96); g.restore();
      items.forEach((s, i) => { const a = back((since - 0.25 - i * 0.35) / 0.35); if (a <= 0) return; g.save(); g.translate(x0 + 180, y0 + i * 110); g.rotate((i % 2 ? 1 : -1) * 0.025); g.scale(a, a); pill(g, 0, 0, s, i === 1 ? '#e5322d' : '#121212', '#ffffff', 40); g.restore(); });
    } else if (b.kind === 'number' || b.kind === 'tiles') {
      const items = b.kind === 'number' ? [{ v: b.a, l: b.b }] : b.a.split(';').map(s => s.trim()).filter(Boolean).slice(0, 3).map(s => { const m = s.match(/^(\S+)\s*(.*)$/); return { v: m[1], l: m[2] }; });
      const n = items.length, tw = n === 1 ? 420 : 290, gap = 30, x0 = (W - (n * tw + (n - 1) * gap)) / 2;
      items.forEach((it, i) => {
        const a = back((since - i * 0.45) / 0.4); if (a <= 0) return; const x = x0 + i * (tw + gap), mid = n === 1 || i === 1;
        g.save(); g.translate(x + tw / 2, cy); g.scale(a, a);
        shadowed(g, () => { g.fillStyle = mid ? acc : '#ffffff'; rr(g, -tw / 2, -tw / 2, tw, tw, 36); g.fill(); });
        const num = parseFloat(String(it.v).replace(/[,#]/g, '')), shown = isFinite(num) && !/#/.test(it.v) ? fmtN(Math.round(num * ease((since - i * 0.45) / 0.8))) : it.v;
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
          const gr = ease((since - i * 0.3) / 0.7), h = Math.max(30, 460 * it.v / mx) * gr, x = x0 + i * (bw + gap);
          g.fillStyle = i === n - 1 ? acc : (dark ? 'rgba(255,255,255,.3)' : M.dark[1] + '66'); rr(g, x, base - h, bw, h, 12); g.fill();
          g.fillStyle = ink; g.textAlign = 'center'; g.font = '900 52px Montserrat'; g.fillText(it.raw, x + bw / 2, base - h - 24);
          g.font = `700 24px ${MONO}`; g.fillText(it.l.toUpperCase(), x + bw / 2, base + 44);
        });
        if (b.b) { g.save(); g.translate(W / 2, base + 120); g.rotate(-0.04); const a = back((since - 0.8) / 0.4); if (a > 0) { g.scale(a, a); g.font = '900 40px Montserrat'; const w = g.measureText(b.b.toUpperCase()).width + 52; pill(g, -w / 2, 0, b.b.toUpperCase(), acc, acc === '#ffffff' || acc === '#ffe08a' ? '#141414' : '#ffffff', 40); } g.restore(); }
      }
    }
    g.restore();
  }
  // staircase wipe in the accent colour between scenes
  function wipe(g, colour, p) {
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
    const bi = st.beats.reduce((k, b, i) => b.t <= t ? i : k, -1), dark = (bi + (st.intro ? 1 : 0)) % 2 === 1 || (bi < 0 && !st.intro);
    const inIntro = st.intro && t < INTRO;
    if (inIntro) { motionIntro(g, st, t); }
    else {
      blobBg(g, M, dark, t, bi + 1);
      const ink = dark ? '#ffffff' : M.inkL, acc = dark ? M.accD : M.accL;
      mHeader(g, st, ink, ink);
      kinetic(g, st, t, ink, acc);
      if (bi >= 0) visual(g, st, st.beats[bi], t, dark, M);
      speakerChip(g, st, t, ink, acc, dark);
      lowCaps(g, st, t, ink);
      g.globalAlpha = .25; g.fillStyle = ink; g.fillRect(56, 1700, W - 112, 4); g.globalAlpha = 1; g.fillStyle = acc; g.fillRect(56, 1700, (W - 112) * clamp(t / st.dur, 0, 1), 4);
    }
    // wipes: out of the intro, and on every third scene change
    const wc = M.accD === '#0e2132' ? '#0e2132' : M.accD;
    if (st.intro) wipe(g, wc, (t - (INTRO - 0.3)) / 0.7);
    st.beats.forEach((b, i) => { if (i % 3 === 2) wipe(g, wc, (t - b.t + 0.35) / 0.7); });
  }
  function speakerChip(g, st, t, ink, acc, dark) {
    if (!st.people || st.people.length < 2 || !st.showPeople) return;
    let cur = st.spkTl[0]; for (const k of st.spkTl) if (k.t <= t) cur = k; const p = st.people[cur.p] || st.people[0], a = back((t - cur.t) / 0.4);
    g.save(); g.translate(60, 1400); g.scale(a, a);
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
    f.lines.forEach((l, i) => { const k = ease((t - 0.15 - i * 0.12) / 0.45); g.save(); g.globalAlpha = k; g.translate(0, (1 - k) * 40); g.fillStyle = i === f.lines.length - 1 ? M.accL : M.inkL; g.font = `900 ${f.size}px Montserrat`; g.fillText(l, 60, 300 + f.size * 0.85 + i * f.size * 1.02); g.restore(); });
    const host = st.people && st.people[0], ph = host && host.photo, k = back((t - 0.35) / 0.6), y0 = 300 + f.lines.length * f.size * 1.02 + 60;
    const h = Math.min(640, 1460 - y0), w = h * 0.8;
    if (ph || true) { g.save(); g.translate(W / 2, y0 + h / 2); g.rotate((1 - ease((t - 0.35) / 0.8)) * 0.12 - 0.02); g.scale(k, k); photoCard(g, ph, 0, 0, w, h, t, M.dark[1]); if (!ph) { const I = iconImg(th.group === 'academy' ? 'graduation-cap' : 'mic', '#ffffff'); if (I) g.drawImage(I, -110, -110, 220, 220); } g.restore(); }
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
    lines.forEach((l, i) => { const k = ease((t - i * 0.15) / 0.5); g.save(); g.globalAlpha = k; g.translate((1 - k) * -60, 0); g.fillStyle = i ? M.accD : '#ffffff'; g.font = '900 128px Montserrat'; g.fillText(l, 60, 420 + i * 140); g.restore(); });
    // the series or course title, big at last
    const title = (st.series || (acad ? 'Charis Folks Academy' : 'The Charis Folks Podcast')).toUpperCase(), k2 = back((t - 0.35) / 0.5);
    g.save(); g.translate(60, 720); g.scale(1, k2); const f = fitFont(g, title, 'Montserrat', 900, W - 120, 2, 96, 54); g.fillStyle = '#ffffff'; g.font = `900 ${f.size}px Montserrat`; f.lines.forEach((l, i) => g.fillText(l, 0, f.size * 0.9 + i * f.size * 1.05)); g.restore();
    if (st.series) { g.globalAlpha = a * .8; g.font = `700 26px ${MONO}`; g.fillStyle = '#ffffff'; g.fillText(cta.label, 60, 720 + 2 * 100 + 60); g.globalAlpha = a; }
    // address bar that types the website
    const url = cta.url, n = Math.floor(clamp((t - 0.8) / 1.2, 0, 1) * url.length), by = 1120;
    shadowed(g, () => { g.fillStyle = '#ffffff'; rr(g, 60, by, W - 120, 130, 65); g.fill(); });
    const I = iconImg('globe', '#141414'); if (I) g.drawImage(I, 110, by + 37, 56, 56);
    g.fillStyle = '#141414'; g.font = '800 58px Montserrat'; g.fillText(url.slice(0, n), 190, by + 86);
    if (Math.floor(t * 2) % 2 === 0 || n < url.length) { const cw = g.measureText(url.slice(0, n)).width; g.fillRect(196 + cw, by + 34, 5, 64); }
    if (cta.spotify) { const k3 = back((t - 1.6) / 0.5); if (k3 > 0) { g.save(); g.translate(W / 2, 1400); g.scale(k3, k3); spotify(g, -235, -60, 120); g.restore(); } }
    const L = img(th.logo === 'pod' ? 'podLogo' : 'acadBadge'); if (L) { const k4 = ease((t - 1.9) / 0.5); g.globalAlpha = a * k4; const w = 230; g.drawImage(L, W / 2 - w / 2, 1560, w, w * L.height / L.width); }
    g.restore();
  }
  // phrases for the upper-left kinetic text
  function phrases(words, beats) {
    const out = []; let cur = [];
    const cuts = new Set(beats.map(b => b.t.toFixed(2)));
    words.forEach((w, i) => { const prev = words[i - 1]; const beatCut = beats.some(b => prev && prev.s < b.t && w.s >= b.t - 0.05); if (cur.length && (cur.length >= 14 || (prev && w.s - prev.e > 0.6 && cur.length >= 5) || beatCut)) { out.push(cur); cur = []; } cur.push(w); });
    if (cur.length) out.push(cur);
    return out.map((ws, i) => ({ words: ws, s: ws[0].s, until: out[i + 1] ? out[i + 1][0].s : ws[ws.length - 1].e + 0.8 }));
  }
