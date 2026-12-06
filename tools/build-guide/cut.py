from PIL import Image, ImageDraw
import numpy as np, sys
def isb(a):
  return (abs(a[...,0]-215)<18)&(abs(a[...,1]-236)<14)&(abs(a[...,2]-250)<10)
def callout_box(a,W,H,full=False):
  reg=a[:248,:int(W*(1 if full else .55))]
  blue=isb(reg); cols=np.where(blue.sum(0)>20)[0]; rows=np.where(blue.sum(1)>20)[0]
  if not len(cols): return None
  x0,x1,y0=cols.min(),cols.max(),rows.min(); xm=x0+6; y=y0
  yr=y0+6; x1=x0+6
  while x1<W-20 and isb(a[yr,x1:x1+3]).any(): x1+=1
  while y<H-20 and isb(a[y:y+20,xm]).any(): y+=1
  return (x0,y0,x1,y)
def proc(im,step,full=False):
  im=im.convert('RGB'); W,H=im.size; a=np.asarray(im).astype(int)
  cb=callout_box(a,W,H,full); d=ImageDraw.Draw(im)
  if cb:
    x0,y0,x1,y1=cb
    Image.fromarray(a[max(0,y0-4):y1+5,max(0,x0-4):x1+5].astype('uint8')).save(f'/tmp/out/call/{step:02d}.png')
    d.rectangle([0 if not full else x0-(140 if step==4 else 10),0,x1+10,y1+10],fill="white")
  d.rectangle([0,0,int(W*.15),int(H*.18)],fill='white')
  a=np.asarray(im).astype(int); nw=(a.sum(2)<700); ys,xs=np.where(nw)
  box=(max(xs.min()-30,0),max(ys.min()-30,0),min(xs.max()+30,W),min(ys.max()+30,H))
  out=im.crop(box)
  if out.width>1500: out=out.resize((1500,int(out.height*1500/out.width)),Image.LANCZOS)
  out.save(f'/tmp/out/steps/{step:02d}.webp',quality=76)
for p in range(1,43):
  im=Image.open(f'/tmp/pdf/hi-{p:02d}.jpg')
  if p<4: proc(im,p)
  elif p==4:
    W,H=im.size; proc(im.crop((0,0,W,612)),4,True)
    b=im.crop((0,626,W,H)); bb=Image.new('RGB',(W,H),'white'); bb.paste(b,(0,0)); proc(bb,5)
  else: proc(im,p+1,p+1==21)
