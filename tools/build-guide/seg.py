from PIL import Image
import numpy as np, json, os
d=json.load(open('/tmp/proc/steps.json'))
def isb(a): return (abs(a[...,0]-215)<22)&(abs(a[...,1]-236)<18)&(abs(a[...,2]-250)<14)
res={}
for f in sorted(os.listdir('/tmp/out/call')):
  st=int(f[:2]); im=Image.open('/tmp/out/call/'+f).convert('RGB'); a=np.asarray(im).astype(int)
  a=a[10:-10,10:-10]; nb=~isb(a)
  col=nb.sum(0)>0
  runs=[];x=0;n=len(col)
  while x<n:
    if col[x]:
      s=x
      while x<n and col[x]: x+=1
      runs.append([s,x])
    else: x+=1
  m=[]
  for r in runs:
    if m and r[0]-m[-1][1]<14: m[-1][1]=r[1]
    else: m.append(r)
  m=[r for r in m if r[1]-r[0]>8]
  res[st]=m
  want=len(d['steps'][str(st)])
  print(st,len(m),want,'' if len(m)==want else '<<')
json.dump({k:v for k,v in res.items()},open('/tmp/out/segs.json','w'))
