# Cuts the Academy badge into the three layers used by ident.js: python3 build_logo.py badge.jpg (needs numpy, pillow, scipy)
import sys
from PIL import Image;import numpy as np,math,json
from scipy import ndimage as N
a=np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(float)
c0=639.0;H=390;o=int(c0-H+1)-1
al=np.clip((255-a[:,:,2])/(255-17),0,1);al[al<.06]=0;al[al>.95]=1
al=al[o:o+2*H+1,o:o+2*H+1];cx=cy=c0-o
Y,X=np.mgrid[:al.shape[0],:al.shape[1]];R=np.hypot(X-cx,Y-cy);A=np.degrees(np.arctan2(Y-cy,X-cx))
L,n=N.label(al>.35,np.ones((3,3)));ob=N.find_objects(L)
fig=np.zeros_like(al,bool);book=fig.copy();let=[]
for i,s in enumerate(ob,1):
    m=L==i;k=m.sum()
    if k<40: continue
    r=R[m];rm=r.mean();y=Y[m].mean()-cy;x=X[m].mean()-cx
    if r.max()<172: (fig if y<55 else book).__ior__(m);print('in',i,k,round(x),round(y),r.max().round())
    elif r.min()>225 and r.max()<352: 
        an=A[m];an=np.where(an>90,an-360,an);let.append([round(an.min()-1,1),round(an.max()+1,1)])
    else: print('other',i,k,r.min().round(),r.max().round(),round(x),round(y))
let=[[float(round(p)) if 0 else float(p),float(q)] for p,q in let if p>-200];let.sort();yy=Y-cy;book|=(L==1)&((R<175)|((yy>84)&(yy<128)&(R<196)&(abs(X-cx)<157)));print(len(let),let)
g=lambda m:N.binary_dilation(m,iterations=2)
def save(mask,name,box=None):
    im=np.zeros(al.shape+(4,),np.uint8);im[...,:3]=(227,82,17);im[...,3]=(al*mask*255).round();I=Image.fromarray(im)
    I=I.quantize(48,method=Image.Quantize.FASTOCTREE);I.save(name,optimize=True)
F=g(fig)&~g(book)|fig;B=(g(book)&~F&(((R<176)&(yy<134))|((yy>84)&(yy<129)&(R<196.5)&(abs(X-cx)<158))))
save(F,'id_fig.png');save(B,'id_book.png');save(~(F|B),'id_ring.png');print(al.shape,cx)
