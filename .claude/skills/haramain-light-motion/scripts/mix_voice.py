import json,sys,wave,numpy as np,subprocess
sys.argv=[sys.argv[0],'events.json','x.wav']
import os
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'sfx.py')).read().split('# music bed')[0])
tm=json.load(open('voice/timing.json')); starts=np.cumsum([0]+tm['real'][:-1])
voice=np.zeros(N)
for i,s0 in enumerate(starts):
    w=wave.open(f'voice/v{i+1}.wav'); a=np.frombuffer(w.readframes(w.getnframes()),'<i2')/32768.
    st=int((s0+0.25)*SR); j=min(N,st+len(a)); voice[st:j]+=a[:j-st]
voice*=0.95/np.abs(voice).max()
mix=voice+out*0.45
mix=np.clip(mix,-1,1)
st=np.stack([mix,mix],1); w=wave.open('voice_mix.wav','wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
w.writeframes((st*32000).astype('<i2').tobytes()); w.close(); print('ok',T)
