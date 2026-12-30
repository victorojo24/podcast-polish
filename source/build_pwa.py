# Builds pwa/ : the installable home-screen version (phones, tablets, computers).
# Needs site/index.html from build.py, plus lame.min.js, asr/ and spk/ copied into pwa/ (see README.txt).
import os,re,hashlib,json
from PIL import Image,ImageDraw
os.makedirs('pwa/icons',exist_ok=True)
PINK=(240,96,35); INK=(14,33,50)
def icon(size,maskable=False,bg=None):
    S=1024; im=Image.new('RGBA',(S,S),(0,0,0,0)); d=ImageDraw.Draw(im)
    if maskable or bg: d.rectangle([0,0,S,S],fill=bg or PINK)
    else: d.rounded_rectangle([0,0,S-1,S-1],radius=230,fill=PINK)
    sc=0.62 if maskable else 0.8     # keep the mark inside the maskable safe zone
    # waveform bars from the app's drop-zone mark
    bars=[(12,27,27),(18,20,34),(24,14,40),(30,19,35),(36,23,31),(42,26,28)]
    k=S/54*sc; ox=S/2-27*k; w=3*k
    for x,y1,y2 in bars:
        X=ox+x*k; d.rounded_rectangle([X-w/2,ox+y1*k-w/2,X+w/2,ox+y2*k+w/2],radius=w/2,fill=(255,255,255))
    return im.resize((size,size),Image.LANCZOS)
icon(192).save('pwa/icons/icon-192.png'); icon(512).save('pwa/icons/icon-512.png')
icon(512,True).save('pwa/icons/maskable-512.png')
icon(180,bg=PINK).convert('RGB').save('pwa/icons/apple-touch-icon.png')
icon(64).save('pwa/icons/favicon.png')

man={"name":"CharisFolks Podcast Polish","short_name":"Podcast Polish","description":"Clean up podcast audio and make highlight reels on your phone, tablet or computer.",
 "start_url":"./","scope":"./","display":"standalone","orientation":"any","background_color":"#0E2132","theme_color":"#0E2132",
 "icons":[{"src":"icons/icon-192.png","sizes":"192x192","type":"image/png"},{"src":"icons/icon-512.png","sizes":"512x512","type":"image/png"},
          {"src":"icons/maskable-512.png","sizes":"512x512","type":"image/png","purpose":"maskable"}],
 "file_handlers":[{"action":"./","accept":{"audio/*":[".mp3",".wav",".m4a",".aac"]}}],
 "share_target":None}
del man["share_target"]
open('pwa/manifest.webmanifest','w').write(json.dumps(man,indent=1))

page=open('site/index.html').read()
head='''<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icons/favicon.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Podcast Polish"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<script>window.CF_STANDALONE = true;</script>'''
assert page.count('<!--PWAHEAD-->')==1
page=page.replace('<!--PWAHEAD-->',head)
# use the local MP3 encoder so saving works offline
page=re.sub(r'<script src="https://cdnjs\.cloudflare\.com/ajax/libs/lamejs/1\.2\.1/lame\.min\.js"[^>]*></script>','<script src="lame.min.js"></script>',page)
assert 'src="lame.min.js"' in page
tail='''<button class="btn pink" id="upd" hidden>New version ready. Tap to update</button>
<script>
{
  let small = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); try { const k = localStorage.getItem('cf-asr'); if (k) small = k === 'small'; } catch (e) {}
  const CORE = ['asr/sherpa-onnx-asr.js','asr/sherpa-onnx-vad.js','asr/sherpa-onnx-wasm-main-vad-asr.wasm',
    ...(small ? ['asr/sherpa-onnx-wasm-main-vad-asr.js',...[0,1,2,3,4,5].map(i => 'asr/model.part' + i + '.wasm')] : ['asr/sherpa-onnx-wasm-main-vad-asr-best.js',...[0,1,2,3,4,5,6,7,8,9].map(i => 'asr/best.part' + i + '.wasm')]),'spk/ort.bundle.min.js','spk/ort-wasm-simd-threaded.wasm',...[0,1,2].map(i => 'spk/voice.part' + i + '.wasm'),'bible/kjv.json','bible/bsb.json','video/mediabunny.min.js','video/mediabunny-aac-encoder.min.js'];
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(reg => {
      const upd = document.getElementById('upd');
      const show = w => { upd.hidden = false; upd.onclick = () => w.postMessage('skip'); };
      if (reg.waiting && navigator.serviceWorker.controller) show(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) show(w); }); });
      let done = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (!done) { done = true; location.reload(); } });
    }).catch(() => {});
    // offline models
    const box = document.getElementById('offl'), b = document.getElementById('offb'), s = document.getElementById('offs');
    box.hidden = false;
    const check = async () => { try { const c = await caches.open('cf-models'); const have = await Promise.all(CORE.map(u => c.match(u))); if (have.every(Boolean)) { b.hidden = true; s.textContent = 'Reels and videos are ready to make offline.'; } } catch (e) {} };
    check();
    b.onclick = async () => {
      b.disabled = true; let got = 0;
      try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
      try {
        const c = await caches.open('cf-models');
        for (const u of CORE) { if (!(await c.match(u))) { const r = await fetch(u); if (!r.ok) throw new Error(u); await c.put(u, r); } got++; s.textContent = 'Downloading… ' + Math.round(got / CORE.length * 100) + '%'; }
        check();
      } catch (e) { s.textContent = 'The download stopped. Check the connection and tap again.'; b.disabled = false; }
    };
  }
}
</script>
'''
page=page.rstrip()+'\n'+tail
open('pwa/index.html','w').write(page)

# service worker: version from the content so every rebuild updates installed copies
ver=hashlib.sha256((page+open('pwa/manifest.webmanifest').read()).encode()).hexdigest()[:10]
sw=f'''// CharisFolks Podcast Polish service worker. Version {ver}
const SHELL = 'cf-shell-{ver}', MODELS = 'cf-models', FONTS = 'cf-fonts';
const PRE = ['./', 'index.html', 'lame.min.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(PRE))));
self.addEventListener('activate', e => e.waitUntil((async () => {{
  for (const k of await caches.keys()) if (k.startsWith('cf-shell-') && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
}})()));
self.addEventListener('message', e => {{ if (e.data === 'skip') self.skipWaiting(); }});
self.addEventListener('fetch', e => {{
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin) {{
    if (/\\/(asr|spk|bible|video)\\//.test(u.pathname)) {{            // big model files: cache once, keep
      e.respondWith(caches.open(MODELS).then(async c => (await c.match(r, {{ ignoreSearch: true }})) || fetch(r).then(res => {{ if (res.ok) c.put(r, res.clone()); return res; }})));
      return;
    }}
    if (r.mode === 'navigate') {{                           // the page: network first so updates arrive, cache when offline
      e.respondWith(fetch(r).then(res => {{ const k = res.clone(); caches.open(SHELL).then(c => c.put('index.html', k)); return res; }}).catch(() => caches.match('index.html')));
      return;
    }}
    e.respondWith(caches.match(r).then(m => m || fetch(r)));
    return;
  }}
  if (/fonts\\.(googleapis|gstatic)\\.com$/.test(u.hostname)) {{   // fonts: stale while revalidate
    e.respondWith(caches.open(FONTS).then(async c => {{ const m = await c.match(r); const n = fetch(r).then(res => {{ c.put(r, res.clone()); return res; }}).catch(() => m); return m || n; }}));
  }}
}});
'''
open('pwa/sw.js','w').write(sw)
print('pwa built, version',ver,len(page))
