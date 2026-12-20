import json,sys,wave,numpy as np
SR=44100; d=json.load(open(sys.argv[1])); T=d['total']; N=int(SR*(T+0.5))
rng=np.random.default_rng(7)
def env(n,a,r): t=np.arange(n)/SR; return np.minimum(1,t/a)*np.exp(-t/r)
def noise(n): return rng.standard_normal(n)
def lp(x,k):  # one-pole lowpass
    y=np.empty_like(x); s=0.
    for i,v in enumerate(x): s+=k*(v-s); y[i]=s
    return y
def sweep(n,f0,f1):
    f=np.linspace(f0,f1,n); return np.sin(2*np.pi*np.cumsum(f)/SR)
def whoosh():
    n=int(SR*0.55); t=np.arange(n)/n; x=noise(n)*np.sin(np.pi*t)**2
    return lp(x,0.08)*0.5
def swish():
    n=int(SR*0.35); t=np.arange(n)/n; x=noise(n)*np.sin(np.pi*t)**3; return (x-lp(x,0.3))*0.18
def pop():
    n=int(SR*0.12); return sweep(n,900,240)*env(n,0.002,0.03)*0.45
def soft():
    n=int(SR*0.1); return sweep(n,600,380)*env(n,0.003,0.025)*0.18
def bell(f,dur=0.9,g=0.25):
    n=int(SR*dur); t=np.arange(n)/SR
    return (np.sin(2*np.pi*f*t)+0.4*np.sin(2*np.pi*f*2.01*t)+0.15*np.sin(2*np.pi*f*3.02*t))*env(n,0.003,0.25)*g
def ding(): return bell(1318.5,0.8,0.18)
def note_sfx(i):
    sc=[523.25,587.33,659.25,783.99,880.0]; return np.concatenate([whoosh()[:int(SR*0.25)]*0.6, np.zeros(1)])[:1]*0 # placeholder
def tick():
    n=int(SR*0.03); return sweep(n,2500,1800)*env(n,0.001,0.008)*0.12
out=np.zeros(N)
def add(x,t):
    i=int(t*SR); j=min(N,i+len(x)); out[i:j]+=x[:j-i]
notes=[523.25,659.25,783.99,880.0,1046.5]; ni=0
for e in d['ev']:
    k,t=e[0],e[1]
    if k=='whoosh': add(whoosh(),max(0,t-0.15))
    elif k=='swish': add(swish(),t)
    elif k=='pop': add(pop(),t)
    elif k=='soft': add(soft(),t)
    elif k=='ding': add(ding(),t)
    elif k=='note': add(swish()*1.4,t-0.05); add(bell(notes[ni%5],1.0,0.2),t+0.15); ni+=1
    elif k=='count':
        for u in np.arange(0,e[2],0.06): add(tick(),t+u)
        add(bell(1046.5,0.7,0.15),t+e[2])
# sparkle on citrus burst (وفّر)
sp_t=[e[1] for e in d['ev'] if e[0]=='sparkle']
for j,f in enumerate([1568,1760,2093,2349]): add(bell(f,0.6,0.08),(sp_t[0] if sp_t else 27.25)+j*0.05)
# music bed: warm pads + soft pluck, 96 bpm, Am - F - C - G
bpm=96; beat=60/bpm; t=np.arange(N)/SR; music=np.zeros(N)
chords=[[220,261.63,329.63],[174.61,220,261.63],[261.63,329.63,392],[196,246.94,293.66]]
bar=beat*4
for b in range(int(T/bar)+2):
    ch=chords[b%4]; s=int(b*bar*SR); n=int(bar*SR*1.1); tt=np.arange(n)/SR
    pad=sum(np.sin(2*np.pi*f*tt)+0.3*np.sin(2*np.pi*f*2*tt+0.5) for f in ch)
    pad*=np.minimum(1,tt/0.6)*np.minimum(1,np.maximum(0,(bar*1.1-tt)/0.5))*0.035
    j=min(N,s+n)
    if s<N: music[s:j]+=pad[:j-s]
    for q in range(8):  # eighth-note pluck arpeggio
        f=ch[q%3]*2; s2=int((b*bar+q*beat/2)*SR); n2=int(SR*0.4); tt2=np.arange(n2)/SR
        pl=np.sin(2*np.pi*f*tt2)*np.exp(-tt2/0.12)*0.03
        j=min(N,s2+n2); 
        if s2<N: music[s2:j]+=pl[:j-s2]
    # soft kick on beats 1 and 3
    for q in (0,2):
        s3=int((b*bar+q*beat)*SR); n3=int(SR*0.25); tt3=np.arange(n3)/SR
        k=np.sin(2*np.pi*np.cumsum(np.linspace(120,45,n3))/SR)*np.exp(-tt3/0.09)*0.12
        j=min(N,s3+n3)
        if s3<N: music[s3:j]+=k[:j-s3]
fade=np.minimum(1,np.minimum(t/1.0,(T+0.5-t)/1.5)); music*=fade
mix=out+music
mix=np.tanh(mix*1.2)/np.tanh(1.2)*0.9
st=np.stack([mix,mix],1)
w=wave.open(sys.argv[2],'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
w.writeframes((np.clip(st,-1,1)*32000).astype('<i2').tobytes()); w.close(); print('ok',np.abs(mix).max())
