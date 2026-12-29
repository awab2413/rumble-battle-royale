from extract import *
def lzh(d):
 n=int.from_bytes(d[1:4],"little")
 s=4
 def tbl(h,w):
  nonlocal s
  e=s+4*(int.from_bytes(d[s:s+h],'little')+1)
  bits=''.join(format(x,'08b') for x in d[s+h:e]);s=e
  a=[0]+[int(bits[i:i+w],2) for i in range(0,len(bits),w)]
  return [(i//2+(x&((1<<(w-2))-1))+1)*2 for i,x in enumerate(a)],a,1<<(w-1)
 lt=tbl(2,9);dt=tbl(1,5)
 bits=''.join(format(x,'08b') for x in d[s:]);p=0
 def sym(t):
  nonlocal p
  off,a,l=t;i=1
  while True:
   bit=bits[p]=='1';p+=1;j=off[i]+bit
   if a[i]&(l>>bit):return a[j]
   i=j
 o=bytearray()
 while len(o)<n:
  v=sym(lt)
  if v<256:o.append(v);continue
  k=sym(dt)
  dist=1 if not k else 1+int('1'+bits[p:p+k-1],2)
  p+=max(k-1,0)
  assert dist<=len(o)
  m=v-253
  if dist<m:o.extend((o[-dist:]*(1+m//dist))[:m])
  else:o.extend(o[len(o)-dist:len(o)-dist+m])
 return bytes(o)
