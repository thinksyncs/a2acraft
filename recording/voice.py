from pathlib import Path
import sys,json,os,wave,numpy as np
sys.path.insert(0,str(Path("synth").resolve()))
lang=sys.argv[1]
# All spoken cues are original to this A2ACraft trailer.
if lang=="ja":
 from voicevox_core.blocking import Onnxruntime,OpenJtalk,Synthesizer,VoiceModelFile
 engine=Synthesizer(Onnxruntime.load_once(filename=str(next(Path('.').glob('voicevox*/lib/*.dylib')).resolve())),OpenJtalk("open_jtalk_dic_utf_8-1.11"),acceleration_mode="CPU",cpu_num_threads=3)
 with VoiceModelFile.open("0.vvm") as model:engine.load_voice_model(model)
 def make(t,path):
  q=engine.create_audio_query(t,2)
  q.speed_scale=1.04;q.pitch_scale=0.025;q.intonation_scale=1.18;q.pre_phoneme_length=0.045;q.post_phoneme_length=0.055
  path.write_bytes(engine.synthesis(q,2))
else:
 from kokoro_onnx import Kokoro
 k=Kokoro("kokoro-v1.0.onnx","voices-v1.0.bin")
 def make(t,path):
  import re
  pronunciation={"A2ACraft":"ˈeɪ tˈuː ˈeɪ kɹˈæft","Aoba":"ɑːˈoʊbɑː"}
  if any(w in t for w in pronunciation):
   ph=" ".join(pronunciation[w] if w in pronunciation else k.tokenizer.phonemize(w.strip()) for w in re.split("(A2ACraft|Aoba)",t) if w.strip())
   print("SPOKEN",ph,flush=True)
   a,r=k.create(ph,voice="af_heart",speed=1.01,lang="en-us",is_phonemes=True)
  else:a,r=k.create(t,voice="af_heart",speed=1.015,lang="en-us")
  with wave.open(str(path),"wb") as w:
   w.setnchannels(1);w.setsampwidth(2);w.setframerate(r)
   w.writeframes((np.clip(a,-1,1)*32766).astype('<i2').tobytes())

Path("audio").mkdir(exist_ok=True)
title=sys.argv[2]
for title,cues in [(title,json.loads(Path("recording/script.json").read_text())[title])]:
 for j,(start,ja,en) in enumerate(cues[:-1]):
  end=cues[j+1][0]
  words=ja if lang=="ja" else en
  words=words.replace("NAME",json.loads(Path(f'frames/{lang}-name.json').read_text())['name'])
  if lang=="ja":words=words.replace("A2ACraft","エーツーエークラフト")
  if lang=="ja":words=words.replace('Codex','コーデックス').replace('11時半','じゅういちじはん').replace('3番','さんばん').replace('青葉駅','あおばえき').replace('月夜文庫','つきよぶんこ').replace('一棟','いっとう')
  else:words=words.replace("Yui","Yoo-ee")
  path=Path('audio')/f"{title}-{lang}-{j}.wav"
  make(words,path)
  with wave.open(str(path)) as w:dur=w.getnframes()/w.getframerate()
  print("LINE",title,lang,j,round(dur,2),round(dur/(end-start-.45),2),flush=True)
