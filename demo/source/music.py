import json,numpy as np,soundfile as sf
SR=48000;TL=json.load(open('timeline.json'));T=TL[-1]['start']+TL[-1]['dur'];N=int(T*SR)+SR
t=np.arange(N)/SR;rng=np.random.default_rng(3)
S={s['id']:s for s in TL}
def W(sid,sub,n=0):
    s=S[sid];c=0
    for w,ti in zip(s['words'],s['wt']):
        if ''.join(ch for ch in w.lower() if ch.isalnum() or ch in '-').startswith(sub):
            if c==n: return ti
            c+=1
    raise Exception(sid+sub)
def env_seg(a,b,fa=1.5,fb=1.5):
    e=np.clip((t-a)/fa,0,1)*np.clip((b-t)/fb,0,1);return e*e*(3-2*e)
def lp(x,a): # one-pole lowpass
    from scipy.signal import lfilter
    return lfilter([1-a],[1,-a],x)
midi=lambda m:440*2**((m-69)/12)
# chords (Dm9, Bbmaj7, F/A, Csus2) 
CH=[[38,50,53,57,64],[34,46,50,53,57],[33,45,48,53,60],[36,48,50,55,62]]
bar=8.0
pad=np.zeros(N)
for i in range(int(T/bar)+2):
    a=i*bar;ch=CH[i%4];seg=(t>=a-2)&(t<a+bar+2);tt=t[seg]-a
    e=np.clip((tt+2)/3,0,1)*np.clip((bar+2-tt)/3,0,1)
    for m in ch:
        f=midi(m+12)
        for d in (-0.08,0.0,0.09):
            ff=f*2**(d/12)
            ph=rng.random()*6.28
            pad[seg]+=e*(np.sin(2*np.pi*ff*tt+ph)+0.35*np.sin(4*np.pi*ff*tt+ph)+0.12*np.sin(6*np.pi*ff*tt+ph))/len(ch)
pad*= (0.75+0.25*np.sin(2*np.pi*0.11*t))
# sub drone D
drone=0.6*np.sin(2*np.pi*midi(26)*t)+0.25*np.sin(2*np.pi*midi(38)*t)
# section levels
s=lambda k:S[k]['start']
padlev=0.25*env_seg(0,s('s04'),2,1)+0.55*env_seg(s('s04'),s('s10'),1,1.5)+0.30*env_seg(s('s10'),s('s12'),1,1.5)+0.6*env_seg(s('s12'),T,1.5,4)
dronelev=0.35*env_seg(0,s('s04'),3,.5)+0.5*env_seg(s('s10'),s('s12'),1.5,1.5)+0.15*env_seg(s('s04'),s('s10'),2,2)
mus=pad*padlev+drone*dronelev
# pulse kick @96bpm in s05..s09, s12..s13
bpm=96;beat=60/bpm
kick=np.zeros(N);arp=np.zeros(N)
def add(buf,at,sig,g=1.0):
    i=int(at*SR);n=min(len(sig),N-i)
    if n>0 and i>=0: buf[i:i+n]+=g*sig[:n]
kt=np.arange(int(.5*SR))/SR
K=np.sin(2*np.pi*(45*kt+60*(1-np.exp(-kt*35))/35))*np.exp(-kt*9)
pk=np.arange(int(.9*SR))/SR
def pluck(f):return (np.sin(2*np.pi*f*pk)+.3*np.sin(4*np.pi*f*pk)+.1*np.sin(6*np.pi*f*pk))*np.exp(-pk*5.5)*np.clip(pk/0.004,0,1)
for (a,b,g) in [(s('s05'),s('s10'),1.0),(s('s12'),s('s14'),1.15)]:
    x=a;k=0
    while x<b-0.3:
        add(kick,x,K,0.55*g if k%4==0 else 0.35*g)
        x+=beat;k+=1
    x=a;k=0
    while x<b-0.3:
        bi=int(x/bar)%4;ch=CH[bi];seq=[ch[2],ch[3],ch[4],ch[3]]
        add(arp,x,pluck(midi(seq[k%4]+24)),0.07*g*(0.8+0.2*((k%8)==0)))
        x+=beat/2;k+=1
