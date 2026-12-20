import os
import json,sys,wave,numpy as np,subprocess,os
sys.argv=[sys.argv[0],'events.json','x.wav']
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'sfx.py')).read().split('# music bed')[0])
raw=subprocess.check_output(['ffmpeg','-loglevel','error','-i','voice/user.mp3','-f','s16le','-ac','1','-ar',str(SR),'-'])
v=np.frombuffer(raw,'<i2')/32768.; voice=np.zeros(N); n=min(N,len(v)); voice[:n]=v[:n]
voice*=0.95/np.abs(voice).max()
mix=np.clip(voice+out*0.4,-1,1); st=np.stack([mix,mix],1)
w=wave.open('voice_mix.wav','wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st*32000).astype('<i2').tobytes()); w.close(); print('ok',T,len(v)/SR)
