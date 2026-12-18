import sys,numpy as np,wave,math,json,subprocess
from pathlib import Path
sys.path.insert(0,str(Path('synth').resolve()))
from scipy.signal import butter,sosfilt,resample_poly
def read(path):
 with wave.open(str(path),'rb') as w:
  x=np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).astype('float64')/32768
  return resample_poly(x.reshape((-1,w.getnchannels())),48000//math.gcd(48000,w.getframerate()),w.getframerate()//math.gcd(48000,w.getframerate()),axis=0)
def db(x):return 10**(x/20)
def rms(x):return np.sqrt(np.mean(x*x))
def stamp(t):
 m=round(t*1000);return f"00:{m//60000:02d}:{(m//1000)%60:02d}.{m%1000:03d}"
def fade(p):
 p=p.clip(0,1);return p*p*(3-2*p)

from imageio_ffmpeg import get_ffmpeg_exe
title=sys.argv[1]
music=read('theme-'+title+'.wav')
music=music/rms(music)*db(-26.0)
fs=48000
cues=json.loads(Path('recording/script.json').read_text())[title]
for lang in ('ja','en'):
 out=np.zeros_like(music)
 t=np.arange(len(out))/fs
 duck=t*0
 for j,(at,ja,en) in enumerate(cues[:-1]):
  path=Path('audio')/f"{title}-{lang}-{j}.wav"
  start=at+.23
  end=cues[j+1][0]-.22
  x=read(path)[:,0]
  ratio=len(x)/fs/(end-start)
  if ratio>1:
   print('FIT',lang,title,j,round(ratio,3))
   x=np.frombuffer(subprocess.check_output([get_ffmpeg_exe(),'-loglevel','error','-i',str(path),'-af',f'atempo={ratio*1.019:.5f}','-ac','1','-ar','48000','-f','f32le','-']),dtype='<f4').astype('float64')
  start+=min(.29,max(0,(end-start-len(x)/fs)*.22))
  x=sosfilt(butter(2,83,'high',fs=fs,output='sos'),x)
  # Gentle compression and a light presence boost for laptop speakers.
  x+=sosfilt(butter(2,[1750,4000],'band',fs=fs,output='sos'),x)*.135
  x=x*db(-19.8)/rms(x)
  x=np.tanh(x*2.0)/2.0
  x*=db(-18.95)/rms(x)
  x[:400]*=np.linspace(0,1,400);x[-720:]*=np.linspace(1,0,720)
  n=round(start*fs);stop=n+len(x);last=stop/fs
  assert last<=end+.06,(j,last,end)
  out[n:stop]+=x[:,None]
  a=round((start-.23)*fs);b=min(len(out),stop+round(.39*fs))
  duck[a:b]=np.maximum(duck[a:b],fade((t[a:b]-(start-.23))/.24)*fade((last+.39-t[a:b])/.4))
 out+=music*db(-6.7*duck[:,None])
 # Soft limit brief transients, keeping the stereo score and mono voice centered.
 out=np.tanh(out*1.35)*.92
 with wave.open('mix-'+title+'-'+lang+'.wav','wb') as w:
  w.setnchannels(2);w.setsampwidth(2);w.setframerate(fs)
  w.writeframes((out*32767).astype('<i2').tobytes())
 print(lang,title,'peak',np.max(abs(out)),'RMS',20*np.log10(rms(out)))