// A small diorama of the valley, drawn once per change of landmarks. Coordinates
// are in logical pixels so the same scene also fits the strip above the chat.
export function horizon() {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 68;
  canvas.setAttribute('aria-hidden','true');
  return canvas;
}

export function paintVillage(canvas, counts, deliveries=0) {
  const {shop, field, bridge, light} = counts;
  const key = [Math.min(shop,3),!!field,!!bridge,!!light,deliveries].join('/');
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
  if (shop && deliveries) workshopMarket(fill,ink,gold,deliveries,bridge);
  for(const x of [0,9,232,239]) tree(x,70,21+x%9);
}

// First deliveries permanently add features. After the market opens, the
// boat travels between banks and the garden cycles through four seasons.
function workshopMarket(fill,ink,gold,n,bridge) {
  const season=Math.floor(Math.max(n-7,0)/8)%4;
  const leaves=['#5c9250','#dd8891','#cb6d39','#dee6ee'][season];
  const fruit=['#ffcb5a','#ffefdf','#ffd069','#a5c9de'][season];
  function lamp(x,y){
    fill(ink,x,y,2,12);
    fill('#ffdf6b3d',x-4,y-3,10,10);
    fill(ink,x-2,y-1,6,7); fill(gold,x-1,y,4,5); fill('#fff5bb',x,y+1,2,3);
  }
  function person(x,y,coat) {
    fill(ink,x,y,4,3); fill('#ffda94',x+1,y+1,3,2);
    fill(coat,x,y+3,4,4); fill(ink,x,y+7,1,1); fill(ink,x+3,y+7,1,1);
  }
  if(n>=1) {
    for(const x of [41,48]) {fill(ink,x,59,4,4); fill('#d0955e',x+1,60,2,2);}
    fill(ink,39,55,14,5); fill('#be6c3b',40,56,12,3);
    for(const x of [42,45,48]) fill('#ffe8a0',x,52,2,4);
  }
  if(n>=2) {lamp(79,44); person(72,50,'#9d4061');}
  if(n>=3) {
    for(const [x,y] of [[184,43],[193,50],[183,56]]) {
      fill('#5d4039',x,y-11,3,12);
      for(let i=-6;i<=6;i++){
        const w=Math.round(Math.sqrt(44-i*i));
        fill(ink,x-w,y-10+i,2*w+2,2);
        fill(leaves,x-w+1,y-10+i,2*w,1);
      }
      for(const dx of [-3,0,4]) fill(fruit,x+dx,y-13+(dx+4)%5,2,2);
    }
  }
  if(n>=4) {
    fill(ink,84,49,21,13); fill('#9b5544',85,50,19,10);
    for(let i=0;i<6;i++){
      fill(['#66c1ad','#ffe7a4','#ec8264'][i%3],86+3*i,53-i%2,2,5+i%2);
      fill(i%2?'#ffe6a6':'#34757b',82+4*i,46,4,5);
    }
    fill('#ffcb76',84,58,20,1); person(106,53,'#4975a4');
  }
  if(n>=5) {
    for(let y=0;y<17;y++){
      const w=3+Math.floor(y/6);
      fill(ink,29-w,y+31,w*2+2,1); fill('#ffdfa3',30-w,y+31,2*w,1);
    }
    fill(ink,28,43,4,5);
    for(let d=0;d<4;d++)for(let i=1;i<12;i++){
      const a=d*Math.PI/2+n*.51;
      const x=29+i*Math.cos(a),y=32+i*Math.sin(a);
      fill(ink,x-1,y-1,4,4); fill(i>4?'#fff0bd':'#764a46',x,y,2,2);
    }
    fill('#ce633a',28,31,4,4);
  }
  if(n>=6) {
    fill(ink,52,20,18,15); fill('#efb772',53,21,16,12);
    for(const x of [54,60,65]){fill(ink,x,24,3,6);fill(gold,x+1,25,1,4);}
    for(let j=0;j<7;j++){fill(ink,54-j,15+j,13+2*j,2);fill('#bf5941',55-j,15+j,11+2*j,1);}
    lamp(113,39);
  }
  if(n>=7) {
    for(let i=0;i<49;i++) {
      const y=25+Math.round(Math.sin(i*Math.PI/48)*5);
      fill(ink,73+i,y,1,1);
      if(i%6===3)for(let k=0;k<4;k++)fill(i%12===3?'#f28955':gold,71+i+k/2,y+1+k,4-k,1);
    }
    const x=121+Math.round(37*(1+Math.sin((n-7)*.43))/2),y=bridge?61:57;
    fill(ink,x,y,15,2); fill('#db9050',x+2,y+2,11,2);
    fill('#ffda94',x+1,y+5,13,1); person(x+4,y-8,'#d78454');
  }
}
