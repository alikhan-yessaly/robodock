from PIL import Image
import numpy as np, json, os
d=json.load(open('/tmp/proc/steps.json'))
segs=json.load(open('/tmp/out/segs.json'))
def isb(a): return (abs(a[...,0]-215)<22)&(abs(a[...,1]-236)<18)&(abs(a[...,2]-250)<14)
best={}
for st,ss in segs.items():
  im=Image.open(f'/tmp/out/call/{int(st):02d}.png').convert('RGB'); a=np.asarray(im).astype(int)[10:-10,10:-10]
  parts=d['steps'][st]
  x0s=ss[0][0]; nb0=~isb(a[:,x0s:x0s+45]); rws=np.where(nb0.sum(1)>0)[0]; lb=rws.max(); lt=lb-27
  a=a.copy()
  orig=a.copy()
  for (sx0,sx1) in ss:
    blk=a[lt-2:lb+3, sx0:sx0+58]; dk=(blk.max(-1)<235)&(blk.max(-1)-blk.min(-1)<40); blk[dk]=[215,236,250]
  for (x0,x1),(key,q) in zip(ss,parts):
    sub=(orig[:lt-3] if key in ('c5','c7','c12','washer') else a)[:,x0:x1]; nb=~isb(sub); row=nb.sum(1)>0
    runs=[];y=0
    while y<len(row):
      if row[y]:
        s=y
        while y<len(row) and row[y]: y+=1
        runs.append([s,y])
      else: y+=1
    ys=(runs[0][0],runs[-1][1])
    # if icon narrow (connector) the label may be under it: also restrict columns to icon pixels
    ic=sub[ys[0]:ys[1]]; m=~isb(ic); cols=np.where(m.sum(0)>0)[0]
    ic=ic[:,cols.min():cols.max()+1]
    out=ic.copy(); bl=isb(out); out[bl]=[255,255,255]
    img=Image.fromarray(out.astype('uint8'))
    area=img.width*img.height
    if key not in best or area>best[key][0]: best[key]=(area,img,st)
for k,(ar,img,st) in best.items():
  c=Image.new('RGB',(img.width+16,img.height+16),'white'); c.paste(img,(8,8))
  c.thumbnail((240,180)); c.save(f'/tmp/out/parts/{k}.webp',quality=85); print(k,st,c.size)
