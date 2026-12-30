/* CharisFolks Podcast Polish - full-length illustrated lesson video: pictures and key points for the whole talk, captions,
   and the Bible passage on screen, word by word, whenever one is named, read or quoted. Uses Reel.kit (drawings) and Bible (passages). */
const Lesson = (() => {
  const K = Reel.kit, { clamp, calm, col, rr, wrap } = K, SANS = 'Montserrat', TEXT = 600;   // one family on every screen, as on the CharisFolks brand sheet
  const SIZES = { wide: [1920, 1080], tall: [1080, 1920] }, TITLE = 5, END = 6;
  const BK = new Map(Bible.BOOKS.flatMap(b => b.split(' ')).filter(w => /[a-z]{3}/.test(w) && !/^(Song|Acts|Numbers|Judges|Kings|Mark|Job)$/.test(w)).map(w => [w.toUpperCase(), w]));
  const PROPER = new Map(K.PROPER.filter(p => p !== 'Mark').map(p => [p.toUpperCase(), p]));
  // the speech model writes capitals only: turn that into a normal sentence, leave anything a person or Claude typed alone
  function sentence(s) {
    s = String(s || '').trim(); if (!s || s !== s.toUpperCase()) return s;
    return s.split(/\s+/).map((w, i) => { const b = w.replace(/[^A-Z0-9']/g, ''), p = PROPER.get(b) || BK.get(b); if (p) return w.replace(b, p); if (/^I('|$)/.test(b)) return 'I' + w.slice(1).toLowerCase(); const l = w.toLowerCase(); return i ? l : l.charAt(0).toUpperCase() + l.slice(1); }).join(' ').replace(/\bcharis folks\b/gi, 'Charis Folks');
  }
  const clock = s => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = Math.floor(s % 60); return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const secs = t => { const p = String(t).trim().split(':').map(Number); return p.length && p.every(isFinite) ? p.reduce((a, b) => a * 60 + b, 0) : NaN; };
  const inPassage = (ps, t) => ps.some(p => p.on !== false && t >= (p.named !== undefined && p.t - p.named < 25 ? p.named : p.t) - 0.5 && t < p.end + 0.5);

  /* ---- planning on the device: a picture every 8 to 14 seconds, chosen from everything said in that stretch, with his own words beside it.
     A picture is not used again until the others that suit the moment have had a turn ---- */
  const bareW = w => K.bare(String(w).toUpperCase());
  const counts = T => { const df = {}; for (const w of T.words) { const b = bareW(w.w); df[b] = (df[b] || 0) + 1; } return df; };
  const ends = w => /[.?!]["”']?$/.test(w.d || ''), WEAK = new Set('THE A AN AND OR BUT SO OF TO IN ON FOR WITH AT BY FROM IS ARE WAS WERE BE THAT WHICH BECAUSE AS IF THEN YOUR MY OUR HIS THEIR HER ITS UM UH VERY JUST ALSO THIS THESE THOSE I YOU WE HE SHE THEY WHO WHAT WHEN WHERE CAN WILL WOULD NOT HAVE HAS HAD DO DOES'.split(' '));
  // his own words around word i, 3 to 8 of them, from the sentence they sit in
  function phrase(ws, i, L = 1) {
    if (!ws[i]) return ''; if (!ws[i].d) return sentence(ws[i].w.toUpperCase());
    let a = i, b = i; while (a > 0 && !ends(ws[a - 1]) && ws[a].s - ws[a - 1].e < 1.2 && i - a < 14) a--; while (b + 1 < ws.length && !ends(ws[b]) && ws[b + 1].s - ws[b].e < 1.2 && b - i < 14) b++;
    const S = ws.slice(a, b + 1), k = i - a; let best = null;
    for (let x = Math.max(0, k - 7); x <= k; x++) for (let y = Math.max(k, x + 1); y < Math.min(S.length, x + 8); y++) {
      const n = y - x + 1, f = bareW(S[x].w), l = bareW(S[y].w), brk = q => /[,;:.?!]["”']?$/.test(q.d || ''); let v = -Math.abs(n - 5) * 0.4;
      v += x === 0 || brk(S[x - 1]) ? 2.6 : WEAK.has(bareW(S[x - 1].w)) ? 0.6 : 0; v += y === S.length - 1 || brk(S[y]) ? 2.6 : WEAK.has(bareW(S[y + 1].w)) ? 0.8 : 0;
      if (/^(AND|OR|BUT|SO|THAT|WHICH|BECAUSE|OF|UM|AS|IS|ARE|WAS|THEN|TO|KIND|LIKE)$/.test(f)) v -= 2.4; if (WEAK.has(l)) v -= 4; for (let q = x; q < y; q++) { if (brk(S[q])) v -= 1.6; const m = bareW(S[q].w); if (q > x) v -= /^(SO|BUT|BECAUSE|UM|LIKE)$/.test(m) ? 3 : /^(AND|OR|THAT|WHICH|HOW)$/.test(m) ? 0.9 : 0; }
      const seen = S.slice(x, y + 1).map(w => bareW(w.w)).filter(w => !WEAK.has(w)); if (new Set(seen).size < seen.length) v -= 3; v += Math.min(seen.length, 4) * 0.5;
      if (S[x].s - (x ? S[x - 1].e : S[x].s) > 0.35) v += 0.8; if (y + 1 < S.length && S[y + 1].s - S[y].e > 0.35) v += 0.8;
      if (!best || v > best.v) best = { v, x, y };
    }
    if (!best || best.v < 2.2) return sentence(ws.slice(Math.max(0, i - L + 1), i + 1).map(w => bareW(w.w)).join(' ')); const t = S.slice(best.x, best.y + 1).map(w => w.d).join(' ').replace(/[,;:.]+$/, ''); return t.charAt(0).toUpperCase() + t.slice(1);
  }
  // hands out pictures: the best fit that has not been on screen lately
  function picker(T) {
    const df = counts(T), used = new Map(), n = k => (used.get(k) || []).length;
    const near = (k, t) => Math.min(...(used.get(k) || [-1e9]).map(x => Math.abs(x - t)));
    return { used, note: (k, t) => { if (k) (used.get(k) || used.set(k, []).get(k)).push(t); }, near, n, df,
      best(ws, t, min = 1.6, not = '') { let b = null; for (const m of K.matchPics(ws, df)) { if (m.n === not || near(m.n, t) < 300) continue; const sc = m.sc - n(m.n) * 1.6; if (sc >= min && (!b || sc > b.v)) b = { ...m, v: sc }; } return b; } };
  }
  function autoPlan(T, passages, from = 0, to = 1e9, P = picker(T)) {
    const ws = T.words.filter(w => w.s >= from && w.s < to && !K.FILLER.has(bareW(w.w)) && !inPassage(passages, w.s)), groups = []; let G = null;
    for (const w of ws) { const l = G && G[G.length - 1]; if (G && (w.s - G[0].s > 14 || (w.s - G[0].s > 7.5 && (ends(l) || (!l.d && w.s - l.e > 0.3))) || w.s - l.e > 4)) { groups.push(G); G = null; } (G ||= []).push(w); } if (G) groups.push(G);
    const beats = []; let lastQuote = -99;
    for (const g of groups) {
      const t = g[0].s; if (g.length < 4) continue;
      const bw = g.map(w => bareW(w.w)), m = P.best(bw, t);
      if (m) { P.note(m.n, t); beats.push({ t: Math.max(t, Math.min(g[m.i].s - 2.5, t + 5)), kind: 'scene', a: m.n, b: phrase(g, m.i, m.L) }); continue; }
      // nothing left that fits: show a whole short sentence of his instead of a picture that doesn't
      if (t - lastQuote > 20 && g[0].d) { let a = 0; const S = []; g.forEach((w, i) => { if (ends(w)) { S.push(g.slice(a, i + 1)); a = i + 1; } }); const q = S.filter(x => x.length >= 5 && x.length <= 16 && !/^(OKAY|ALRIGHT|ALL|SO|YOU KNOW)$/.test(bareW(x[0].w))).sort((x, y) => y.filter(w => !K.STOP.has(bareW(w.w))).length - x.filter(w => !K.STOP.has(bareW(w.w))).length)[0]; if (q) { lastQuote = t; beats.push({ t: q[0].s, kind: 'quote', a: '', b: q.map(w => w.d).join(' ') }); } }
    }
    return beats.sort((a, b) => a.t - b.t);
  }
  // gives every point its own picture and swaps the ones that come round again too soon
  function vary(beats, T, P = picker(T)) {
    const words = (a, z) => T.words.filter(w => w.s >= a && w.s < z).map(w => bareW(w.w));
    return beats.map((b, i) => {
      if (!['scene', 'card', 'tags'].includes(b.kind)) return b; const own = b.kind === 'scene' ? b.a : b.pic || '', t = b.t, z = Math.min(beats[i + 1] ? beats[i + 1].t : t + 12, t + 14);
      if (own && K.SC[own] && P.near(own, t) >= 300 && P.n(own) < 3) { P.note(own, t); return b; }
      const said = String(b.kind === 'tags' ? b.b : b.a + ' ' + b.b).toUpperCase().split(/\s+/).map(bareW).filter(Boolean), m = P.best(b.kind === 'scene' ? String(b.b).toUpperCase().split(/\s+/).map(bareW).filter(Boolean) : said, t, 1.6, own) || P.best(words(t - 1, z), t, 1.6, own);
      if (m) { P.note(m.n, t); return b.kind === 'scene' ? { ...b, a: m.n } : { ...b, pic: m.n }; }
      return b.kind === 'scene' ? { ...b, kind: 'quote', a: '' } : { ...b, pic: '' };   // no other picture fits: the words fill the screen
    });
  }
  // pictures that suit a moment, for the picker in the editor
  const suggest = (T, t, z, text) => { const df = counts(T), o = []; for (const m of [...K.matchPics(String(text || '').toUpperCase().split(/\s+/).map(bareW).filter(Boolean), df), ...K.matchPics(T.words.filter(w => w.s >= t - 1 && w.s < z).map(w => bareW(w.w)), df)]) if (!o.includes(m.n)) o.push(m.n); return o.slice(0, 12); };

  /* ---- planning with Claude, about six minutes of the talk at a time ---- */
  const KINDS = ['scene', 'card', 'tags', 'number', 'tiles', 'compare', 'quote'];
  async function claudePlan(sample, T, passages, o = {}) {
    const P0 = picker(T);
    const segs = T.segs.filter(s => s.text), parts = []; let cur = [];
    for (const s of segs) { if (cur.length && s.end - cur[0].start > 360) { parts.push(cur); cur = []; } cur.push(s); } if (cur.length) parts.push(cur);
    const out = { beats: [], sections: [], refs: [], fixes: [], by: 0, of: parts.length }; let sofar = '';
    for (let i = 0; i < parts.length; i++) {
      o.onProgress && o.onProgress(i, parts.length); const P = parts[i], a = P[0].start, z = P[P.length - 1].end, here = passages.filter(p => p.t < z && p.end > a);
      const prompt = `You are planning the pictures for a full-length teaching video by CharisFolks, a Christian ministry. The speaker is ${o.host || 'Victor Ojo'}. This is part ${i + 1} of ${parts.length} of ${o.kind === 'academy' ? 'a Bible course lesson' : 'a podcast episode'}${o.title ? ` called "${o.title}"` : ''}. The viewer hears the whole talk; you choose what is on screen while he speaks.
Below is an automatic transcript with start and end times in seconds. Some words are misheard.${o.glossary && o.glossary.length ? ' Always spell these exactly like this: ' + o.glossary.join(', ') + '.' : ''}

Answer with JSON only:
{"sections":[{"t":0,"title":"chapter title, 2 to 6 words"}],
 "beats":[{"t":0,"kind":"scene","a":"","b":""}],
 "refs":[{"t":0,"ref":"John 15:5"}],
 "fixes":[{"wrong":"EXACT MISHEARD WORDS","right":"Corrected Words"}]}
"sections": 0 to 3 places where he moves to a new main point.${sofar ? ` Chapters so far: ${sofar}. Do not repeat them.` : ' Start with one at the first line.'}
"beats": one every 8 to 15 seconds, timed to the moment the idea is said, in sentence case, using his own words and ideas only. Kinds:
  scene: an illustrated picture. a = one of: ${Reel.SCENES.join(', ')}; b = the point in 3 to 8 words. Use a scene for most beats. Pick the one that shows exactly what he is talking about at that moment (his example, object, action or Bible picture), not a general Christian symbol. Do not use a picture twice in one part.${P0.used.size ? ' Already used, so avoid them: ' + [...P0.used.keys()].join(', ') + '.' : ''}
  card: a = label of 1 to 3 words, b = the key point in 3 to 9 words, pic = the picture from the list above that suits it
  quote: a = "", b = a memorable line he says, at most 14 words, in his words
  tags: a = "", b = 2 or 3 short points, comma separated, pic = a picture from the list
  number: a = a number he says, b = what it counts
  tiles: a = 2 or 3 items "value label; value label"
  compare: a = 2 or 3 items "number label; number label", b = a short verdict
"refs": Bible passages he names, reads, quotes or clearly alludes to that are missing from the list below, with the time he does. Only ones you are sure of. The app shows the verse text itself, so never write out verse text.
"fixes": every place where the transcript is clearly misheard: names, Bible words, ministry terms and ordinary words. The captions are corrected from this list. "wrong" copies the misheard words exactly as they are written below, 2 to 7 words in a row, enough to be found only there. "right" is what he must have said. Never improve his grammar or rephrase him, and leave out anything you are not sure of.
Passages the app already shows (plan no beats inside these times): ${here.length ? here.map(p => `${Bible.refName(p)} at ${p.t.toFixed(0)}-${p.end.toFixed(0)}`).join('; ') : 'none'}.
${o.ideas ? `\nHis recurring themes and the pictures that suit them. Prefer these when they fit:\n${o.ideas}\n` : ''}
Transcript:
${P.map(s => `[${s.start.toFixed(1)}-${s.end.toFixed(1)}] ${s.say || s.text}`).join('\n')}`;
      let ok = false;
      for (let k = 0; k < 2 && !ok; k++) {
        try {
          const r = await sample.json(prompt, { modelTier: 'default' }), inside = x => x && isFinite(x.t) && x.t >= a - 2 && x.t <= z + 1;
          const beats = (r.beats || []).filter(b => inside(b) && KINDS.includes(b.kind) && (b.kind !== 'scene' || K.SC[b.a])).map(b => ({ t: +b.t, kind: b.kind, a: String(b.a ?? '').slice(0, 90), b: String(b.b ?? '').slice(0, 120), ...(K.SC[b.pic] ? { pic: b.pic } : {}) }));
          if (!beats.length) throw new Error('no beats');
          out.beats.push(...vary(beats, T, P0)); const S = (r.sections || []).filter(s => inside(s) && s.title).map(s => ({ t: +s.t, title: String(s.title).slice(0, 60) })); out.sections.push(...S); sofar += (sofar && S.length ? '; ' : '') + S.map(s => s.title).join('; ');
          for (const x of r.refs || []) { const g = inside(x) && Bible.parseRef(x.ref); if (g && g.v1) out.refs.push({ ...g, t: +x.t }); }
          out.fixes.push(...(r.fixes || []).filter(f => f && f.wrong && f.right)); out.by++; ok = true;
        } catch (e) {
          if (e && (e.code === 'not_granted' || e.code === 'declined')) throw e;
          if (k === 0) await new Promise(r => setTimeout(r, e && e.code === 'rate_limited' ? 8000 : 1200));
        }
      }
      if (!ok) out.beats.push(...autoPlan(T, passages, a, z + 0.1, P0));   // this part is planned on the device instead
    }
    out.beats.sort((x, y) => x.t - y.t); out.sections.sort((x, y) => x.t - y.t); return out;
  }

  /* ---- the plan as text a person can edit ---- */
  const planText = p => [...p.sections.map(s => ({ t: s.t, l: `chapter | ${s.title}` })), ...p.beats.map(b => ({ t: b.t, l: `${b.kind} | ${b.kind === 'card' && b.icon && !b.a ? 'icon ' + b.icon : b.a} | ${b.b}${b.pic ? ' | #' + b.pic : ''}` }))].sort((a, b) => a.t - b.t).map(x => `${clock(x.t)} | ${x.l}`).join('\n');
  function textPlan(text) {
    const beats = [], sections = [];
    for (const line of String(text).split('\n')) {
      const p = line.split('|').map(s => s.trim()), t = secs(p[0]); if (p.length < 3 || !isFinite(t)) continue; const k = p[1].toLowerCase();
      if (k === 'chapter' || k === 'section') sections.push({ t, title: p[2] });
      else if (KINDS.includes(k)) { const m = /^icon (\S+)$/.exec(p[2] || ''), l = p[p.length - 1], pic = p.length > 4 && l[0] === '#' && K.SC[l.slice(1)] ? l.slice(1) : ''; beats.push({ t, kind: k, a: m ? '' : p[2] || '', b: p.slice(3, pic ? -1 : undefined).join(' | '), ...(m ? { icon: m[1] } : {}), ...(pic ? { pic } : {}) }); }
    }
    return { beats: beats.sort((a, b) => a.t - b.t), sections: sections.sort((a, b) => a.t - b.t) };
  }

  /* ---- layout ---- */
  const LAY = {
    wide: { pad: 96, head: 62, pic: [880, 168, 944, 640], txt: [96, 168, 720, 640], big: 84, cap: [960, 930, 1500, 46], page: [150, 150, 1620, 760], verse: [80, 46], bar: 1040 },
    tall: { pad: 60, head: 96, pic: [60, 250, 960, 640], txt: [60, 950, 960, 420], big: 88, cap: [540, 1560, 940, 54], page: [60, 250, 960, 1380], verse: [74, 48], bar: 1800 }
  };
  let ruler = null; const measure = () => ruler ||= document.createElement('canvas').getContext('2d');
  // set a passage in lines and pages; every word keeps the moment it is said
  function setPassage(p, L, v) {
    const g = measure(), vs = Bible.timed(p, v, p.own), items = []; if (!vs.length) return null;
    vs.forEach(x => { x.words.forEach((w, i) => items.push({ ...w, n: i === 0 && !p.own && (vs.length > 1 || p.v2 > p.v1) ? x.n : 0 })); });
    const [, , w, h] = L.page, top = L === LAY.wide ? 150 : 210; let lines, size, lh;
    for (size = L.verse[0]; ; size -= 4) {
      g.font = `${TEXT} ${size}px ${SANS}`; lh = size * 1.36; const sp = g.measureText(' ').width; lines = []; let cur = [], x = 0;
      for (const it of items) { const ww = g.measureText(it.w).width, nw = it.n ? size * 0.36 * String(it.n).length + size * 0.18 : 0; if (cur.length && x + ww + nw > w) { lines.push(cur); cur = []; x = 0; } cur.push({ ...it, x: x + nw, nx: x, ww }); x += ww + nw + sp; }
      if (cur.length) lines.push(cur); if (lines.length * lh <= h - top || size <= L.verse[1]) break;
    }
    const per = Math.max(2, Math.floor((h - top) / lh)), pages = []; for (let i = 0; i < lines.length; i += per) pages.push(lines.slice(i, i + per));
    const read = items.some(i => i.t != null), t0 = Math.min(p.named ?? p.t, p.t), a0 = (p.named !== undefined && p.t - p.named > 25 ? p.t : t0) - 0.3; let a1 = read ? p.end + 1.4 : p.t + clamp(items.length * 0.32, 6, 13);
    // each page opens with its first spoken word; pages with no timing share the time that is left
    const pt = pages.map(pg => { const f = pg.flat().find(i => i.t != null); return f ? f.t - 0.4 : null; }); pt[0] = a0;
    const lastT = Math.max(...items.map(i => i.t ?? 0)); for (let i = 1; i < pt.length; i++) if (pt[i] == null) { const from = Math.max(pt[i - 1], read ? lastT : a0), n = pt.length - i; pt[i] = from + (a1 - from) / (n + 1); }
    let n = pages.length; if (!read) n = Math.max(1, Math.min(n, 2)); else { while (n > 1 && pt[n - 1] > a1 - 1.5) n--; }
    return { ref: Bible.refName(p), v, tag: p.own ? '' : Bible.VERS[v].short, a0, a1, read, size, lh, top, pages: pages.slice(0, n), pt: pt.slice(0, n) };
  }
  // words of an edited line: the ones that were not changed keep the moment they are said, new ones share the time between
  function align(old, text, s, e) {
    const tk = String(text).split(/\s+/).filter(Boolean), A = old.map(w => bareW(w.w)), B = tk.map(bareW), n = A.length, m = B.length, D = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) D[i][j] = A[i] === B[j] ? D[i + 1][j + 1] + 1 : Math.max(D[i + 1][j], D[i][j + 1]);
    const t = Array(m).fill(null); for (let i = 0, j = 0; i < n && j < m;) { if (A[i] === B[j]) t[j++] = old[i++].s; else if (n === m && D[i + 1][j + 1] === D[i][j]) t[j++] = old[i++].s; else if (D[i + 1][j] >= D[i][j + 1]) i++; else j++; }
    for (let j = 0; j < m; j++) if (t[j] == null) { let k = j; while (k < m && t[k] == null) k++; const a = j ? t[j - 1] : s, z = k < m ? t[k] : Math.max(e - 0.2, a), c = k - j + (j ? 1 : 0); for (let q = j; q < k; q++) t[q] = a + (z - a) * (q - j + (j ? 1 : 0)) / Math.max(1, c + (k < m ? 0 : 1)); j = k; }
    return tk.map((w, j) => ({ w: w.toUpperCase(), d: w, s: t[j], e: j + 1 < m ? t[j + 1] : e }));
  }
  function captions(lines, max) {
    const out = []; for (const L of lines) {
      const tk = L.text.split(' ').filter(Boolean), same = L.words && tk.length === L.words.length;
      const w = tk.map((x, i) => ({ w: x, t: same ? L.words[i].s : L.s + (L.e - L.s) * i / tk.length })).filter(x => !K.FILLER.has(bareW(x.w))); let cur = [];
      if (w[0] && /^[A-Z]/.test(tk[0])) w[0].w = w[0].w.charAt(0).toUpperCase() + w[0].w.slice(1);
      w.forEach((x, i) => { const len = cur.reduce((a, y) => a + y.w.length + 1, 0), gap = i && w[i].t - w[i - 1].t; if (cur.length && (len + x.w.length > max || gap > 1.6 || (len > max * 0.55 && /[.?!;:,]$/.test(w[i - 1].w)))) { out.push(cur); cur = []; } cur.push(x); }); if (cur.length) out.push(cur);
    }
    return out.map((c, i) => { const nx = out[i + 1] ? out[i + 1][0].t : 1e9, last = c[c.length - 1].t; return { words: c, a: c[0].t - 0.05, z: Math.min(nx - 0.05, last + 1.4) }; });
  }
  /* o: { shape, themeKey, title, series, host, photo, dur, off, tail, beats, sections, passages, version, lines, caps } */
  function build(o) {
    const L = LAY[o.shape], M = Reel.kit.MOTION[o.themeKey], th = Reel.THEMES[o.themeKey], best = {};
    for (const p of o.passages) if (p.best) best[p.best] = (best[p.best] || 0) + 1; const common = Object.entries(best).sort((a, b) => b[1] - a[1])[0];
    const steady = common && common[1] >= 3 && common[1] >= 0.7 * Object.values(best).reduce((a, b) => a + b, 0) ? common[0] : '';   // he clearly follows one version: do not switch for a loose quote
    let ps = o.passages.filter(p => p.on !== false).map(p => setPassage(p, L, o.version && o.version !== 'auto' ? o.version : steady || p.best || (common ? common[0] : 'bsb'))).filter(Boolean).sort((a, b) => a.a0 - b.a0);
    ps.forEach((p, i) => { const n = ps[i + 1]; if (n && p.a1 > n.a0) { if (n.read || !p.read) p.a1 = n.a0; else n.a0 = Math.min(p.a1, n.a1 - 4); } }); ps = ps.filter(p => p.a1 - p.a0 > 1.5);
    const beats = []; const first = o.off >= 3 ? 0 : TITLE;
    for (const b of [...o.sections.map(s => ({ t: s.t, kind: 'chapter', a: '', b: s.title })), ...o.beats].sort((a, b) => a.t - b.t || (a.kind === 'chapter' ? -1 : 1))) {
      const pv = beats[beats.length - 1], t = Math.max(first, b.t); if (pv && t - pv.t < (pv.kind === 'chapter' ? 3.5 : 3)) { if (b.kind === 'chapter') { b.t = pv.t; beats[beats.length - 1] = { ...b, t: pv.t }; } else if (pv.kind === 'chapter' && !pv.sc) pv.sc = b.kind === 'scene' ? b.a : ''; continue; }
      if (t < o.dur) beats.push({ ...b, t });
    }
    beats.forEach((b, i) => { if (b.kind === 'chapter') { b.no = beats.slice(0, i + 1).filter(x => x.kind === 'chapter').length; if (!b.sc) { const n = beats.slice(i + 1, i + 5).find(x => x.kind === 'scene'); b.sc = n ? n.a : ''; } } });
    return { ...o, L, M, th, ps, beats, W: SIZES[o.shape][0], H: SIZES[o.shape][1], caps: o.caps === false ? [] : captions(o.lines, o.shape === 'wide' ? 74 : 46), total: o.dur + (o.closing && !(o.tail > 2) ? Math.max(0.8, o.tail || 0) : Math.max(END, o.tail || 0)), hold: o.closing && !(o.tail > 2) };
  }

  /* ---- drawing ---- */
  const at = (list, t, key) => { let a = 0, b = list.length; while (a < b) { const m = (a + b) >> 1; if (list[m][key] <= t) a = m + 1; else b = m; } return a - 1; };
  const bgCache = new WeakMap();
  function ground(g, st) {   // the still background is drawn once and reused, which makes long videos much faster to create
    let c = bgCache.get(st); if (!c) {
      c = document.createElement('canvas'); c.width = st.W; c.height = st.H; const x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, st.W * 0.4, st.H); gr.addColorStop(0, st.M.dark[0]); gr.addColorStop(1, st.M.dark[1]); x.fillStyle = gr; x.fillRect(0, 0, st.W, st.H);
      const rg = x.createRadialGradient(st.W * 0.8, st.H * 0.15, 0, st.W * 0.8, st.H * 0.15, st.W * 0.6); rg.addColorStop(0, 'rgba(255,255,255,.09)'); rg.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = rg; x.fillRect(0, 0, st.W, st.H); bgCache.set(st, c);
    }
    g.drawImage(c, 0, 0, st.W, st.H);
  }
  function header(g, st, ink, right) {
    const { L, W, th } = st, im = K.img(th.logo === 'pod' ? 'podLogo' : 'acadBadge'), y = L.head, h = st.shape === 'wide' ? 64 : 84; let x = L.pad;
    if (im) { const w = h * im.width / im.height; g.drawImage(im, x, y - h / 2, w, h); x += w + 22; }
    g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = ink; g.font = `800 ${h * 0.4}px ${SANS}`; const name = fit(g, st.series || (th.group === 'academy' ? 'Charis Folks Academy' : 'The Charis Folks Podcast'), W * 0.42); g.fillText(name, x, y);
    if (right) { g.textAlign = 'right'; g.globalAlpha *= 0.72; g.font = `600 ${h * 0.36}px ${SANS}`; g.fillText(fit(g, right, st.shape === 'wide' ? W * 0.36 : W - x - g.measureText(name).width - 100), W - L.pad, y); g.globalAlpha /= 0.72; }
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  }
  function fit(g, s, w) { if (g.measureText(s).width <= w) return s; while (s.length > 3 && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s.trim() + '…'; }
  const colours = (M) => { const C = { ink: '#ffffff', acc: M.accD, light: '#ffffff', soft: M.light }; if (C.acc === '#0e2132') C.acc = M.light; return C; };
  const plain = b => b.kind === 'quote' || (b.kind === 'card' && !b.pic && !b.icon) || (b.kind === 'scene' && !K.SC[b.a]) || (b.kind === 'chapter' && !b.sc);   // words only, across the whole screen
  function picture(g, st, b, since) {
    const [x, y, w, h] = st.L.pic, C = colours(st.M), p = calm(since / 1.1); let name = b.kind === 'scene' ? b.a : b.kind === 'chapter' ? b.sc : b.pic || '';
    if (plain(b)) return;
    g.save(); rr(g, x, y, w, h, 36); g.fillStyle = 'rgba(255,255,255,.09)'; g.fill(); g.clip(); g.translate(x + w / 2, y + h / 2);
    if (name && K.SC[name]) { const s = Math.min(w / 944, h / 640); g.scale(s, s); g.lineCap = g.lineJoin = 'round'; try { K.SC[name](g, w / s, h / s, p, since, C); } catch (e) {} }
    else if (b.kind === 'tiles' || b.kind === 'compare') { const s = w / 1080; g.scale(s, s); g.translate(-540, -1080 + (b.kind === 'compare' ? -30 : 0)); K.visual(g, st, { ...b, b: b.kind === 'compare' ? '' : b.b, t: 0 }, since, true, st.M); }
    else if (b.kind === 'number') { K.glow(g, 0, 0, 380, C.acc, 0.35 * p); const num = parseFloat(String(b.a).replace(/,/g, '')), shown = isFinite(num) && /^[\d,.]+$/.test(b.a) && num === Math.round(num) ? Math.round(num * calm(since / 1.2)).toLocaleString('en-US') : b.a; g.textAlign = 'center'; g.fillStyle = C.acc; const s = K.fitFont(g, String(shown), SANS, 900, w - 120, 1, 330, 80).size; g.font = `900 ${s}px ${SANS}`; g.fillText(shown, 0, s * 0.36); }
    else { const n = b.kind === 'tags' ? b.a : b.icon, ic = Reel.ICONS[n] ? n : b.kind === 'quote' ? 'message-circle' : 'book-open', r = 170; K.glow(g, 0, 0, 420, C.acc, 0.3 * p); for (let i = 0; i < 3; i++) { g.globalAlpha = 0.16 * p; g.strokeStyle = C.acc; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, r + 46 + i * 46 + Math.sin(since * 0.8 + i) * 7, 0, 7); g.stroke(); } g.globalAlpha = p; g.fillStyle = st.M.accD === '#0e2132' ? '#0e2132' : C.acc; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); const I = K.iconImg(ic, st.M.accD === '#ffe08a' ? '#141414' : '#ffffff'); if (I) g.drawImage(I, -95, -95, 190, 190); }
    g.restore();
  }
  function thumb(c, name, themeKey) { const g = c.getContext('2d'), M = K.MOTION[themeKey], s = c.width / 944, C = colours(M); g.fillStyle = M.dark[0]; g.fillRect(0, 0, c.width, c.height); g.save(); g.translate(c.width / 2, c.height / 2); g.scale(s, s); g.lineCap = g.lineJoin = 'round'; try { K.SC[name](g, 944, 630, 1, 6, C); } catch (e) {} g.restore(); }
  const search = q => { const ws = q.toUpperCase().split(/\s+/).map(bareW).filter(Boolean), l = q.toLowerCase(), o = K.matchPics(ws, {}).map(m => m.n); for (const n of Reel.SCENES) if (n.replace(/-/g, ' ').includes(l) && !o.includes(n)) o.push(n); return o; };
  function words(g, st, b, since) {
    const full = plain(b), [x, y, w, h] = full ? (st.shape === 'wide' ? [150, 168, 1620, 640] : [60, 420, 960, 900]) : st.L.txt, C = colours(st.M), wide = st.shape === 'wide', a = calm(since / 0.8); g.save(); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    let label = b.kind === 'chapter' ? 'Part ' + b.no : b.kind === 'card' ? sentence(b.a) : '', text = sentence(b.b), list = null;
    if (b.kind === 'tags') { list = b.b.split(',').map(s => sentence(s.trim())).filter(Boolean).slice(0, 3); text = ''; }
    if (b.kind === 'tiles') text = b.b ? sentence(b.b) : '';
    if (b.kind === 'quote') text = '“' + text.replace(/[“”"]/g, '') + '”';
    const serif = b.kind === 'quote' || b.kind === 'chapter', fam = SANS, wt = serif ? '700' : '900', f = text ? K.fitFont(g, text, fam, wt, w, wide ? 5 : full ? 8 : 4, full ? st.L.big * 1.12 : st.L.big, 44) : { size: 60, lines: [] }, lh = f.size * 1.1;
    const LH = label ? 62 : 0, tot = LH + (list ? list.length * 104 : f.lines.length * lh); let yy = wide ? y + (h - tot) / 2 : y + Math.max(0, (h - tot) / 2);
    if (full) { g.globalAlpha = a; g.fillStyle = C.acc; rr(g, x, yy - 54, 150 * a, 12, 6); g.fill(); }
    if (label) { g.globalAlpha = a; g.fillStyle = C.acc; g.font = `800 34px ${SANS}`; g.fillText(label, x, yy + 34); yy += LH; }
    if (list) list.forEach((s, i) => { const k = calm((since - 0.3 - i * 0.6) / 0.7); if (k <= 0) return; g.globalAlpha = k; g.fillStyle = C.acc; g.beginPath(); g.arc(x + 12 + (1 - k) * 20, yy + 48 + i * 104, 12, 0, 7); g.fill(); g.fillStyle = '#ffffff'; g.font = `800 ${K.fitFont(g, s, SANS, 800, w - 60, 1, 56, 34).size}px ${SANS}`; g.fillText(s, x + 48 + (1 - k) * 20, yy + 66 + i * 104); });
    else f.lines.forEach((l, i) => { const k = calm((since - 0.12 - i * 0.12) / 0.8); g.globalAlpha = k; g.fillStyle = '#ffffff'; g.font = `${wt} ${f.size}px ${fam}`; g.fillText(l, x, yy + f.size * 0.82 + i * lh + (1 - k) * 22); });
    g.restore();
  }
  function caption(g, st, t) {
    const i = at(st.caps, t, 'a'); if (i < 0) return; const c = st.caps[i]; if (t > c.z) return; const [cx, y, w, size] = st.L.cap;
    g.save(); g.font = `700 ${size}px ${SANS}`; g.textAlign = 'left'; const sp = g.measureText(' ').width, L = [[]]; let x = 0;
    for (const k of c.words) { const ww = g.measureText(k.w).width; if (x + ww > w && L[L.length - 1].length) { L.push([]); x = 0; } L[L.length - 1].push({ ...k, ww }); x += ww + sp; }
    const cur = at(c.words, t, 't'); let n = 0;
    L.slice(0, 3).forEach((ln, li) => { const tw = ln.reduce((a, k) => a + k.ww, 0) + sp * (ln.length - 1); let xx = cx - tw / 2; const yy = y + (li - (L.length - 1) / 2) * size * 1.3; for (const k of ln) { const on = n === cur; g.fillStyle = on ? colours(st.M).acc : '#ffffff'; g.globalAlpha = n <= cur ? 1 : 0.62; g.fillText(k.w, xx, yy + size * 0.35); xx += k.ww + sp; n++; } });
    g.restore();
  }
  function progress(g, st, t, ink) {
    const { L, W } = st, x = L.pad, w = W - 2 * L.pad, y = L.bar; g.save(); g.fillStyle = ink; g.globalAlpha *= 0.22; g.fillRect(x, y, w, 4); g.globalAlpha /= 0.22; g.fillStyle = colours(st.M).acc === st.M.light && ink !== '#ffffff' ? st.M.accL : colours(st.M).acc; g.fillRect(x, y, w * clamp(t / st.dur, 0, 1), 4);
    g.fillStyle = ink; for (const b of st.beats) if (b.kind === 'chapter' && b.t > 8) { g.globalAlpha = 0.5; g.fillRect(x + w * b.t / st.dur - 1.5, y - 5, 3, 14); } g.restore();
  }
  function passage(g, st, p, t) {   // the open Bible: a paper page that slides up over the picture
    const k = Math.min(calm((t - p.a0) / 0.9), calm((p.a1 - t) / 0.5)), { L, W, H, M } = st, ink = M.inkL, acc = M.accL === '#0e2132' ? '#f06023' : M.accL; if (k <= 0.001) return;
    g.save(); g.translate(0, (1 - k) * H * 1.02); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, -14, W, 14); g.fillStyle = M.light; g.fillRect(0, 0, W, H);
    header(g, st, ink, st.title); progress(g, st, t, ink);
    const [x, y, , h] = L.page, wide = st.shape === 'wide'; let pg = 0; for (let i = 1; i < p.pt.length; i++) if (p.pt[i] <= t) pg = i;
    const lines = p.pages[pg], body = lines.length * p.lh, top = y + Math.max(0, wide ? (h - p.top - body) / 2 : Math.min(160, (h - p.top - body) / 2)), pa = pg ? calm((t - p.pt[pg]) / 0.6) : 1;
    g.fillStyle = acc; rr(g, x, top, 76, 76, 20); g.fill(); const I = K.iconImg('book-open', '#ffffff'); if (I) g.drawImage(I, x + 14, top + 14, 48, 48);
    g.fillStyle = ink; g.font = `900 ${K.fitFont(g, p.ref, SANS, 900, L.page[2] - 250, 1, 58, 36).size}px ${SANS}`; g.textAlign = 'left'; g.fillText(p.ref, x + 100, top + 58); const rw = g.measureText(p.ref).width; if (p.tag) { g.globalAlpha = 0.55; g.font = `700 28px ${SANS}`; g.fillText(p.tag, x + 124 + rw, top + 56); g.globalAlpha = 1; }
    let now = null; if (p.read) for (const ln of p.pages[pg]) for (const w of ln) if (w.t != null && w.t <= t) now = w;
    g.font = `${TEXT} ${p.size}px ${SANS}`;
    lines.forEach((ln, i) => { const yy = top + p.top + i * p.lh + p.size * 0.5; for (const w of ln) {
      const lit = !p.read || (w.t != null && w.t <= t); let a = lit ? 1 : 0.34;
      if (lit && p.read) a = 0.34 + 0.66 * clamp((t - w.t) / 0.25, 0, 1);
      if (w === now && t - w.t < 1.2) { g.globalAlpha = pa * 0.9; g.fillStyle = acc; rr(g, x + w.x, yy + p.size * 0.16, w.ww, 6, 3); g.fill(); }
      if (w.n) { g.globalAlpha = pa; g.fillStyle = acc; g.font = `800 ${p.size * 0.42}px ${SANS}`; g.fillText(w.n, x + w.nx, yy - p.size * 0.3); g.font = `${TEXT} ${p.size}px ${SANS}`; }
      g.globalAlpha = pa * a; g.fillStyle = ink; g.fillText(w.w, x + w.x, yy);
    } });
    if (p.pages.length > 1) { g.globalAlpha = 0.6; g.font = `700 26px ${SANS}`; g.textAlign = 'right'; g.fillStyle = ink; g.fillText(`${pg + 1} / ${p.pages.length}`, x + L.page[2], top + 54); }
    g.restore();
  }
  function titleCard(g, st, t) {
    const { W, H, M } = st, wide = st.shape === 'wide', C = colours(M), a = calm(t / 0.9), acad = st.th.group === 'academy'; ground(g, st); header(g, st, '#ffffff', '');
    const pw = wide ? 560 : 640, ph = wide ? 700 : 760, px = wide ? W - 96 - pw : 60, py = wide ? 210 : 260;
    if (st.photo) { g.save(); g.globalAlpha = a; rr(g, px, py + (1 - a) * 30, pw, ph, 40); g.fillStyle = C.acc; g.fill(); g.clip(); const s = Math.max(pw / st.photo.width, ph / st.photo.height); g.drawImage(st.photo, px + (pw - st.photo.width * s) / 2, py + (1 - a) * 30, st.photo.width * s, st.photo.height * s); g.restore(); }
    const x = wide ? 96 : 60, w = wide ? (st.photo ? W - pw - 300 : W - 192) : W - 120, f = K.fitFont(g, st.title || st.series || 'Bible lesson', SANS, 900, w, 4, wide ? 128 : 116, 56), lh = f.size * 1.06; let y = wide ? 540 - f.lines.length * lh / 2 : 1130;
    g.save(); g.globalAlpha = a; g.fillStyle = C.acc; g.font = `700 46px ${SANS}`; g.fillText(fit(g, st.series && st.title ? st.series : acad ? 'Bible course' : 'Podcast', w), x, y - 24); g.restore();
    f.lines.forEach((l, i) => { const k = calm((t - 0.2 - i * 0.14) / 0.8); g.save(); g.globalAlpha = k; g.fillStyle = '#ffffff'; g.font = `900 ${f.size}px ${SANS}`; g.fillText(l, x, y + f.size * 0.9 + i * lh + (1 - k) * 24); g.restore(); });
    g.save(); g.globalAlpha = calm((t - 0.8) / 0.8); g.fillStyle = '#ffffff'; g.font = `700 40px ${SANS}`; g.fillText(st.host ? 'with ' + st.host : '', x, y + f.lines.length * lh + 80); g.restore();
  }
  function endCard(g, st, t) {
    const { W, H, M, th } = st, C = colours(M), acad = th.group === 'academy', cta = Reel.CTA[th.group], cx = W / 2, a = calm(t / 0.8); ground(g, st); g.save(); g.globalAlpha = a; g.textAlign = 'center';
    const im = K.img(th.logo === 'pod' ? 'podLogo' : 'acadBadge'), y = H / 2; if (im) { const h = 230; g.drawImage(im, cx - h * im.width / im.height / 2, y - 400, h * im.width / im.height, h); }
    const head = acad ? 'Keep learning with us' : 'Listen to every episode', f = K.fitFont(g, head, SANS, 900, W - 160, 2, 100, 60); g.fillStyle = '#ffffff'; g.font = `900 ${f.size}px ${SANS}`; f.lines.forEach((l, i) => g.fillText(l, cx, y - 40 + i * f.size * 1.08)); let yy = y + 20 + (f.lines.length - 1) * f.size * 1.08;
    g.font = `800 54px ${SANS}`; const uw = g.measureText(cta.url).width + 110; g.fillStyle = C.acc; rr(g, cx - uw / 2, yy, uw, 116, 58); g.fill(); g.fillStyle = C.acc === '#f06023' ? '#ffffff' : '#141414'; g.fillText(cta.url, cx, yy + 76); if (cta.spotify) K.spotify(g, cx - 235, yy + 150, 120);
    g.restore();
  }
  function frame(g, st, t) {   // t: seconds into the talk; below 0 while an intro plays
    g.save(); g.setTransform(g.canvas.width / st.W, 0, 0, g.canvas.height / st.H, 0, 0); g.globalAlpha = 1; g.textBaseline = 'alphabetic';
    if (st.hold) t = Math.min(t, st.dur - 0.05); const early = st.off < 3, pi = at(st.ps, t, 'a0'), p = pi >= 0 && t < st.ps[pi].a1 ? st.ps[pi] : null;
    if (t >= st.dur) endCard(g, st, t - st.dur);
    else if (t < 0) titleCard(g, st, t + st.off);
    else {
      const i = at(st.beats, t, 't'), b = st.beats[i], cover = p && t - p.a0 > 0.95 && p.a1 - t > 0.55;
      if (!cover) {
        if (!b) titleCard(g, st, early ? t : t + st.off);
        else {
          const nx = st.beats[i + 1], since = t - b.t, out = nx ? clamp((nx.t - t) / 0.3, 0, 1) : 1; ground(g, st); header(g, st, '#ffffff', st.title);
          g.save(); g.globalAlpha = Math.min(calm(since / 0.45), out); layer(g, st, Math.min(calm(since / 0.45), out), x => { picture(x, st, b, since); words(x, st, b, since); }); g.restore();
          caption(g, st, t); progress(g, st, t, '#ffffff');
        }
      }
      if (p) passage(g, st, p, t);
    }
    g.restore();
  }
  // draws a group at one opacity (only while it fades, so steady frames stay cheap)
  let lay = null;
  function layer(g, st, a, fn) {
    if (a >= 0.999) { g.globalAlpha = 1; fn(g); return; } if (a <= 0.001) return;
    lay ||= document.createElement('canvas'); if (lay.width !== g.canvas.width || lay.height !== g.canvas.height) { lay.width = g.canvas.width; lay.height = g.canvas.height; }
    const x = lay.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, lay.width, lay.height); x.setTransform(g.getTransform()); x.save(); fn(x); x.restore(); g.globalAlpha = a; g.drawImage(lay, 0, 0, st.W, st.H);
  }
  async function ready(themeKey) { await Reel.ready(themeKey); await Promise.all(['900 60px Montserrat', '800 60px Montserrat', '500 60px Montserrat', '700 40px Montserrat', '600 30px Montserrat'].map(f => document.fonts.load(f).catch(() => {}))); }

  /* ---- sound: music bed under the voice, in a stream so the length does not matter ---- */
  function bedMixer(bed, sr, level, voiceRms) {
    const hop = Math.round(sr / 50), base = voiceRms / 0.18 * Math.pow(10, ({ low: -27, medium: -22, high: -17 }[level] || -22) / 20); let i0 = 0, g = 0, hold = 0;
    return y => { const o = Float32Array.from(y); for (let i = 0; i < y.length; i += hop) { const e = Math.min(y.length, i + hop); let s = 0; for (let j = i; j < e; j++) s += y[j] * y[j]; if (Math.sqrt(s / (e - i)) > voiceRms * 0.25) hold = 20; else hold--; const tg = hold > 0 ? base : base * 1.7, g0 = g; g += (tg - g) * (tg < g ? 0.3 : 0.03); for (let j = i; j < e; j++, i0++) { const v = o[j] + bed[i0 % bed.length] * (g0 + (g - g0) * (j - i) / hop) * seam(i0 % bed.length, bed.length, sr); o[j] = v > 0.98 ? 0.98 : v < -0.98 ? -0.98 : v; } } return o; };
  }
  const seam = (i, n, sr) => Math.min(1, i / (sr * 1.5), (n - i) / (sr * 1.5));   // the bed breathes out and in where it repeats

  /* ---- making the file: every frame is drawn and encoded as fast as the device can, without playing the talk through ---- */
  let libs = null;
  const script = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('The video maker could not load. Check the connection and try again.')); document.head.appendChild(s); });
  const loadLibs = base => libs ||= script(base + 'video/mediabunny.min.js').catch(e => { libs = null; throw e; });
  const can = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  let mc = null; const breathe = () => new Promise(r => { mc ||= new MessageChannel(); mc.port1.onmessage = r; mc.port2.postMessage(0); });   // unlike timers, not slowed down when the tab is in the background
  /* o: { st, sr, fps, height, base, sound(sink), file: { handle } | null, onProgress, signal } -> { blob, ext } */
  async function create(o) {
    if (!can()) throw new Error('This browser cannot make long videos. Use Chrome or Edge on a computer or Android, or Safari 16.4 or newer.');
    await loadLibs(o.base); const MB = globalThis.Mediabunny, { st, fps } = o, k = o.height / Math.min(st.W, st.H), w = Math.round(st.W * k / 2) * 2, h = Math.round(st.H * k / 2) * 2, bitrate = o.small ? 320_000 : o.height >= 1080 ? 2_600_000 : 1_000_000, abit = o.small ? 64000 : 128000;
    let vc = 'avc', ac = 'aac', ext = 'mp4'; if (!await MB.canEncodeVideo('avc', { width: w, height: h, bitrate })) { vc = 'vp9'; ac = 'opus'; ext = 'webm'; if (!await MB.canEncodeVideo('vp9', { width: w, height: h, bitrate })) throw new Error('This device has no video encoder the app can use. Try a computer with Chrome or Edge.'); }
    if (ac === 'aac' && !await MB.canEncodeAudio('aac', { numberOfChannels: 1, sampleRate: o.sr, bitrate: abit })) { await script(o.base + 'video/mediabunny-aac-encoder.min.js'); globalThis.MediabunnyAacEncoder.registerAacEncoder(); }
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d', { alpha: false });
    const wr = o.file ? await o.file.createWritable() : null, target = wr ? new MB.StreamTarget(wr, { chunked: true, chunkSize: 4 << 20 }) : new MB.BufferTarget();
    const out = new MB.Output({ format: ext === 'mp4' ? new MB.Mp4OutputFormat({ fastStart: 'reserve' }) : new MB.WebMOutputFormat(), target });
    const vs = new MB.CanvasSource(cv, { codec: vc, bitrate, keyFrameInterval: 4, latencyMode: 'quality' }), as = new MB.AudioBufferSource({ codec: ac, bitrate: abit });
    const clip = o.opening || o.closing ? Float32Array.from((await Ident.sound(o.sr, 1))[0]) : null, head = o.opening ? clip.length / o.sr : 0, body = st.off + st.total, span = head + body + (o.closing ? clip.length / o.sr : 0), N = Math.ceil(span * fps);
    const show = vt => {   // the logo clip melts into the lesson, and the lesson into the closing clip
      const x = vt - head, FADE = 0.5; if (x > -FADE && x < body + FADE) frame(g, st, Math.min(x, body) - st.off < -st.off ? -st.off : Math.min(x, body) - st.off);
      const c = x < 0 ? { t: vt, a: Math.min(1, -x / FADE) } : x >= body && o.closing ? { t: x - body, a: Math.min(1, (x - body) / FADE) } : null; if (c && c.a > 0) Ident.over(g, w, h, c.t, c.a);
    };
    // room for the index is kept at the front of the file, so phones and web players can start before the whole video has arrived
    out.addVideoTrack(vs, { frameRate: fps, maximumPacketCount: N + 16 }); out.addAudioTrack(as, { maximumPacketCount: Math.ceil((span + 5) * o.sr / 960) + 64 }); await out.start();
    let vt = 0, at_ = 0, dead = false, err = null, wake = null; const stop = () => { if (o.signal && o.signal.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' }); };
    const put = async y => { for (let i = 0; i < y.length; i += o.sr) { while (at_ > vt + 2 && !dead) await new Promise(r => { wake = r; }); if (dead) throw new Error('stopped'); const c = y.subarray(i, Math.min(y.length, i + o.sr)), b = new AudioBuffer({ length: c.length, numberOfChannels: 1, sampleRate: o.sr }); b.copyToChannel(c, 0); at_ += c.length / o.sr; await as.add(b); } };
    const sound = (async () => { if (head) await put(clip); await o.sound(put); const left = Math.floor((head + body - at_) * o.sr); if (left > 0) await put(new Float32Array(left)); if (o.closing) await put(clip); as.close(); })().catch(e => { if (!dead) err = e; at_ = 1e9; });
    try {
      for (let i = 0; i < N; i++) {
        if (err) throw err; stop(); vt = i / fps; show(vt); await vs.add(vt, 1 / fps); if (wake) { const r = wake; wake = null; r(); }
        while (at_ < vt - 1 && !err) await breathe();   // sound keeps up with the picture
        if (i % 6 === 0) { o.onProgress && i % 24 === 0 && o.onProgress(vt / span); await breathe(); }
      }
      vt = 1e9; if (wake) { const r = wake; wake = null; r(); } vs.close(); await sound; if (err) throw err; await out.finalize();
    } catch (e) { dead = true; if (wake) wake(); try { await out.cancel(); } catch (_) {} throw e; }
    const type = ext === 'mp4' ? 'video/mp4' : 'video/webm'; return { ext, blob: wr ? new Blob([await o.file.getFile()], { type }) : new Blob([target.buffer], { type }), secs: span };
  }
  return { SIZES, TITLE, END, autoPlan, vary, suggest, align, thumb, search, KINDS, claudePlan, planText, textPlan, build, frame, ready, bedMixer, create, can, clock, secs, sentence, setPassage };
})();
