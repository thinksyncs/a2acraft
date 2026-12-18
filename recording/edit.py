import sys,subprocess,json,math,hashlib,bisect,os,functools
from PIL import Image,ImageFont,ImageDraw,ImageOps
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
name=json.loads((F/f"{lang}-name.json").read_text())["name"]
ff=get_ffmpeg_exe()
cues=json.loads(Path('recording/script.json').read_text())[title]
length=cues[-1][0]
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
def wrap(s,f,w):
    width=lambda t:f.getlength(t)
    if width(s)<w:return [s]
    options=[]
    for k in range(1,len(s)):
        if ja:
            if s[k] in '、。？！・」…でのはがをにとっゅ' or s[k-1] in '「' or s[k-1:k+1].isascii():continue
            bonus=290 if s[k-1] in '。？！、' else 55 if s[k-1] in 'がはでのにを' else 0
        else:
            if s[k]!=' ':continue
            bonus=300 if s[k-1] in '.?!,' else 0
        a,b=s[:k].strip(),s[k:].strip()
        x,y=width(a),width(b)
        if x<=w and y<=w:options.append((abs(x-y)-bonus,[a,b]))
    return min(options)[1] if options else []
@functools.lru_cache(maxsize=48)
def caption(j,tag,src):
    line=cues[j][1 if ja else 2].replace('NAME',name)
    panel=Image.new("RGB",(W,H-top),ink);d=ImageDraw.Draw(panel)
    d.line((0,0,W,0),fill='#746141',width=2)
    x=middle(d,(42,31),'A2ACraft',font(25,'brand'),gold,'left')
    d.line((x+21,19,x+21,43),fill='#796948',width=2)
    l=middle(d,(x+45,31),tag,font(23),gold,'left')
    assert l+30<W-44-font(21).getlength(src),(tag,src)
    middle(d,(W-42,31),src,font(21),'#bdd2dc','right')
    for sz in range(40 if ja else 42,29,-1):
        f=font(sz)
        lines=wrap(line,f,W-88)
        if lines:break
    assert lines,line
    for i,s in enumerate(lines):
        middle(d,(W/2,100+(i-(len(lines)-1)*.5)*48),s,f)
    return panel
def smooth(q):
    q=max(0,min(1,q))
    return q*q*(3-2*q)
@functools.lru_cache(maxsize=4)
def source(shot,n):
    folder=Path('library') if shot in book else F
    p=folder/f'{lang}-{shot}-{n}.jpg'
    with Image.open(p) as im:return im.convert('RGB')
@functools.lru_cache(maxsize=None)
def meta(shot):
    folder=Path('library') if shot in book else F
    return json.loads((folder/f'{lang}-{shot}.json').read_text())
def sample(s,t0,t1,t,start,end,click=False,offset=0):
    data=meta(s)
    times=data['times']
    progress=smooth((t-t0)/(t1-t0))
    pos=round(offset+min(1000,(times[-1]-offset+75)/(t1-t0))*(t-t0))
    n=max(0,bisect.bisect_right(times,pos)-1)
    pic=source(s,n)
    x,y,wide=[u+(v-u)*progress for u,v in zip(start,end or start)]
    wide=min(pic.width,wide)
    high=top*wide/W
    l=min(pic.width-wide,max(0,x-wide/2))
    a=min(pic.height-high,max(0,y-high/2))
    frame=pic.resize((W,top),Image.Resampling.BICUBIC,box=(l,a,min(pic.width,l+wide),min(pic.height,a+high)))
    if click and t1-t<.84 and 'point' in data:
        b=data['point'];at=1-(t1-t)/.84
        cx=(b['x']+b['width']*(.79 if b['width']>130 else .5)-l)*W/wide
        cy=(b['y']+b['height']*.56-a)*W/wide
        sz=31-15*math.sin(math.pi*at)
        ov=ImageDraw.Draw(frame,'RGBA')
        alpha=round(235*min(1,at*7))
        ov.ellipse((cx-sz-2,cy-sz-2,cx+sz+2,cy+sz+2),outline=(0,0,0,round(alpha*.67)),width=7)
        ov.ellipse((cx-sz,cy-sz,cx+sz,cy+sz),outline=(255,213,121,alpha),width=4)
        ov.ellipse((cx-6,cy-6,cx+6,cy+6),fill=(255,225,167,alpha))
    return frame
