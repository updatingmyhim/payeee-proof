import json,re
vo=json.load(open("vo.json")); dur=json.load(open("vo_dur.json"))
def disp(t): return t.replace("Payee Proof","PayeeProof").replace("Core Chain","QoreChain").replace(" core"," QOR").replace("M L D S A","ML-DSA")
LEAD={"s01":1.0,"s04":1.6,"s14":1.2}; TAIL={"s14":4.2,"s03":0.6,"s11":0.5}
t=0.0; scenes=[]
for sid,text in vo:
    lead=LEAD.get(sid,0.45); d=dur[sid]; tail=TAIL.get(sid,0.4)
    scenes.append(dict(id=sid,start=round(t,3),vo=round(t+lead,3),vodur=round(d,3),dur=round(lead+d+tail,3),text=disp(text)))
    t+=lead+d+tail
# word timings
for s in scenes:
    words=s["text"].split(" "); w=[len(x)+ (6 if re.search(r"[.,]$",x) else 0)+2 for x in words]
    tot=sum(w); acc=0; ts=[]
    for x in w: ts.append(round(s["vo"]+s["vodur"]*acc/tot,3)); acc+=x
    s["words"]=words; s["wt"]=ts
json.dump(scenes,open("timeline.json","w"),indent=1)
open("timeline.js","w").write("window.TL="+json.dumps(scenes)+";window.TOTAL="+str(round(t,3))+";")
print("total",round(t,2))
for s in scenes: print(s["id"],s["start"],s["dur"])
