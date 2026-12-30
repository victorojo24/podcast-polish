/* CharisFolks Podcast Polish - Bible passages in a talk: finds the references a speaker names ("First Corinthians chapter three,
   verses one to three"), the verses read aloud and the verses quoted without a reference, and times every word of them.
   The verse text always comes from bible/kjv.json and bible/bsb.json (both public domain), never from speech recognition or Claude. */
const Bible = (() => {
  const VERS = { kjv: { short: 'KJV', name: 'King James Version' }, bsb: { short: 'BSB', name: 'Berean Standard Bible' } };
  const BOOKS = ['Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth', '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalm', 'Proverbs', 'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos', 'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi', 'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians', '2 Corinthians', 'Galatians', 'Ephesians', 'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians', '1 Timothy', '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James', '1 Peter', '2 Peter', '1 John', '2 John', '3 John', 'Jude', 'Revelation'];
  // other ways a book is said, or misheard by the speech model
  const ALIAS = { PSALMS: 18, PSAM: 18, PSALMIST: -1, PROVERB: 19, 'SONG OF SONGS': 21, 'SONGS OF SOLOMON': 21, EZEKIAL: 25, HABAKUK: 34, HABBAKUK: 34, MATHEW: 39, MATTHEWS: 39, ROMAN: 44, EPHESIAN: 48, PHILIPPIAN: 49, PHILIPIANS: 49, PHILLIPIANS: 49, PHILLIPPIANS: 49, COLOSSIAN: 50, COLLOSSIANS: 50, HEBREW: 57, REVELATIONS: 65, GALATIAN: 47, 'ACTS OF THE APOSTLES': 43 };
  const NUMBERED = { SAMUEL: [8, 9], KINGS: [10, 11], CHRONICLES: [12, 13], CORINTHIANS: [45, 46], CORINTHIAN: [45, 46], THESSALONIANS: [51, 52], THESSALONIAN: [51, 52], TIMOTHY: [53, 54], PETER: [59, 60], JOHN: [61, 62, 63] };
  const PRE = { FIRST: 1, ONE: 1, '1': 1, '1ST': 1, I: 1, SECOND: 2, TWO: 2, '2': 2, '2ND': 2, II: 2, THIRD: 3, THREE: 3, '3': 3, '3RD': 3, III: 3 };
  const RISKY = new Set([3, 6, 7, 10, 11, 17, 40, 43, 58, 59, 60]);   // also everyday words or people: need "chapter" or a verse as well
  const ONE_CH = new Set([30, 56, 62, 63, 64]);
  const UNIT = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9 }, TEEN = { TEN: 10, ELEVEN: 11, TWELVE: 12, THIRTEEN: 13, FOURTEEN: 14, FIFTEEN: 15, SIXTEEN: 16, SEVENTEEN: 17, EIGHTEEN: 18, NINETEEN: 19 }, TENS = { TWENTY: 20, THIRTY: 30, FORTY: 40, FIFTY: 50, SIXTY: 60, SEVENTY: 70, EIGHTY: 80, NINETY: 90 };
  const ORD = { FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4, FIFTH: 5, SIXTH: 6, SEVENTH: 7, EIGHTH: 8, NINTH: 9, TENTH: 10, ELEVENTH: 11, TWELFTH: 12 };
  const FILL = new Set(['UM', 'UH', 'ERM', 'HMM', 'MM', 'AH']);
  const norm = w => String(w).toUpperCase().replace(/[’‘]/g, "'").replace(/[^A-Z0-9':-]/g, '');
  const bare = w => norm(w).replace(/[^A-Z0-9]/g, '');
  const NAMES = new Map(); BOOKS.forEach((n, i) => { if (!/^\d/.test(n)) NAMES.set(n.toUpperCase(), i); }); for (const [k, v] of Object.entries(ALIAS)) NAMES.set(k, v);

  /* ---- the text ---- */
  const T = {}; let loading = null;
  function load(base) {
    return loading ||= Promise.all(Object.keys(VERS).map(async v => { const r = await fetch(base + 'bible/' + v + '.json'); if (!r.ok) throw new Error('bible ' + r.status); T[v] = await r.json(); })).then(() => { index(); }).catch(e => { loading = null; throw e; });
  }
  function use(data) { Object.assign(T, data); index(); loading = Promise.resolve(); }   // for tests
  const ready = () => !!IX.kjv;
  const nCh = b => T.kjv[b].length, nV = (b, c) => (T.kjv[b][c - 1] || []).length;
  const text = (v, b, c, n) => (T[v][b][c - 1] || [])[n - 1] || (v === 'bsb' ? '' : '');
  const refName = r => BOOKS[r.b] + ' ' + (ONE_CH.has(r.b) && r.v1 ? '' : r.c) + (r.v1 ? (ONE_CH.has(r.b) ? '' : ':') + r.v1 + (r.v2 > r.v1 ? '–' + r.v2 : '') : '');

  /* ---- spoken references ---- */
  // one number starting at word i: { v, n } or null. "THREE SIXTEEN" is two numbers, "TWENTY THREE" is one.
  function num(w, i) {
    const a = w[i]; if (a === undefined) return null;
    if (/^\d+$/.test(a)) return { v: +a, n: 1 };
    let hund = 0, n = 0;
    if ((UNIT[a] || a === 'A') && w[i + 1] === 'HUNDRED') { hund = (UNIT[a] || 1) * 100; n = 2; if (w[i + n] === 'AND' && (UNIT[w[i + n + 1]] || TEEN[w[i + n + 1]] || TENS[w[i + n + 1]])) n++; }
    const b = w[i + n];
    if (TENS[b]) { const u = UNIT[w[i + n + 1]]; return { v: hund + TENS[b] + (u || 0), n: n + (u ? 2 : 1) }; }
    if (TEEN[b] || UNIT[b]) return { v: hund + (TEEN[b] || UNIT[b]), n: n + 1 };
    return n ? { v: hund, n } : null;
  }
  function bookAt(w, i) {
    // "FIRST CORINTHIANS", "1 PETER", and "FIRST LETTER TO THE CORINTHIANS"
    if (PRE[w[i]]) {
      let j = i + 1; if (/^(BOOK|LETTER|EPISTLE)$/.test(w[j])) { j++; if (/^(OF|TO)$/.test(w[j])) j++; if (w[j] === 'THE') j++; }
      const N = NUMBERED[w[j]]; if (N && N[PRE[w[i]] - 1] !== undefined) return { b: N[PRE[w[i]] - 1], n: j - i + 1 };
    }
    for (let n = 4; n >= 1; n--) { const k = w.slice(i, i + n).join(' '); if (NAMES.has(k) && NAMES.get(k) >= 0) return { b: NAMES.get(k), n }; }
    const N = NUMBERED[w[i]]; if (N && w[i] !== 'JOHN' && w[i] !== 'PETER') return { b: N[0], n: 1, vague: true };   // "Corinthians chapter 3": the first one, unless the context says otherwise
    return null;
  }
  // verses after a chapter: "VERSE ONE THROUGH THREE", "VERSES 1 TO 3", "FROM VERSE FIVE", "SIXTEEN"
  function versesAt(w, i, b, c, direct) {
    let j = i; const lim = i + 5;
    while (j < lim && /^(AND|FROM|STARTING|READING|THE|IN|AT|LET'S|READ|BEGINNING|WITH|COLON|:)$/.test(w[j] || '')) j++;
    const said = /^VERSES?$|^VS$/.test(w[j] || ''); if (said) { j++; while (/^(NUMBER|FROM)$/.test(w[j] || '')) j++; } else { if (!direct) return null; j = w[i] === 'COLON' ? i + 1 : i; }
    const a = num(w, j); if (!a || a.v < 1 || a.v > nV(b, c)) return null;
    j += a.n; let v2 = a.v;
    let k = j; if (/^(DOWN|ALL|WAY)$/.test(w[k] || '')) k++;
    if (/^(TO|THROUGH|THRU|TILL|UNTIL|UP|-)$/.test(w[k] || '')) { k++; while (/^(TO|VERSES?)$/.test(w[k] || '')) k++; const z = num(w, k); if (z && z.v > a.v && z.v <= nV(b, c)) { v2 = z.v; j = k + z.n; } else if (w[k] === 'THE' && w[k + 1] === 'END') { v2 = nV(b, c); j = k + 2; } }
    else if (w[k] === 'AND') { k++; if (/^VERSES?$/.test(w[k] || '')) k++; const z = num(w, k); if (z && z.v === a.v + 1 && z.v <= nV(b, c)) { v2 = z.v; j = k + z.n; } }
    return { v1: a.v, v2, n: j - i, said };
  }
  // book names the speech model misspelled ("CORINDIANS", "EFESIANS"), when a chapter or number follows: put right in the words themselves
  function dist(a, b) { let p = Array.from({ length: b.length + 1 }, (_, j) => j); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; } return p[b.length]; }
  const LONG = [...new Set(BOOKS.map(n => n.replace(/^\d /, '').toUpperCase()))].filter(n => n.length >= 6 && !n.includes(' '));
  function fixBooks(words) {
    let n = 0; words.forEach((x, i) => {
      const w = bare(x.w); if (w.length < 5 || NAMES.has(w) || NUMBERED[w] || STOPS.has(w)) return; const nx = words[i + 1] && bare(words[i + 1].w), pre = i && PRE[bare(words[i - 1].w)];
      if (!nx || !(/^CHAPTERS?$/.test(nx) || (UNIT[nx] || TEEN[nx] || TENS[nx] || /^\d+$/.test(nx)))) return;
      let best = null; for (const k of LONG) { const d = dist(w, k), lim = pre && NUMBERED[k] && k[0] === w[0] ? Math.floor(k.length / 2) : nx === 'CHAPTER' ? Math.max(2, Math.floor(k.length / 3)) : 1; if (d <= lim && (!best || d < best.d)) best = { k, d }; }
      if (best) { x.w = best.k; n++; }
    }); return n;
  }
  function findRefs(words) {
    // tokens: split "3:16", "1-3" and drop fillers; remember which word each came from
    const w = [], at = [];
    words.forEach((x, i) => { const u = norm(x.w).replace(/'S$/, "'S"); if (!u || FILL.has(u)) return; for (const p of /\d/.test(u) ? u.replace(/[:]/g, ' : ').replace(/-/g, ' - ').split(' ') : u.split('-')) if (p) { w.push(p === ':' ? 'COLON' : p.replace(/:$/, '')); at.push(i); } });
    const out = []; let cx = null;                       // the book and chapter being talked about
    for (let i = 0; i < w.length; i++) {
      const t = words[at[i]].s; let bk = bookAt(w, i), j, c, how = 0;
      const oc = ORD[w[i]] && w[i + 1] === 'CHAPTER' && /^(OF|IN)$/.test(w[i + 2] || '') ? { c: ORD[w[i]], n: 3 } : w[i] === 'CHAPTER' && (c = num(w, i + 1)) && w[i + 1 + c.n] === 'OF' ? { c: c.v, n: 2 + c.n } : null;
      if (oc) {   // "the third chapter of John"
        let k = i + oc.n; while (/^(THE|BOOK|GOSPEL|OF)$/.test(w[k] || '')) k++;
        const b2 = bookAt(w, k); if (b2 && oc.c <= nCh(b2.b)) { const V = versesAt(w, k + b2.n, b2.b, oc.c, false); push(b2.b, oc.c, V, t, at[k + b2.n - 1 + (V ? V.n : 0)]); i = k + b2.n - 1 + (V ? V.n : 0); continue; }
      }
      if (bk) {
        let b = bk.b; if (bk.vague && cx && NUMBERED[w[i]].includes(cx.b)) b = cx.b;
        j = i + bk.n; while (/^(THE|BOOK|IN|FROM)$/.test(w[j] || '') && w[j + 1] === 'CHAPTER') j++;
        if (/^CHAPTERS?$/.test(w[j] || '')) { how = 1; j++; }
        let q = num(w, j);
        if (q && b === 18 && q.v === 1 && !how) { const z = num(w, j + 1); if (z && z.v > 6 && 100 + z.v <= 150) q = { v: 100 + z.v, n: 1 + z.n }; }   // "Psalm one nineteen"
        if (!q && how && w[j] === 'ONE') q = { v: 1, n: 1 };
        if (ONE_CH.has(b)) { const V = versesAt(w, i + bk.n, b, 1, true); if (V) { push(b, 1, V, t, at[i + bk.n + V.n - 1]); i += bk.n + V.n - 1; } continue; }
        if (!q || q.v < 1 || q.v > nCh(b)) { if (/^VERSES?$/.test(w[j] || '')) { const V = cx && cx.b === b && versesAt(w, j, b, cx.c, true); if (V) { push(b, cx.c, V, t, at[j + V.n - 1]); i = j + V.n - 1; } } continue; }
        j += q.n; const V = versesAt(w, j, b, q.v, true);
        if (!V && RISKY.has(b) && !how) continue;
        push(b, q.v, V, t, at[j - 1 + (V ? V.n : 0)]); i = j - 1 + (V ? V.n : 0); continue;
      }
      if (!cx || t - cx.t > 900) continue;
      if (w[i] === 'CHAPTER') { const q = num(w, i + 1); if (q && q.v >= 1 && q.v <= nCh(cx.b)) { const V = versesAt(w, i + 1 + q.n, cx.b, q.v, false); if (V || Math.abs(q.v - cx.c) <= 2) { push(cx.b, q.v, V, t, at[i + q.n + (V ? V.n : 0)]); i += q.n + (V ? V.n : 0); } } }
      else if (/^VERSES?$/.test(w[i]) && !(i && (w[i - 1] === 'A' || num(w, i - 1)))) { const V = versesAt(w, i, cx.b, cx.c, false); if (V) { push(cx.b, cx.c, V, t, at[i + V.n - 1]); i += V.n - 1; } }
    }
    return out;
    function push(b, c, V, t, last) { cx = { b, c, t }; out.push({ b, c, v1: V ? V.v1 : 0, v2: V ? V.v2 : 0, t, end: words[Math.min(words.length - 1, last)].e, wi: last }); }
  }
  // a reference typed by a person: "1 Cor 3:1-3", "John 3 16", "psalm 23"
  function parseRef(s) {
    const m = String(s || '').trim().match(/^((?:[123]|I{1,3}|first|second|third)?\s*[a-z][a-z .]*?)\s*(\d+)(?:\s*[: .]\s*(\d+)(?:\s*[-–—]\s*(\d+))?)?$/i); if (!m) return null;
    let nm = m[1].toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ').trim(); nm = nm.replace(/^(FIRST|I) /, '1 ').replace(/^(SECOND|II) /, '2 ').replace(/^(THIRD|III) /, '3 ').replace(/^([123])(?=[A-Z])/, '$1 ');
    const SHORT = { PS: 18, PSA: 18, JN: 42, JHN: 42, MT: 39, MK: 40, LK: 41, PHIL: 49, PHM: 56, JAS: 58, SONG: 21, '1 JN': 61, '2 JN': 62, '3 JN': 63, '1 PT': 59, '2 PT': 60, JUD: 64 };
    let b = NAMES.has(nm) ? NAMES.get(nm) : nm in SHORT ? SHORT[nm] : BOOKS.findIndex(x => x.toUpperCase() === nm); if (b < 0 && nm.replace(/\d /, '').length >= 2) b = BOOKS.findIndex(x => x.toUpperCase().startsWith(nm));
    if (b < 0) return null; let c = +m[2], v1 = +(m[3] || 0), v2 = +(m[4] || m[3] || 0);
    if (ONE_CH.has(b) && !v1) { v1 = v2 = c; c = 1; }
    if (c < 1 || c > nCh(b) || v1 > nV(b, c)) return null; v2 = Math.min(Math.max(v1, v2), nV(b, c));
    return { b, c, v1, v2 };
  }

  /* ---- verses read or quoted ---- */
  const STOPS = new Set("THE A AN AND OR BUT SO TO OF IN ON AT FOR WITH IS ARE WAS WERE BE BEEN IT THIS THAT THESE THOSE I YOU WE HE SHE THEY ME US HIM HER THEM MY YOUR OUR HIS THEIR ITS AM DO DOES DID HAVE HAS HAD NOT NO IF THEN THAN AS BY FROM UP OUT ABOUT INTO ALL WHO WHICH WHAT WHEN WILL SHALL CAN MAY THERE HERE ONE YE THEE THOU THY UNTO HATH LET SAID SAY CAME PASS BEHOLD DAY MAN MEN GO WENT".split(' '));
  const IX = {}, H = 1 << 20, hash = (a, b, c, d) => (Math.imul(Math.imul(Math.imul(a, 31) + b, 1000003) + c, 8191) + Math.imul(d, 65599)) >>> 12;
  const toks = s => s.replace(/[’‘]/g, "'").replace(/[—–-]/g, ' ').toUpperCase().replace(/\b(HON|SAVI|FAV|LAB|NEIGHB|COL|ARM|BEHAVI|CLAM|SPLEND|ENDEAV|VIG|ODI|SAV)OUR/g, '$1OR').split(/\s+/).map(bare).filter(Boolean);
  function index() {
    for (const v in VERS) {
      if (!T[v]) continue; const ids = new Map(), W = [], own = [], vs = [];
      T[v].forEach((bk, b) => bk.forEach((ch, c) => ch.forEach((tx, n) => { const k = vs.length; vs.push({ b, c: c + 1, n: n + 1, at: W.length }); for (const w of toks(tx)) { let id = ids.get(w); if (id === undefined) ids.set(w, id = ids.size + 1); W.push(id); own.push(k); } })));
      const N = W.length, head = new Int32Array(H).fill(-1), next = new Int32Array(N), cnt = new Uint32Array(ids.size + 2);
      for (let i = 0; i < N; i++) cnt[W[i]]++;
      for (let i = N - 4; i >= 0; i--) { const h = hash(W[i], W[i + 1], W[i + 2], W[i + 3]) & (H - 1); next[i] = head[h]; head[h] = i; }
      IX[v] = { ids, W: Int32Array.from(W), own: Int32Array.from(own), vs, head, next, cnt };
    }
  }
  const THEE = { THEE: 'YOU', THOU: 'YOU', YE: 'YOU', THY: 'YOUR', THINE: 'YOUR', HATH: 'HAS', UNTO: 'TO', SAITH: 'SAYS', LABOURERS: 'LABORERS' };
  const same = (a, b) => a === b || (THEE[a] || a) === (THEE[b] || b) || (a.length > 4 && b.length > 4 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 3);
  // best local match between the words of a passage and the words spoken: pairs [passage word, spoken word]
  function align(P, S) {
    const m = P.length, n = S.length; if (!m || !n) return { score: 0, pairs: [] };
    const D = new Float32Array((m + 1) * (n + 1)), B = new Uint8Array((m + 1) * (n + 1)), w = n + 1; let best = 0, bp = 0;
    for (let i = 1; i <= m; i++) { const gain = STOPS.has(P[i - 1]) ? 1 : 3; for (let j = 1; j <= n; j++) {
      const k = i * w + j; let v = 0, b = 0; const d = D[k - w - 1] + (same(P[i - 1], S[j - 1]) ? gain : -1.2), u = D[k - w] - 0.8, l = D[k - 1] - 0.8;
      if (d > v) { v = d; b = 1; } if (u > v) { v = u; b = 2; } if (l > v) { v = l; b = 3; } D[k] = v; B[k] = b; if (v > best) { best = v; bp = k; }
    } }
    const pairs = []; let k = bp; while (k && B[k]) { const i = Math.floor(k / w), j = k % w; if (B[k] === 1) { if (same(P[i - 1], S[j - 1])) pairs.push([i - 1, j - 1]); k -= w + 1; } else k -= B[k] === 2 ? w : 1; }
    return { score: best, pairs: pairs.reverse() };
  }
  function passageWords(v, b, c, v1, v2) { const P = [], own = []; for (let n = v1; n <= v2; n++) for (const t of toks(text(v, b, c, n))) { P.push(t); own.push(n); } return { P, own }; }
  /* every passage in a talk, in order: { b, c, v1, v2, how: 'read' | 'quoted' | 'named', t, end, best: version, tl: { version: { verse: [start, end, [time of each word or null]] } } } */
  function find(words) {
    const S = [], sw = []; words.forEach((x, i) => { for (const t of toks(x.w)) if (!FILL.has(t)) { S.push(t); sw.push(i); } });
    const refs = findRefs(words), used = new Uint8Array(S.length), out = [];
    const firstAt = t => { let a = 0, b = sw.length; while (a < b) { const m = (a + b) >> 1; if (words[sw[m]].s < t) a = m + 1; else b = m; } return a; };
    const take = (b, c, v1, v2, lo, hi, min, how) => {   // the best reading of a passage in a stretch of speech, in whichever version fits it better
      const idx = []; for (let i = lo; i < hi; i++) if (!used[i]) idx.push(i); if (idx.length < 4) return null;
      const seg = idx.map(i => S[i]), R = {}; let bv = null;
      for (const v in VERS) { const { P, own } = passageWords(v, b, c, v1, v2), a = align(P, seg); R[v] = { ...a, own, P }; if (!bv || a.score > R[bv].score) bv = v; }
      const A = R[bv]; if (A.score < min) return null;
      const cont = A.pairs.filter(([p]) => !STOPS.has(A.P[p])).length; if (cont < 3) return null;
      // a verse at either edge with only a stray word or two in it was not quoted
      const weak = n => { const q = A.pairs.filter(([p]) => A.own[p] === n); return q.filter(([p]) => !STOPS.has(A.P[p])).length < 2 && q.length < 0.4 * A.own.filter(x => x === n).length; };
      for (let e; A.own[A.pairs[0][0]] !== A.own[A.pairs[A.pairs.length - 1][0]];) {
        if (weak(e = A.own[A.pairs[A.pairs.length - 1][0]]) || weak(e = A.own[A.pairs[0][0]])) A.pairs = A.pairs.filter(([p]) => A.own[p] !== e); else break;
      }
      const a0 = idx[A.pairs[0][1]], a1 = idx[A.pairs[A.pairs.length - 1][1]], n1 = A.own[A.pairs[0][0]], n2 = A.own[A.pairs[A.pairs.length - 1][0]];
      const tl = {}; for (const v in VERS) { const r = R[v]; if (r.score < min * 0.8 || r.score < A.score * 0.45) continue; const q = tl[v] = {}; r.own.forEach((n, p) => { (q[n] ||= []).push(null); }); const off = {}; r.own.forEach((n, p) => { if (off[n] === undefined) off[n] = p; }); for (const [p, s] of r.pairs) { const n = r.own[p]; q[n][p - off[n]] = words[sw[idx[s]]].s; } }
      for (let i = a0; i <= a1; i++) used[i] = 1;
      return { b, c, v1: n1, v2: n2, how, t: words[sw[a0]].s, end: words[sw[a1]].e, best: bv, tl, score: A.score };
    };
    // 1. references that are named: look for the reading that follows (or comes just before)
    refs.forEach((r, i) => {
      const nx = refs.slice(i + 1).find(q => q.b !== r.b || q.c !== r.c || (q.v1 && r.v1 && (q.v1 > r.v2 || q.v2 < r.v1))), v1 = r.v1 || 1, v2 = r.v1 ? r.v2 : nV(r.b, r.c);
      let len = 0; for (let n = v1; n <= v2; n++) len += toks(text('kjv', r.b, r.c, n)).length;
      const from = firstAt(r.t - 14), to = firstAt(Math.min(nx ? nx.t : 1e9, r.end + Math.min(420, 40 + len * 0.9)));
      let any = null;
      for (let k = 0; k < (len > 60 ? 5 : 2); k++) {
        const g = take(r.b, r.c, v1, v2, from, to, r.v1 ? 14 : 20, 'read'); if (!g) break; g.said = r.t; out.push(g); any ||= g;
        if (g.t < r.t && g.end < r.t) g.how = 'quoted';
      }
      const near = out.find(g => g.b === r.b && g.c === r.c && g.t < r.t + 25 && g.end > r.t - 16 && (!r.v1 || (g.v1 <= r.v2 && g.v2 >= r.v1)));
      if (near) { if (near.t > r.t && near.named === undefined) near.named = r.t; if (r.v1 && near.how === 'read') { near.r1 = r.v1; near.r2 = r.v2; } }
      else if (r.v1 && !out.some(g => g.how === 'named' && g.b === r.b && g.c === r.c && g.v1 === r.v1 && r.t - g.t < 20)) out.push({ b: r.b, c: r.c, v1: r.v1, v2: r.v2, how: 'named', t: r.t, end: r.end, best: null, tl: {} });
    });
    // 2. verses quoted without a reference: four words in a row that are in the Bible, then a careful match around them
    const seen = new Set(), hits = [];
    for (const v in VERS) {
      const X = IX[v], id = S.map(t => X.ids.get(t) || 0), N = X.W.length;
      for (let i = 0; i + 4 <= S.length; i++) {
        if (used[i] || !id[i] || !id[i + 1] || !id[i + 2] || !id[i + 3]) continue;
        let rare = 0; for (let k = 0; k < 4; k++) rare += Math.log(N / X.cnt[id[i + k]]);
        if (rare < 17) continue; let n = 0;
        for (let p = X.head[hash(id[i], id[i + 1], id[i + 2], id[i + 3]) & (H - 1)]; p >= 0 && n < 40; p = X.next[p], n++) {
          if (X.W[p] !== id[i] || X.W[p + 1] !== id[i + 1] || X.W[p + 2] !== id[i + 2] || X.W[p + 3] !== id[i + 3]) continue;
          let L = 4, r = rare; while (p + L < N && i + L < S.length && X.W[p + L] === id[i + L] && X.own[p + L] === X.own[p]) { r += Math.log(N / X.cnt[id[i + L]]); L++; }
          const o = X.vs[X.own[p]], key = X.own[p] + ':' + Math.floor(i / 30); if (!seen.has(key)) { seen.add(key); hits.push({ ...o, i, L, r, q: r + L }); }
        }
      }
    }
    // chapters already open in the talk come first when the same words are in several places
    const cxAt = i => { const t = words[sw[i]].s; return refs.filter(r => Math.abs(r.t - t) < 600).map(r => r.b * 200 + r.c); };
    const groups = new Map(); for (const h of hits) { const k = Math.floor(h.i / 25); (groups.get(k) || groups.set(k, []).get(k)).push(h); }
    for (const [, hs] of [...groups].sort((a, b) => a[0] - b[0])) {
      const c0 = cxAt(hs[0].i); hs.forEach(h => { h.q += c0.includes(h.b * 200 + h.c) ? 12 : 0; }); hs.sort((a, b) => b.q - a.q);
      let best = null; 
      for (const h of hs.slice(0, 14)) {
        if (used[h.i]) continue; const open = c0.includes(h.b * 200 + h.c), lo = Math.max(0, h.i - 45), hi = Math.min(S.length, h.i + 70), a = Math.max(1, h.n - 2), z = Math.min(nV(h.b, h.c), h.n + 3);
        for (const v in VERS) { const { P } = passageWords(v, h.b, h.c, a, z), seg = []; for (let i = lo; i < hi; i++) seg.push(used[i] ? '#' : S[i]); const r = align(P, seg), sc = r.score + (open ? 6 : 0); if (!best || sc > best.sc) best = { h, a, z, lo, hi, sc, open }; }
      }
      if (best) { const g = take(best.h.b, best.h.c, best.a, best.z, best.lo, best.hi, best.open ? 14 : best.h.L >= 6 && best.h.r >= 27 ? 12 : 19, 'quoted'); if (g) out.push(g); }
    }
    out.sort((a, b) => a.t - b.t);
    // he named the verses and began to read them: keep the page open to the end of the range, even where his translation's words differ too much to follow
    out.forEach((g, i) => {
      if (!g.r1 || g.how !== 'read' || g.r2 <= g.v2 || g.r2 - g.v2 > 12 || g.v1 > g.r1 + 2) return;
      const nx = out[i + 1] ? out[i + 1].t : words[words.length - 1].e, rest = passageWords(g.best, g.b, g.c, g.v2 + 1, g.r2).P.length;
      const e = Math.min(nx - 0.5, g.end + rest * 0.4); if (e - g.end > rest * 0.25) { g.v1 = Math.min(g.v1, g.r1); g.v2 = g.r2; g.end = e; }
    });
    // join neighbours: the same passage read on, with a short remark between
    const res = []; for (const g of out) {
      const p = res[res.length - 1];
      if (p && p.b === g.b && p.c === g.c && g.how !== 'named' && p.how !== 'named' && g.t - p.end < 6 && g.v1 >= p.v1 && g.v1 <= p.v2 + 1) {
        for (const v in g.tl) { const q = p.tl[v] ||= {}; for (const n in g.tl[v]) { const a = q[n]; q[n] = a ? a.map((x, i) => x ?? g.tl[v][n][i]) : g.tl[v][n]; } } p.v2 = Math.max(p.v2, g.v2); p.end = Math.max(p.end, g.end); continue;
      }
      if (p && g.how === 'named' && p.b === g.b && p.c === g.c && g.v1 >= p.v1 && g.v2 <= p.v2 && g.t < p.end + 8) continue;
      res.push(g);
    }
    return res;
  }
  /* The words to show for a passage in one version, each with the moment it is said (null: not read aloud).
     A version other than the one he read is timed verse by verse from the version that fits. */
  function timed(g, v, own) {
    const src = g.tl[v] ? v : g.best, out = [];
    for (let n = g.v1; n <= g.v2; n++) {
      const tx = own ? '' : text(v, g.b, g.c, n) || text('kjv', g.b, g.c, n); if (!tx && !own) continue;
      const show = (own || tx).split(/\s+/).filter(Boolean), tl = src && g.tl[src] && g.tl[src][n]; let tm = show.map(() => null);
      if (own && g.best) { const N = show.length; tm = show.map((_, i) => g.t + (g.end - g.t) * i / N); }
      else if (tl && tl.some(x => x !== null)) {
        const ks = tl.map((x, i) => x === null ? -1 : i).filter(i => i >= 0), a = ks[0], z = ks[ks.length - 1], T0 = tl[a], T1 = tl[z];
        if (src === v) { // punctuation-only tokens and hyphens do not change the count often; map by the running count of index words
          let k = 0; const at = show.map(w => { const o = k; k += toks(w).length; return o; });
          tm = at.map(i => { if (i < a || i > z) return null; if (tl[i] != null) return tl[i]; let l = i, r = i; while (l > a && tl[l] == null) l--; while (r < z && tl[r] == null) r++; return r > l ? tl[l] + (tl[r] - tl[l]) * (i - l) / (r - l) : tl[l]; });
        } else { const N = show.length, f0 = a / tl.length, f1 = (z + 1) / tl.length; tm = show.map((_, i) => { const f = i / N; return f < f0 || f >= f1 ? null : T0 + (T1 - T0) * (f - f0) / Math.max(1e-6, f1 - f0); }); }
      }
      out.push({ n, words: show.map((w, i) => ({ w, t: tm[i] })) }); if (own) break;
    }
    return out;
  }
  // follow one passage a person has named (added or corrected by hand) in the speech between two moments
  function follow(words, r, from, to) {
    const S = [], sw = []; words.forEach((x, i) => { if (x.s >= from && x.s <= to) for (const t of toks(x.w)) { S.push(t); sw.push(i); } }); if (S.length < 4) return null;
    let bv = null; const R = {}; for (const v in VERS) { const { P, own } = passageWords(v, r.b, r.c, r.v1, r.v2), a = align(P, S); R[v] = { ...a, own }; if (!bv || a.score > R[bv].score) bv = v; }
    if (R[bv].score < 12) return null; const tl = {};
    for (const v in VERS) { if (R[v].score < R[bv].score * 0.45) continue; const q = tl[v] = {}, off = {}; R[v].own.forEach((n, p) => { if (off[n] === undefined) off[n] = p; (q[n] ||= []).push(null); }); for (const [p, s] of R[v].pairs) q[R[v].own[p]][p - off[R[v].own[p]]] = words[sw[s]].s; }
    const A = R[bv].pairs; return { t: words[sw[A[0][1]]].s, end: words[sw[A[A.length - 1][1]]].e, best: bv, tl };
  }
  return { fixBooks, follow, VERS, BOOKS, load, use, ready, find, findRefs, parseRef, refName, text, timed, nCh, nV };
})();
if (typeof module !== 'undefined') module.exports = Bible;
