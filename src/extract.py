import struct,os
from pathlib import Path
def unpack(d):
 if d[0] not in (16,17):return d
 length=int.from_bytes(d[1:4],'little')
 i=4
 if length==0:length=int.from_bytes(d[4:8],'little');i=8
 out=bytearray()
 while len(out)<length:
  flags=d[i];i+=1
  for f in range(7,-1,-1):
   if len(out)>=length:break
   if flags>>f&1:
    a=d[i]>>4
    if d[0]==16:n=a+3
    elif a==0:n=(d[i]<<4)+(d[i+1]>>4)+17;i+=1
    elif a==1:n=((d[i]&15)<<12)+(d[i+1]<<4)+(d[i+2]>>4)+273;i+=2
    else:n=a+1
    dist=((d[i]&15)<<8)+d[i+1]+1;i+=2
    if dist>len(out):raise Exception(dist,i)
    if dist<n:out.extend((out[-dist:]*(1+n//dist))[:n])
    else:out.extend(out[len(out)-dist:len(out)-dist+n])
   else:out.append(d[i]);i+=1
 return bytes(out)
def u8(d):
 off=struct.unpack_from('>I',d,4)[0]
 cnt=struct.unpack_from('>I',d,off+8)[0]
 assert cnt<50000
 st=off+cnt*12;stack=[]
 for i in range(1,cnt):
  while stack and i>=stack[-1][1]:stack.pop()
  a,b,c=struct.unpack_from('>III',d,off+12*i)
  p=st+(a&0xffffff);name=d[p:d.index(b'\0',p)].decode()
  assert '/' not in name and name not in ['..','.']
  if a>>24:stack.append((name,c));continue
  yield '/'.join([k[0] for k in stack]+[name]),d[b:b+c]
