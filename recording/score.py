from pathlib import Path
import numpy as np, math, wave
F=48000
import sys
title=sys.argv[1]
short=title=='short'
seconds=60 if short else 110
mix=np.zeros((round(F*seconds),2))
r=np.random.default_rng(41338)
tau=math.tau
pitch=lambda midi:440*2**((midi-69)/12)
def place(start,sig,pan=0,dry=0.8):
    i=int(start*F)
    if i>=len(mix):return
    a=sig[:len(mix)-i]*dry
    mix[i:i+len(a),0]+=a*math.sqrt(1-pan)
    mix[i:i+len(a),1]+=a*math.sqrt(1+pan)
def line(length):
    return np.arange(round(length*F))/F
def pluck(start,midi,a=.12,pan=0,length=2,hammer=False):
    t=line(length); f=pitch(midi)
    sig=0
    for i,g in enumerate([1,.35,.21,.07,.034,.017] if not hammer else [1,.28,.08,.02]):
        p=i+1
        freq=f*(p if not hammer else [1,2.01,3.997,6.027][i])*(1+i*i*.00028)
        sig+=g*np.sin(tau*freq*t+0.3*i+0.015*np.sin(35*t))*np.exp(-t*(5+2*i)/length)
    sig*=a*(1-np.exp(-t*(260 if not hammer else 125)))*np.minimum(1,(length-t)*25)
    place(start,sig,pan)
    place(start+.029,sig,-pan,.125)
def viola(start,midi,a,length,pan):
    t=line(length); f=pitch(midi)
    vib=.024*np.sin(tau*4.8*t)*np.minimum(t*2,1)
    z=tau*f*t+vib
    sig=np.sin(z)+.22*np.sin(z*2+.7)+.094*np.sin(3*z)+.032*np.sin(4*z+.3)
    sig*=.65+.35*np.sin(t*1.54+1.)
    sig+=.57*np.sin(z*1.0031+1.)
    place(start,a*sig*np.minimum(1,t/.27)*np.clip((length-t)/.46,0,1),pan)
def wind(start,length,a,pan=0):
    t=line(length)
    raw=r.normal(size=len(t))
    z=np.cumsum(raw)
    low=z-np.roll(z,130)
    z=low-np.roll(low,60)
    z=np.convolve(z,np.ones(26)/26,mode='same')
    place(start,z*np.sin(np.pi*t/length)**2*a/10,pan)
def beat(start,gain):
    t=line(.45)
    place(start,gain*np.sin(tau*(78*t-1.75*np.exp(-t*38)))*np.exp(-10*t)*np.minimum(1,490*t))
def tick(start,pan=0):
    t=line(.09)
    place(start,(.15*r.normal(size=len(t))+.5*np.sin(6400*t)+.2*np.sin(11710*t))*np.exp(-87*t)*.12,pan)
# D major, in 4/4 at 100 bpm. Plucked strings, bowed response, little glass bells.
chords=[(38,50,57,62,66),(35,50,54,59,62),(31,47,55,59,62),(33,52,57,61,64),
(35,50,54,59,66),(31,50,55,59,62),(38,50,57,62,66),(33,52,57,62,64),
(31,50,55,59,62),(35,50,54,59,62),(33,52,57,61,64),(38,50,57,62,66),
(35,50,54,59,62),(31,47,55,59,62),(33,49,52,57,64),(38,50,57,62,66),(38,50,57,62,66)]
mel=[[74,None,69,71],[73,74,78,None],[76,None,74,71],[69,71,73,None],[74,None,69,None],[79,None,78,76],[74,69,66,None],[69,None,71,73],[74,None,71,None],[66,69,74,None],[76,73,71,69],[74,None,76,78],[78,76,74,71],[71,74,79,None],[76,None,73,69],[74,78,81,None],[86,None,None,None]]

# Night train rhythm. Shift the melody between bells and lower pizzicato. 
steps=([4,5,6,7,0,1,2,3,8,9,10,11,4,5,6,7,8,9,10,11,12,13,14,15,16] if short else
 [4,5,6,7,8,9,10,11,0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,0,1,2,3,4,5,6,7,8,9,10,11,4,5,6,7,0,12,13,14,15,16])
for i,step in enumerate(steps):
    c=chords[step]
    start=i*seconds/len(steps)
    for j,n in enumerate(c):
        viola(start,n,[.040,.019,.018,.017,.015][j],2.91,(j-2)*.26)
    for k,idx in enumerate([1,3,2,4,3,1,4,3]):
        if step==16 and k>1:break
        if i<2 and k%2:continue
        pluck(start+k*.3+(k%2)*.013,c[idx],.069 if k%2==0 else .038,(-1)**k*.48,1.65)
    if i%4!=2 or i>=len(steps)-5:
        for j,n in enumerate(mel[step]):
            if n:
                pluck(start+j*.60+.016,n,.078 if j==0 else .05,.13,2.35,True)
                pluck(start+j*.60+.037,n-12,.047,-.36,1.9)
    if 2<i<len(steps)-4:
        beat(start,.112)
        beat(start+1.2,.071)
        wind(start+.6,.085,.021,.33)
        wind(start+1.8,.085,.016,-.34)
birth=22.5 if short else 37
door=54.35 if short else 102.35
for t in [birth,door,door+1.35]:
    wind(t-.47,.73,.041,-.15)
for t in ([9.45,13.95,18.45,22.43,25.63,40.43,52.44] if short else [17.93,23.43,28.93,33.93,40.93,45.93,67.72,73.93,78.43,97.93]):
    tick(t)
for start,ns in [(0,[69,74]),(birth,[79,83,86]),(door,[73,76,81]),(door+1.35,[78,81,86])]:
    for i,n in enumerate(ns):
        pluck(start+i*.104,n,.100,i*.25-.23,2.55,True)
# the locker latch
tick(door,.37);tick(door+.087,.28);beat(door+.047,.124)
# Decorrelated stereo room reflections and a gentle tail.
main=mix.copy()
for i in range(13):
    delay=.038+i*.07+r.uniform(0,.012)
    n=round(delay*F)
    mix[n:]+=main[:-n,::(-1 if i%2 else 1)]*np.exp(-delay*3.6)*.103
mix=np.tanh(mix*1.79)
t=line(seconds)
mix*=np.minimum(1,t/.045)[:,None]*np.clip((seconds-t)/1.72,0,1)[:,None]**1.35
mix*=.87/np.max(abs(mix))
print('peak',np.max(abs(mix)), 'rms',np.sqrt(np.mean(mix**2)))
with wave.open('theme-'+title+'.wav','wb') as f:
    f.setnchannels(2);f.setsampwidth(2);f.setframerate(F)
    f.writeframes((mix*32766).astype('<i2').tobytes())
