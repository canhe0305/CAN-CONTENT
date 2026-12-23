import subprocess,sys,glob,os
os.chdir(sys.argv[1]); fs=sorted(glob.glob('*.png')); prev=None; rows=[]
raw=subprocess.run(['ffmpeg','-v','error','-pattern_type','glob','-i','*.png','-fps_mode','passthrough','-f','rawvideo','-pix_fmt','gray','-'],capture_output=True).stdout
W,H=420,500
for i,f in enumerate(fs):
    b=raw[i*W*H:(i+1)*W*H]
    ys=[y for y in range(H) if max(b[y*W:(y+1)*W])>235]
    if not ys: box=None
    else:
        xs=[]
        for y in ys:
            row=b[y*W:(y+1)*W]; on=[x for x in range(W) if row[x]>235]; xs+= [on[0],on[-1]]
        box=(min(xs),ys[0],max(xs),ys[-1])
    if box!=prev: rows.append((f[:-4],box))
    prev=box
for r in rows: print(*r)