# fx: whoosh per scene change
fx=np.zeros(N)
def whoosh(at,dur=1.2,g=.25):
    n=int(dur*SR);nz=rng.standard_normal(n);x=np.linspace(0,1,n)
    e=(x**2)*(1-x)**0.6*4;out=lp(nz,0.97-0.12*x.mean())*e;add(fx,at-dur*0.75,out/np.abs(out).max(),g)
for sc in TL[1:]: whoosh(sc['start'],1.1,.18)
def boom(at,g=1.0):
    n=int(3.5*SR);x=np.arange(n)/SR
    sig=np.sin(2*np.pi*(32*x+40*(1-np.exp(-x*6))/6))*np.exp(-x*1.6)+0.4*lp(rng.standard_normal(n),0.9)*np.exp(-x*5)
    add(fx,at,sig,0.9*g)
def riser(at,dur=3.0,g=.3):
    n=int(dur*SR);x=np.linspace(0,1,n);nz=lp(rng.standard_normal(n),0.6)
    sig=nz*x**3+0.5*np.sin(2*np.pi*np.cumsum(200+1200*x**2)/SR)*x**3;add(fx,at-dur,sig/np.abs(sig).max(),g)
riser(s('s04')+.15,3.2,.28);boom(s('s04')+.15,1.0)
riser(s('s14')+.1,3.0,.25);boom(s('s14')+.1,1.1)
boom(s('s01')+.9,.5)
def blip(at,f=1320,g=.18):
    n=int(.25*SR);x=np.arange(n)/SR;add(fx,at,(np.sin(2*np.pi*f*x)+.4*np.sin(2*np.pi*f*2*x))*np.exp(-x*28),g)
for i,k in enumerate(['signature','byte','payee','amount','quoted','milestone','due']): blip(W('s07',k),1180+i*90)
blip(W('s07','seven',1),1760,.22);blip(W('s07','seven',1)+.09,2350,.16)
# stamp
def thud(at,g=.8):
    n=int(1.2*SR);x=np.arange(n)/SR;add(fx,at,(np.sin(2*np.pi*(55*x+80*(1-np.exp(-x*20))/20))*np.exp(-x*7)+0.5*lp(rng.standard_normal(n),.5)*np.exp(-x*30)),g)
thud(W('s11','holds'),.9);thud(W('s03','change'),.5);thud(W('s10','payout'),.45)
blip(W('s09','pays'),1568,.2);blip(W('s09','pays')+.1,2093,.15)
# tension shimmer s10-s11 (minor second)
sh=(np.sin(2*np.pi*midi(74)*t)+np.sin(2*np.pi*midi(75)*t))*0.05*env_seg(s('s10'),s('s12'),2,1.5)*(0.6+0.4*np.sin(2*np.pi*.5*t))
mus=mus+kick+arp+sh
# VO
vo=np.zeros(N)
for sc in TL:
    x,sr=sf.read(f"vo_{sc['id']}.wav")
    if sr!=SR:
        from scipy.signal import resample_poly
        x=resample_poly(x,SR,sr)
    add(vo,sc['vo'],x,1.0)
# duck music under VO
from scipy.ndimage import uniform_filter1d
act=uniform_filter1d((np.abs(vo)>0.01).astype(float),int(0.35*SR))
act=np.clip(act*3,0,1);act=uniform_filter1d(act,int(.25*SR))
duck=1-0.55*act
mus=lp(mus,0.15)*duck*0.55
fx=fx*(1-0.3*act)*0.6
# fade end
end=np.clip((T-t)/3.0,0,1);start=np.clip(t/0.6,0,1)
mix_m=(mus+fx)*end*start
L=mix_m+vo*0.95;R=mix_m*0.98+vo*0.95
# subtle stereo width for pad
st=np.stack([L,R],1)[:int(T*SR)]
st/=np.abs(st).max()/0.9
sf.write('mix.wav',st,SR,subtype='PCM_24');sf.write('music_only.wav',np.stack([mix_m,mix_m],1)[:int(T*SR)]/np.abs(mix_m).max()*0.8,SR)
print('ok',T)
