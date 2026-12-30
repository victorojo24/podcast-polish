// Makes pics.json from pics.txt and the lucide icon set (ISC licence): npm pack lucide-static, unpack, then node build_pics.mjs <package folder>
import fs from 'fs';
const dir = process.argv[2] + '/icons/', out = {}, icons = {}, n = v => +(+v).toFixed(2);
const own = { cross: ['M10 2h4v6h6v4h-6v10h-4V12H4V8h6z'] };   // a Latin cross: the lucide one is a medical cross
const attr = s => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
function paths(name) {
  if (own[name]) return own[name];
  return [...fs.readFileSync(dir + name + '.svg', 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').matchAll(/<(path|circle|ellipse|rect|line|polyline|polygon)\b([^>]*)>/g)].map(([, t, s]) => {
    const a = attr(s);
    if (t === 'path') return a.d;
    if (t === 'circle' || t === 'ellipse') { const rx = +(a.r || a.rx), ry = +(a.r || a.ry); return `M${n(a.cx - rx)} ${a.cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0z`; }
    if (t === 'line') return `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`;
    if (t === 'rect') { const x = +(a.x || 0), y = +(a.y || 0), w = +a.width, h = +a.height, r = Math.min(+(a.rx || a.ry || 0), w / 2, h / 2); return r ? `M${n(x + r)} ${y}h${n(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${n(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${n(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${n(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}z` : `M${x} ${y}h${w}v${h}h${-w}z`; }
    return 'M' + a.points.trim().split(/[\s,]+/).reduce((o, v, i) => o + (i ? (i % 2 ? ' ' : 'L') : '') + v, '') + (t === 'polygon' ? 'z' : '');
  });
}
for (const l of fs.readFileSync('pics.txt', 'utf8').split('\n')) {
  if (!l || l[0] === '#') continue; const [name, ic, words] = l.split('|').map(s => s.trim()), list = ic.split(',');
  list.forEach(i => icons[i] ||= paths(i)); out[name] = [list, words.split(',').map(s => s.trim().toUpperCase())];
}
fs.writeFileSync('pics.json', JSON.stringify({ icons, pics: out })); console.log(Object.keys(out).length, 'pictures', Object.keys(icons).length, 'icons', fs.statSync('pics.json').size);
