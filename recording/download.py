from pathlib import Path
import subprocess,json,hashlib,tarfile
from concurrent.futures import ThreadPoolExecutor
curl=['/usr/bin/curl','-q','-fsSL','--proto','=https','--proto-redir','=https','--retry','2','--max-time','230']
items=[
('VOICEVOX/voicevox_core','0.17.1','voicevox_core-0.17.1-cp310-abi3-macosx_11_0_arm64.whl'),
('VOICEVOX/voicevox_vvm','0.17.1','0.vvm'),
('VOICEVOX/onnxruntime-builder','voicevox_onnxruntime-1.17.3','voicevox_onnxruntime-osx-arm64-1.17.3.tgz'),
('r9y9/open_jtalk','v1.11.1','open_jtalk_dic_utf_8-1.11.tar.gz'),
('thewh1teagle/kokoro-onnx','model-files-v1.1','kokoro-v1.0.onnx'),
('thewh1teagle/kokoro-onnx','model-files-v1.1','voices-v1.0.bin')]
known={"voicevox_core-0.17.1-cp310-abi3-macosx_11_0_arm64.whl":"1c3a1c01aa41e560f704c4888d3fb93bf1ee1393cc5ee8417e2a6bd8ca26e2ef","0.vvm":"ecd35374d4182cd883cba5040376f7f888cc6ba248b1c2f4cea07cdb34bb1318","voicevox_onnxruntime-osx-arm64-1.17.3.tgz":"96d7ea1928a0a15485492d37621387df50f40a792e2a6817d4df73ecd18571f2","open_jtalk_dic_utf_8-1.11.tar.gz":"fe6ba0e43542cef98339abdffd903e062008ea170b04e7e2a35da805902f382a","kokoro-v1.0.onnx":"beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a","voices-v1.0.bin":"bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"}
def fetch(item):
 repo,tag,name=item
 target=Path(name)
 if not target.exists():
  subprocess.run(curl+['-o',name,f'https://github.com/{repo}/releases/download/{tag}/{name}'],check=True)
 assert hashlib.sha256(target.read_bytes()).hexdigest()==known[name]
 print(name,'checksum ok',flush=True)
 if name.endswith(('.tgz','.tar.gz')):
  with tarfile.open(name) as tar:
   for f in tar.getmembers():
    if f.isfile() and ('.dylib' in f.name or 'open_jtalk_dic_utf_8-1.11/' in f.name):tar.extract(f,filter='data')
with ThreadPoolExecutor(3) as pool:list(pool.map(fetch,items))
