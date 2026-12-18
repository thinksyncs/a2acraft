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
    assert l+30<W-44-font(28).getlength(src),(tag,src)
    middle(d,(W-42,31),src,font(28),gold if 'Codex' in src else '#bdd2dc','right')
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
@functools.lru_cache(maxsize=6)
def focus_image(s):
    # Enlarge the real selected status card, source links, request and reply, without retyping any UI.
    im=source(s,0)
    base=ImageOps.fit(im,(W,top),centering=(.5,.12 if s in ('working','done','receipt') else 1.)).filter(ImageFilter.GaussianBlur(13))
    base=Image.blend(Image.new("RGB",base.size,"#04131f"),base,.32)
    if s in ('working','done'):
        b=meta(s)['point']
        x,y,w,h=map(round,(b['x'],b['y'],b['width'],b['height']))
        box=(x,y,x+w,y+h)
        size=3.24
    elif s=='parents':
        box=(14,353,465,443)
        size=2.49
    elif s=='ask':
        box=(11,438 if ja else 416,1077,min(680,im.height))
        size=1.30
    else:
        box=(185,236,903,427)
        size=1.84
    im=im.crop(box)
    im=im.resize((round(im.width*size),round(im.height*size)),Image.Resampling.LANCZOS)
    x,y=(W-im.width)//2,(top-im.height)//2
    base.paste(im,(x,y))
    return base,x,y,size,box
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
    if s in ('working','done','receipt','parents','ask'):
        base,bx,by,m,box=focus_image(s)
        frame=base.copy()
        wide=W/m;high=top/m;l=box[0]-bx/m;a=box[1]-by/m
    elif s=='page':
        view=pic.crop((0,76,pic.width,635))
        view=view.resize((round(view.width*top/view.height),top),Image.Resampling.LANCZOS)
        frame=Image.new("RGB",(W,top),"#0c1829")
        frame.paste(view,((W-view.width)//2,0))
    else:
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
'opening':tr('この家ができた理由','The story behind this house'),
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
'house':name+tr('    /    地図に残る仕事','    /    A job on the map'),
'done':name+tr('    /    返信を受信','    /    Reply received'),
'shelf':tr('閉館前    /    本を予約','Before closing    /    Reserve a book'),
'locker':tr('青葉駅    /    23:30','Aoba Station    /    11:30 pm'),
'page':tr('星を運ぶ列車    /    動画の下で試せます','The Star Train    /    Try it below the video')}
station=(544,305,1088)
shelf=(544,308,1088)
endstation=station
last=(544,384,1088)
town=(546,423,1088)
new=(306,162,507)
child=(545,169,768)
plan=(698,345,552)
shots=[
(0,'house','opening',plan,(684,353,531),False,980),
(4,'village','world',town,(514,470,951)),
(9.5,'yui','yui',(529,201,946),(662,136,620)),
(14,'ren','ren',(542,195,892),(696,136,536)),
(18.5,'pair','pair',(404,529,511),(391,532,472)),
(20.4,'settings','pair',(531,155,756),None,True),
(22.5,'birth','new',new,(292,142,478),True),
(24.15,'arrival','new',(581,464,503),(580,453,405)),
(25.7,'child','new',child,(545,180,728)),
(30,'parents','idea',child,None),
(35,'ask','ask',child,None,True),
(40.5,'working','plan',child,None),
(42.55,'done','done',child,None),
(44,'receipt','done',child,None),
(46.3,'house','house',plan,(684,353,531),False,980),
(48.5,'shelf','shelf',shelf,None,True),
(52.5,'locker','locker',station,None,True),
(54.35,'open','locker',station,None),
(55.8,'page','page',last,None)] if short else [
(0,'house','opening',plan,(684,353,531),False,980),
(6,'pair','pair',(403,529,511),(390,530,456)),
(12,'village','world',town,(527,461,943)),
(18,'yui','yui',(540,192,953),(665,133,607)),
(23.5,'ren','ren',(555,193,877),(713,135,496)),
(29,'pair','pair',(528,501,747),(406,529,499)),
(31.25,'settings','pair',(534,157,748),None,True),
(34,'birth','new',(435,258,841),new),
(38.25,'birth','new',new,(300,146,475),True,1200),
(41,'flight','new',(563,435,989),(577,445,578)),
(44.2,'arrival','new',(577,445,578),(580,451,459)),
(46,'child','new',child,(545,174,736)),
(52.6,'parents','new',child,None),
(56,'child','idea',(544,177,757),(544,180,727)),
(62,'king','king',(544,259,843),(544,459,834),True),
(67.8,'ask','ask',child,None,True),
(74,'share','share',(544,342,837),(544,342,745),True),
(78.5,'working','plan',child,None),
(82.3,'done','done',child,None),
(85,'receipt','done',child,None),
(88.3,'house','house',plan,(684,353,531),False,980),
(92,'shelf','shelf',shelf,None,True),
(98,'locker','locker',station,None,True),
(102.35,'open','locker',station,None),
(104,'page','page',last,None)]
def render(t):
    j=bisect.bisect_right([c[0] for c in cues],t)-1
    idx=bisect.bisect_right([c[0] for c in shots],t)-1
    start,s,section,*params=shots[idx]
    end=shots[idx+1][0] if idx+1<len(shots) else length
    window=sample(s,start,end,t,*params)
    label=tr('月夜文庫  /  試作品','Moonlit Library  /  Prototype') if s in book else tr('Codex  /  依頼と返信は再現','Codex  /  Simulated exchange') if section in ('ask','plan','house','king','share','done','opening') else tr('アプリ実画面  /  サンプル会話','App footage  /  Sample chats')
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
