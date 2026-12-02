import json, soundfile as sf, numpy as np
from kokoro_onnx import Kokoro
k=Kokoro("../tts/kokoro-v1.0.onnx","../tts/voices-v1.0.bin")
out={}
for sid,text in json.load(open("vo.json")):
    s,sr=k.create(text,voice="af_heart",speed=0.98,lang="en-us")
    s=np.asarray(s,dtype=np.float32)
    # trim silence
    idx=np.where(np.abs(s)>0.01)[0]; s=s[max(0,idx[0]-400):idx[-1]+2400]
    sf.write(f"vo_{sid}.wav",s,sr); out[sid]=len(s)/sr; print(sid,round(len(s)/sr,2))
json.dump(out,open("vo_dur.json","w"))
print("total",sum(out.values()))
