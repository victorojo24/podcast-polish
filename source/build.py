# Builds site/index.html (the Claude artifact page). Run from this folder: python3 build.py
import json,base64,os
os.makedirs('site',exist_ok=True)
r=open('reel.js').read()
r=r.replace("const ICONS = /*ICONS*/{};","const ICONS = "+open('icons.json').read()+";")
r=r.replace('/*PICS*/{ icons: {}, pics: {} }',open('pics.json').read())
imgs={k:'data:image/png;base64,'+base64.b64encode(open(f,'rb').read()).decode() for k,f in [('podLogo','podlogo.png'),('acadBadge','acad_badge.png'),('cfWhite','cf_white.png'),('idFig','id_fig.png'),('idBook','id_book.png'),('idRing','id_ring.png')]}
imgs['victor']='data:image/jpeg;base64,'+base64.b64encode(open('victor_host.jpg','rb').read()).decode()
r=r.replace("const IMG = /*IMAGES*/{};","const IMG = "+json.dumps(imgs)+";")
fb=open('fbank.js').read().split("if (typeof module")[0]
r=r.replace("const FBANK_SRC = /*FBANK*/'';","const FBANK_SRC = "+json.dumps(fb).replace('${','$\\u007b').replace('`','\\u0060')+";")
a=open('app.html').read().replace('/*CFLOGO*/',imgs['cfWhite']).replace('/*ENGINE*/',open('engine.js').read()).replace('/*REEL*/',r).replace('/*BIBLE*/',open('bible.js').read()).replace('/*IDENT*/',open('ident.js').read()).replace('/*VIDEO*/',open('video.js').read())
open('site/index.html','w').write(a);print('site/index.html',len(a))
