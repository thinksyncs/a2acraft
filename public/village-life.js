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

export function villageLifeAt(time, motion=true) {
  const elapsed = Math.max(0, Number.isFinite(time) ? time : 0);
  const step = Math.floor(elapsed / stepMs);
  const story = stories[Math.floor(step / 3) % stories.length];
  const phase = step % 3;
  const fraction = (elapsed % stepMs) / stepMs;
  const progress = Math.min(1, fraction / .72);
  const actors = locals.map((local, index) => {
    const from = story.marks[phase][index], to = story.marks[phase+1][index];
    return characterPose({...local, x:square.x + from + (to-from)*progress, y:square.y + index*3,
      walking:from!==to && progress<1, direction:from!==to && progress<1 ? (to>from?'right':'left') : (index===0?'right':'left')}, {time:elapsed,motion});
  });
  return {story:story.id, phase, caption:story.captions[phase], actors, fraction};
}

// The miniature and map use the same poses and props at the same time.
function drawLifeProp(ctx, scene) {
  const [mina, ren] = scene.actors;
  if (scene.story==='delivery') {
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
    show(clock, motion, focused) {
      if (previousElapsed!==null) elapsed+=Math.max(0,clock-previousElapsed);
      previousElapsed=clock;
      const scene=villageLifeAt(elapsed,motion);
      if (host.hidden) host.hidden=false;
      const phase=String(scene.phase);
      if (host.dataset.story!==scene.story) host.dataset.story=scene.story;
      if (host.dataset.phase!==phase) host.dataset.phase=phase;
      const line=worldText(scene.caption);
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
