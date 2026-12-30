// A small diorama of the valley, drawn once per change of landmarks. Coordinates
// are in logical pixels so the same scene also fits the strip above the chat.
export function horizon() {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 68;
  canvas.setAttribute('aria-hidden','true');
  return canvas;
}

export function paintVillage(canvas, counts) {
  const {shop, field, bridge, light} = counts;
  const key = [Math.min(shop,3),!!field,!!bridge,!!light].join('/');
  if (canvas.dataset.scene === key) return;
  canvas.dataset.scene = key;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const fill = (color,x,y,w,h) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x),Math.round(y),w,h);
  };
  const ink = '#203449', pine = '#225052', gold = '#ffdc82', snow = '#fff0bc';
  const sky = ctx.createLinearGradient(0,0,0,42);
  sky.addColorStop(0,'#476fa0');
  sky.addColorStop(.58,'#dd97a2');
  sky.addColorStop(1,'#ffcc88');
  fill(sky,0,0,240,68);
  for (let y=-10;y<=10;y++) {
    const w=Math.round(Math.sqrt(105-y*y));
    fill(snow,154-w,18+y,2*w+1,1);
  }
  for (const [x,y,w] of [[7,14,29],[110,9,20],[157,21,27],[70,17,23],[182,7,17]]) {
    fill('#ffd0ac',x,y,w,1); fill('#f8b3a6',x+5,y-2,w-8,2);
    fill('#ffdeba',x-3,y+3,7,1);
  }
  for (let x=0;x<240;x++) {
    const ridge = Math.floor(27+6*Math.sin(x/11)+4*Math.sin(x/4)+3*Math.sin(x/17));
    fill('#886f8e',x,ridge,1,26);
    const near = Math.floor(32+6*Math.cos(x/10)+2*Math.cos(x/3));
    fill('#4c6777',x,near,1,16);
    fill('#27555e',x,38+Math.sin(x/8)*2,1,7);
  }
  fill('#418599',0,42,240,26);
  for (let i=0;i<95;i++) fill(i%3?'#65a6a6':'#306d86',i*43%240,43+i*17%25,3+i%7,1);
  for (let i=0;i<15;i++) fill(i%2?gold:'#ffae7a',146+i*7%17,43+i*3%24,3+i%7,1);
  for(let y=0;y<24;y++){
    const edge=120+Math.floor(9*Math.sin(y/7))-Math.max(0,y-11)*3;
    const far=186-Math.floor(y/2);
    fill(y<3?'#aab76a':y<14?'#6c9658':'#426f50',0,44+y,edge,1);
    fill('#263f45',edge,44+y,4,1);
    fill(y<11?'#7b9a5a':'#446d4c',far,44+y,60+y,1);
    fill('#273e48',far-4,44+y,4,1);
  }
  function tree(x,y,h) {
    fill(ink,x-1,y-h,2,h);
    for (let i=0;i<h-3;i++) {
      const w=Math.floor(i*.27)+1-(i%5===0?1:0);
      fill(pine,x-w,y-h+i,2*w+1,1);
      fill('#44775e',x-w,y-h+i,w,1);
    }
  }
  for (const x of [2,12,27,38,81,88,107,194,224,235]) tree(x,47+x%4,11+x%13);
  function cottage(x,y,w,roof) {
    fill(ink,x-2,y-12,w+4,14);
    fill('#ffda95',x,y-11,w,11);
    fill('#bc7955',x+w-6,y-11,6,11);
    fill(ink,x+w-6,y-23,4,11);
    for (let i=0;i<10;i++) {
      const pad=Math.floor(i*.8)-4;
      fill(ink,x-pad-1,y-21+i,w+2*pad+2,2);
      fill(i<2?'#ffb05d':roof,x-pad,y-21+i,w+pad,1);
    }
    fill('#663d43',x+3,y-8,5,8);
    for(let i=11;i<w-3;i+=7) {
      fill(ink,x+i-1,y-8,5,6); fill(gold,x+i,y-7,3,4);
    }
    fill('#ebbf77',x+1,y,9,2);
  }
  if (field) {
    for(let i=0;i<6;i++){
      fill('#a26a3c',4+i*6,51,5,10);
      for(let j=0;j<4;j++) fill(j%2?gold:'#e9a446',4+i*6,49+j*3,4,2);
    }
    fill('#fbe09b',2,56,38,1);
    for(let i=0;i<5;i++) fill('#ead49a',2+i*9,54,2,6);
  }
  if (shop) {
    cottage(48,51,27,'#bd5544');
    fill('#ffcd73',45,41,33,3);
    for(let i=0;i<6;i++) fill('#cd6143',46+i*6,41,3,4);
    for(let i=0;i<4;i++) fill('#ffe2b8',69+i*3,25-i*3,3+i,2);
    for(let y=0;y<16;y++) fill('#d2ab76',50+Math.round(13*Math.sin(y/8)),53+y,8+Math.floor(y/2),1);
    if(shop>1) cottage(92,54,18,'#398688');
    if(shop>2) cottage(211,55,20,'#a4544d');
  }
  if (bridge) {
    for (let x=119;x<190;x+=8) fill(ink,x,46,3,13);
    for (let x=117;x<190;x++) {
      const y=51-Math.round(5*Math.sin((x-117)*Math.PI/73));
      fill(ink,x,y,1,5);fill('#bd7849',x,y,1,3);
      fill('#ffc275',x,y-4,1,1);
      if(x%6===0) fill('#885547',x,y-5,2,6);
    }
  }
  if (light) {
    for(let y=0;y<27;y++){
      const w=4+Math.floor(y/9);
      fill(ink,202-w,23+y,2*w+1,1);
      fill(y>9&&y<16?'#ce5240':'#fff1c1',203-w,23+y,w*2-2,1);
    }
    fill(ink,194,12,17,12); fill(gold,196,14,13,7);
    fill(snow,199,14,6,6); fill('#cf5440',194,11,17,2);
    for(let y=0;y<6;y++) fill(ink,202-y,5+y,1+2*y,1);
    for(let i=0;i<34;i++) fill('#ffed9b99',195-i,17-Math.floor(i/9),1,1+2*Math.floor(i/9));
  }
  for(const x of [0,9,232,239]) tree(x,70,21+x%9);
}