titles={
'opening':tr('青葉駅     23:30','Aoba Station     11:30 pm'),
'world':tr('二人の住民','Two villagers'),
'yui':tr('ユイ    /    帰り道','Yui    /    After work'),
'ren':tr('レン    /    駅のロッカー','Ren    /    Station lockers'),
'pair':tr('ユイとレンの対話','Yui meets Ren'),
'new':tr('三人目の住民    /    ','A third villager    /    ')+name,
'idea':tr('私のひらめき','My idea'),
'king':tr('作業の許可','Work permission'),
'share':tr('共有する会話を確認','Check the chat before sharing'),
'ask':name+tr('の会話    /    月夜文庫を依頼','’s chat    /    Moonlit Library'),
'plan':name+tr('    /    進行中','    /    In progress'),
'house':name+tr('    /    1棟が完成','    /    One building complete'),
'shelf':tr('閉館前    /    本を予約','Before closing    /    Reserve a book'),
'locker':tr('青葉駅    /    23:30','Aoba Station    /    11:30 pm'),
'page':tr('星を運ぶ列車    /    あなたも動画の下から','The Star Train    /    Try it below the video')}
station=(544,271,1088)
shelf=(544,308,1088)
endstation=(635,337,904)
last=(544,384,1088)
town=(550,454,1088)
new=(306,162,507)
child=(545,169,768)
plan=(572,367,589)
shots=[
(0,'locker','opening',station,(598,305,973)),
(6,'village','world',town,(525,461,918)),
(11.5,'yui','yui',(551,199,913),(655,135,621)),
(15.5,'ren','ren',(563,191,831),(690,137,535)),
(20.5,'pair','pair',(526,503,748),(414,531,510)),
(22.75,'settings','pair',(540,156,768),(531,155,713),True),
(25,'birth','new',new,(288,145,464),True),
(26.5,'arrival','new',(577,452,540),(580,450,434)),
(28,'child','new',child,(545,178,726)),
(33,'parents','idea',(255,345,509),(239,368,457)),
(37.5,'ask','ask',(544,499,1088),None,True),
(42.5,'working','plan',(675,190,560),(636,174,408)),
(44.3,'plan','plan',plan,None),
(46,'build','house',plan,None),
(47.5,'house','house',plan,(572,372,519)),
(50,'shelf','shelf',shelf,None,True),
(54,'locker','locker',station,endstation,True),
(55.4,'open','locker',endstation,(833,364,509)),
(56.8,'page','page',last,(618,359,932))] if short else [
(0,'locker','opening',station,(595,300,986)),
(6,'shelf','shelf',shelf,(465,276,919)),
(12,'village','world',town,(518,468,896)),
(18,'yui','yui',(525,190,954),(659,134,591)),
(25,'ren','ren',(541,186,865),(713,135,476)),
(32,'pair','pair',(528,501,775),(402,528,496)),
(34.5,'settings','pair',(534,163,775),(530,155,716),True),
(37,'birth','new',(429,262,850),new),
(41,'birth','new',new,(300,146,478),True,1200),
(44,'flight','new',(563,435,989),(577,445,578)),
(47.1,'arrival','new',(577,445,578),(580,447,470)),
(49,'child','new',child,(545,171,726)),
(53.35,'parents','new',(255,345,509),(238,365,467)),
(56,'child','idea',(543,203,742),(536,219,721)),
(62,'king','king',(540,267,830),(540,467,850),True),
(67,'ask','ask',(544,491,1088),(544,546,1088),True),
(74,'share','share',(544,342,837),(544,342,745),True),
(78.5,'working','plan',(680,173,644),(632,180,398)),
(82,'plan','plan',plan,None),
(85,'build','house',plan,None),
(87.4,'receipt','house',(547,325,765),(540,324,747)),
(90,'house','house',plan,(572,382,517)),
(92,'shelf','shelf',shelf,None,True),
(98,'locker','locker',station,endstation,True),
(102.35,'open','locker',endstation,(833,365,515)),
(104,'page','page',last,(617,357,933))]
def render(t):
    j=bisect.bisect_right([c[0] for c in cues],t)-1
    idx=bisect.bisect_right([c[0] for c in shots],t)-1
    start,s,section,*params=shots[idx]
    end=shots[idx+1][0] if idx+1<len(shots) else length
    window=sample(s,start,end,t,*params)
    label=tr('月夜文庫  /  試作品','Moonlit Library  /  Prototype') if s in book else tr('Codex  /  返信は再現','Codex  /  Simulated reply') if section in ('ask','plan','house','king','share') else tr('村の実画面  /  サンプル会話','App footage  /  Sample chats')
    result=Image.new('RGB',(W,H),ink)
    result.paste(window,(0,0))
    result.paste(caption(j,titles[section],label),(0,top))
    return result
