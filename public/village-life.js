import {getLocale} from './i18n.js';
import {setWorldLabel, worldText} from './i18n-world.js';
import {characterPose} from './world-model-descriptors.js';
import {drawMapPerson} from './world-map-models.js';

// These two locals act on the central road. They never enter a chat, party,
// encounter detector or work record. All three scenes share one visible clock.
export const square = {x: 423, y: 401};
const locals = [
  {id:'square-mina', kind:'local', seed:31, color:'#c8894c', appearance:'mage'},
  {id:'square-ren', kind:'local', seed:92, color:'#507b77', appearance:'priest'},
];
const stepMs = 5_000;
const stories = [
  {id:'delivery', captions:['ミナが広場へ種の包みを運んでいる。','ミナがレンに種の包みを手渡した。','レンが包みを花壇のそばに置いた。'],
    marks:[[-30,25],[-8,12],[-8,12],[-26,23]]},
  {id:'garden', captions:['レンが花壇に種をまいている。','ミナが水をやりに来た。','二人は小さな芽を見つけた。'],
    marks:[[-26,23],[-22,13],[-5,13],[-12,16]]},
  {id:'music', captions:['ミナが広場で笛を吹き始めた。','レンが手拍子で応えている。','二人が一礼して、それぞれの道へ。'],
    marks:[[-12,16],[-8,16],[-8,11],[-30,25]]},
];

const gatheringLines={
  debate:[
    ['ミナとレンが違う旗を掲げた。','Mina and Ren raise different banners.'],
    ['二人の意見が割れている。','The two cannot agree.'],
    ['二人が離れた。旗はまだ下りない。','They step apart, banners still raised.']
  ],
  peace:[
    ['ミナとレンが旗を下ろした。','Mina and Ren lower their banners.'],
    ['休戦中の二人が広場で向き合う。','The two meet under a truce.'],
    ['二人は互いに道を譲った。','They make way for each other.']
  ],
  faith:[
    ['ミナが祈りの灯をともしに来た。','Mina comes to light the prayer lantern.'],
    ['レンも灯のそばで立ち止まった。','Ren stops beside the lantern.'],
    ['二人が去っても祈りの灯は残る。','They leave the prayer lantern burning.']
  ]
};

// Local actors illustrate the current mood without impersonating real speakers.
export function villageLifeAt(time, motion=true, council=null) {
  const elapsed = Math.max(0, Number.isFinite(time) ? time : 0);
  const step = Math.floor(elapsed / stepMs);
  const story = stories[Math.floor(step / 3) % stories.length];
  const phase = step % 3;
  const fraction = (elapsed % stepMs) / stepMs;
  const progress = Math.min(1, fraction / .72);
  const split=council?.topics.some(t=>t.status==='conflict');
  const truce=council?.topics.some(t=>t.status==='truce');
  const faith=council?.topics.some(t=>t.id==='guidance'&&t.positive>=2);
  const event=split?'debate':truce?'peace':faith?'faith':null;
  const gathering=event&&story.id==='delivery';
  const actors = locals.map((local, index) => {
    const marks=!gathering?story.marks:split?[[-30,25],[-18,19],[-23,23],[-26,23]]:
      [[-30,25],[-10,10],[-7,7],[-26,23]];
    const from = marks[phase][index], to = marks[phase+1][index];
    return characterPose({...local, x:square.x + from + (to-from)*progress, y:square.y + index*3,
      walking:from!==to && progress<1, direction:from!==to && progress<1 ? (to>from?'right':'left') : (index===0?'right':'left')}, {time:elapsed,motion});
  });
  const scene={story:story.id, phase, caption:story.captions[phase], actors, fraction};
  if(council?.spring)scene.spring=true;
  if(faith)scene.lamp=true;
  if(gathering){
    scene.story=event;
    scene.caption=gatheringLines[event][phase][getLocale()==='ja'?0:1];
  }
  return scene;
}

