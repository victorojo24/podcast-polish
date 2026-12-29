# Builds bible/kjv.json and bible/bsb.json: book > chapter > verse text, in the order of BOOKS in bible.js.
# Input: KJV.json and BSB.json from github.com/scrollmapper/bible_databases (formats/json). Both texts are public domain.
# Run: python3 build_bible.py FOLDER_WITH_JSON ../bible
import json, re, sys
src, out = sys.argv[1], sys.argv[2]
for v in ['KJV', 'BSB']:
    d = json.load(open(f'{src}/{v}.json'))
    books = []
    for bi, b in enumerate(d['books']):
        chs = []
        for c in b['chapters']:
            L = []
            for x in c['verses']:
                while len(L) < x['verse'] - 1: L.append('')
                t = re.sub(r'\s+', ' ', re.sub(r'[\[\]{}¶]', '', x['text'])).strip()
                if bi == 18 and x['verse'] == 1:      # psalm headings are not part of the verse
                    H = r'(Psalm of|A Psalm|Song|Maskil|Maschil|Miktam|Michtam|Shiggaion|choirmaster|tune of|Musician|Jeduthun|to remember|remembrance|^Of (David|Asaph|Solomon)|^To David|[Pp]rayer (of|for) (Moses|David|one)|^David’s|^When (he|David|Nathan|the Ziph|the Phil|the men|Saul)|^After (his|he|Doeg)|^According to|stringed|^An oracle of|^For the thank|^Concerning|^Sheminith|^Selah)'
                    for _ in range(6):      # drop heading sentences from the front, never the verse itself
                        m = re.match(r'^((?:[^.“]|“[^”]*”)*?\.)”? (?=\S)', t)
                        if not m or not (re.match(r'^(A (love )?(song|psalm|prayer|maskil|miktam)\b|David’s Psalm)', m.group(1), re.I) or (re.search(H, m.group(1)) and not re.search(r'\b(sing|praise|O LORD|O Lord)\b', m.group(1)))): break
                        t = t[m.end():]
                    for p, start in [(18, 'I will love thee'), (18, 'I love You'), (52, 'Why do you boast'), (54, 'Save me, O God')]:   # headings that quote someone
                        if x['verse'] == 1 and len(chs) + 1 == p and start in t: t = t[t.index(start):]
                if bi == 18: t = re.sub(r'^Of the sons of Korah\. According to Alamoth\. A song\. ', '', t)
                if bi == 18: t = re.sub(r'^[\u0590-\u05FF]+ [A-Z]+\. ', '', t)
                L.append(t)
            chs.append(L)
        books.append(chs)
    # one book per line, so the file stays readable
    open(f'{out}/{v.lower()}.json', 'w').write('[\n' + ',\n'.join(json.dumps(b, ensure_ascii=False, separators=(',', ':')) for b in books) + '\n]\n')
    print(v, sum(len(c) for b in books for c in b))
