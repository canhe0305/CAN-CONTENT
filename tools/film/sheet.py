import subprocess,sys,glob,os,hashlib
d,out=sys.argv[1],sys.argv[2]; lo,hi=int(sys.argv[3]),int(sys.argv[4]); w=int(sys.argv[5]); os.chdir(d)
last=None; keep=[]
for f in sorted(glob.glob('*.png')):
    t=int(f[:-4])
    if not lo<=t<=hi: continue
    h=hashlib.md5(open(f,'rb').read()).hexdigest()
    if h!=last: keep.append(f)
    last=h
print(len(keep),' '.join(k[:-4] for k in keep))
cols=max(1,2200//w); rows=-(-len(keep)//cols)
args=[]; 
for k in keep: args+=['-i',k]
n=len(keep)
fl=''.join(f'[{i}:v]scale={w}:-1[a{i}];' for i in range(n))+''.join(f'[a{i}]' for i in range(n))+f'concat=n={n}:v=1:a=0,tile={cols}x{rows}'
subprocess.run(['ffmpeg','-v','error','-y',*args,'-filter_complex',fl,'-frames:v','1',out],check=True)