// The miniature and map use the same poses and props at the same time.
function drawLifeProp(ctx, scene) {
  const [mina, ren] = scene.actors;
  if(scene.spring){
    const x=square.x+33,y=square.y+6;
    ctx.fillStyle='#455965';ctx.fillRect(x-8,y-3,16,5);
    ctx.fillStyle='#bbd1be';ctx.fillRect(x-9,y-4,18,2);
    ctx.fillStyle='#68ddea';ctx.fillRect(x-7,y-4,14,2);
    ctx.fillRect(x-1,y-12,2,9);ctx.fillRect(x-4,y-10,8,2);
    ctx.fillStyle='#d9ffff';ctx.fillRect(x-4,y-7,2,2);ctx.fillRect(x+3,y-8,2,2);
  }
  if(scene.lamp){
    const x=square.x-37,y=square.y-6;
    ctx.fillStyle='#624739';ctx.fillRect(x,y-12,2,13);
    ctx.fillStyle='#e3a044';ctx.fillRect(x-3,y-16,8,8);
    ctx.fillStyle='#fff5ab';ctx.fillRect(x-1,y-14,4,5);
  }
  if(scene.story==='debate'){
    for(const [actor,dir,color] of [[mina,-1,'#ebae64'],[ren,1,'#82cfd7']]){
      const x=actor.x-dir*11;
      ctx.fillStyle='#563e2a';ctx.fillRect(x,actor.y-26,2,22);
      ctx.fillStyle=color;ctx.fillRect(x,actor.y-26,-dir*6,6);
    }
  }else if(scene.story==='peace'||scene.story==='faith'){
    const x=square.x,y=square.y-29;
    if(scene.story==='peace'){
      ctx.fillStyle='#b4e9b2';
      ctx.fillRect(x-1,y+2,2,3);ctx.fillRect(x-4,y,4,3);ctx.fillRect(x+1,y-1,4,3);
    }else{
      ctx.fillStyle='#ffe294';
      ctx.fillRect(x-3,y+2,7,2);ctx.fillRect(x,y,2,6);
    }
  }else if (scene.story==='delivery') {
    const hand = scene.phase===0 ? mina : ren;
    const x = hand.x + (scene.phase===0?4:-4), y = hand.y - (scene.phase===2?4:10);
    ctx.fillStyle='#7d4a28';ctx.fillRect(x-4,y-4,8,7);
    ctx.fillStyle='#f1cc80';ctx.fillRect(x-3,y-3,6,4);
    ctx.fillStyle='#85512d';ctx.fillRect(x-1,y-3,2,5);
  } else if (scene.story==='garden') {
    const x=square.x+5, y=square.y+5;
    ctx.fillStyle='#8f6241';ctx.fillRect(x-9,y,18,3);
    ctx.fillStyle='#41613b';
    for (const offset of [-5,1,6]) {
      ctx.fillRect(x+offset,y-(scene.phase===2?5:1),2,scene.phase===2?6:2);
      if (scene.phase===2) ctx.fillRect(x+offset-2,y-5,3,2);
    }
    if (scene.phase===1) {
      ctx.fillStyle='#77c6db';
      const drop = scene.fraction * 3 % 1;
      ctx.fillRect(mina.x+4+drop*5,mina.y-9+drop*8,2,2);
    }
  } else if (scene.phase<2) {
    const rise = scene.fraction*2 % 1;
    ctx.fillStyle='#e3be83';ctx.fillRect(mina.x+1,mina.y-17,8,2);
    ctx.fillStyle='#ffde88';ctx.font='bold 12px sans-serif';
    ctx.fillText('♪',mina.x+8+rise*4,mina.y-16-rise*9);
  }
}

export function paintVillageLife(ctx, scene) {
  for (const actor of scene.actors) drawMapPerson(ctx,actor);
  ctx.save();drawLifeProp(ctx,scene);ctx.restore();
}

export function createVillageLife(host, onFocus) {
  const preview = document.createElement('canvas');
  preview.width=176;preview.height=84;preview.setAttribute('aria-hidden','true');
  const ctx=preview.getContext('2d');
  const copy=document.createElement('div'), place=document.createElement('strong'), caption=document.createElement('span');
  setWorldLabel(place,'広場のひとこま');caption.id='village-life-caption';
  copy.append(place,caption);
  const focus = document.createElement('button');
  focus.id='village-life-focus';focus.type='button';focus.setAttribute('aria-controls','village-canvas');
  focus.onclick=onFocus;
  host.setAttribute('aria-live','off');
  host.replaceChildren(preview,copy,focus);
  let previousElapsed=null, elapsed=0, lastPaint=-Infinity;
  return {
    show(clock, motion, focused, council) {
      if (previousElapsed!==null) elapsed+=Math.max(0,clock-previousElapsed);
      previousElapsed=clock;
      const scene=villageLifeAt(elapsed,motion,council);
      if (host.hidden) host.hidden=false;
      const phase=String(scene.phase);
      if (host.dataset.story!==scene.story) host.dataset.story=scene.story;
      if (host.dataset.phase!==phase) host.dataset.phase=phase;
      const line=stories.some(s=>s.id===scene.story)?worldText(scene.caption):scene.caption;
      if (caption.textContent!==line) caption.textContent=line;
      const label=worldText(focused?'地図に戻る':'広場を見る');
      if (focus.textContent!==label) focus.textContent=label;
      if (focus.getAttribute('aria-pressed')!==String(focused)) focus.setAttribute('aria-pressed',String(focused));
      if (!ctx || elapsed-lastPaint<80) return scene;
      lastPaint=elapsed;
      ctx.setTransform(2,0,0,2,0,0);ctx.clearRect(0,0,88,42);
      ctx.fillStyle='#526b4c';ctx.fillRect(0,0,88,42);
      ctx.fillStyle='#a49873';ctx.fillRect(0,26,88,13);
      ctx.translate(44-square.x,32-square.y);
      paintVillageLife(ctx,scene);
      return scene;
    },
    hide() { if (!host.hidden) host.hidden=true;previousElapsed=null; },
  };
}