def poster():
    # The three covers are the actual book selector from the working prototype.
    pic=source('shelf',0)
    out=Image.new('RGB',(W,H),ink)
    out.paste(pic.crop((0,208,1088,482)).resize((W,363),Image.Resampling.LANCZOS),(0,243))
    d=ImageDraw.Draw(out)
    middle(d,(720,63),'A2ACraft',font(43,'brand'),gold)
    middle(d,(720,165),tr('夜の駅に、図書館を。','A library at the station, after dark.'),font(74 if ja else 68),cream)
    middle(d,(720,672),tr('二人の会話と、三人目の住民から生まれた「月夜文庫」','Two chats, a third villager and the idea for Moonlit Library'),font(36),'#dfecf2')
    middle(d,(720,754),tr('物語を観る  01:00     /     操作をたどる  01:50','Watch the story  01:00     /     Follow the steps  01:50'),font(26),gold)
    out.save(D/f'poster-{lang}-moon.jpg',quality=95,subsampling=0)
if short:poster()
output=D/(film+'.mp4')
print('START',film,name,flush=True)
for start,*_ in shots:render(start+.05)
for start,*_ in cues[:-1]:render(start+.22)
command=[ff,'-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-framerate',str(fps),'-i','pipe:0','-i',f'mix-{title}-{lang}.wav','-c:v','libx264','-threads','4','-pix_fmt','yuv420p','-vf','scale=out_color_matrix=bt709','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-crf','17','-g','48','-preset','fast','-c:a','aac','-b:a','160k','-metadata:s:a:0','language='+('jpn' if ja else 'eng'),'-metadata','title=A2ACraft | '+tr('月夜文庫','Moonlit Library'),'-metadata','artist='+('VOICEVOX:四国めたん' if ja else 'Kokoro / af_heart'),'-movflags','+faststart',str(output)]
with subprocess.Popen(command,stdin=subprocess.PIPE) as proc:
    for n in range(length*fps):
        proc.stdin.write(render(n/fps).tobytes())
    proc.stdin.close()
    assert proc.wait()==0
subprocess.run([ff,'-v','error','-xerror','-i',str(output),'-f','null','-'],check=True)
print('ENCODED',film,output.stat().st_size,hashlib.sha256(output.read_bytes()).hexdigest(),flush=True)
proxy=D/(film+'-review.mp4')
subprocess.run([ff,'-v','error','-y','-i',str(output),'-vf','fps=8,scale=800:450:flags=lanczos','-c:v','libx264','-threads','3','-crf','23','-g','16','-preset','fast','-movflags','+faststart','-c:a','aac','-ac','1','-b:a','64k',str(proxy)],check=True)
print('PROXY',film,proxy.stat().st_size,hashlib.sha256(proxy.read_bytes()).hexdigest(),flush=True)
