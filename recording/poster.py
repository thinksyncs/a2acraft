import sys,subprocess,json,math,hashlib,bisect,os,functools
from PIL import Image,ImageFont,ImageDraw,ImageOps,ImageFilter
from pathlib import Path
from imageio_ffmpeg import get_ffmpeg_exe
title,lang=sys.argv[1:3]
short=title=="short"
ja=lang=="ja"
film=f"a2acraft-{lang}-moon"+('' if short else '-tour')
book=('shelf','locker','open','page')
F=Path('frames')
D=Path('deliver')
D.mkdir(exist_ok=True)
W,H,top=1440,810,654
fps=24
def fontfile(*patterns):
    for pat in patterns:
        for folder in [Path('/System/Library/Fonts'),Path('/System/Library/Fonts/Supplemental')]:
            hits=list(folder.glob(pat))
            if hits:return str(hits[0])
    raise RuntimeError(patterns)
gothic=fontfile('* W6.ttc','* W5.ttc','Hiragino Sans GB.ttc')
latin=fontfile('Arial Bold.ttf','HelveticaNeue.ttc')
serif=fontfile('Georgia Bold.ttf','Times New Roman Bold.ttf')
print('FONTS',gothic,latin,serif,flush=True)
@functools.lru_cache(maxsize=30)
def font(size,role='text'):
    return ImageFont.truetype(gothic if ja and role!='brand' else serif if role=='brand' else latin,size)
gold='#f4cf8a'
cream='#fffaea'
ink='#0a1826'
tr=lambda a,b:a if ja else b
def middle(d,xy,text,f,fill=cream,align='center'):
    x,y=xy
    l,t,r,b=d.textbbox((0,0),text,font=f)
    start=round(x-(r+l)/2 if align=='center' else x-r if align=='right' else x-l)
    d.text((start,round(y-(t+b)/2)),text,font=f,fill=fill)
    return start+r
def poster():
    # The three covers are the actual book selector from the working prototype.
    pic=Image.open(Path('library')/f'{lang}-shelf-0.jpg').convert('RGB')
    print('ORIGINAL',lang,pic.size)
    out=Image.new('RGB',(W,H),ink)
    out.paste(pic.crop((0,192,pic.width,450)).resize((W,363),Image.Resampling.LANCZOS),(0,243))
    d=ImageDraw.Draw(out)
    middle(d,(720,63),'A2ACraft',font(43,'brand'),gold)
    middle(d,(720,165),tr('夜の駅に、図書館を。','A library at the station, after dark.'),font(74 if ja else 68),cream)
    middle(d,(720,672),tr('二人の会話と、三人目の住民から生まれた「月夜文庫」','Two chats, a third villager and the idea for Moonlit Library'),font(36),'#dfecf2')
    middle(d,(720,754),tr('物語を観る  01:00     /     操作をたどる  01:50','Watch the story  01:00     /     Follow the steps  01:50'),font(26),gold)
    out.save(D/f'poster-{lang}-moon.jpg',quality=95,subsampling=0)

poster()
import base64
file=D/f'poster-{lang}-moon.jpg'
raw=file.read_bytes()
s=base64.b64encode(raw).decode()
print('POSTER',lang,len(raw),hashlib.sha256(raw).hexdigest(),hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest())
for i in range(0,len(s),24576): print("PIECE",lang,i,s[i:i+24576])