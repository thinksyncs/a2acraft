import {villageRiverSection} from './world-terrain.js';

// World-anchored value noise. The static valley and its road layer are
// rasterized once, independently of the moving camera and the frame clock.
const clamp=n=>Math.min(1,Math.max(0,n));
function hash(x,y){
 let k=Math.imul(x,374761393)+Math.imul(y,668265263);
 k=Math.imul(k^(k>>>13),1274126177);
 return ((k^(k>>>16))>>>0)/4294967295;
}
function noise(x,y,wrapX,wrapY){
 const a=Math.floor(x),b=Math.floor(y),u=x-a,v=y-b;
 const t=u*u*(3-2*u),r=v*v*(3-2*v);
 const c=a+1===wrapX?0:a+1,d=b+1===wrapY?0:b+1;
 return (hash(a,b)*(1-t)+hash(c,b)*t)*(1-r)+(hash(a,d)*(1-t)+hash(c,d)*t)*r;
}
function rgba(p,i,r,g,b,a=1){
 p[i]=r;p[i+1]=g;p[i+2]=b;p[i+3]=a*255;
}

// A single repeatable meadow also covers the islands beyond the woods.
// Wrap each octave separately so the grain follows world coordinates across
// zero, tile boundaries and the three strips of a resident's clearing.
const meadowSize=1024,patterns=new WeakMap();
let meadow=null;
function makeMeadow(ctx){
 const w=meadowSize,image=ctx.createImageData?.(w,w);
 if(!image?.data)return null;
 const canvas=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(w,w):globalThis.document?.createElement('canvas');
 if(!canvas)return null;
 canvas.width=w;canvas.height=w;
 const ink=canvas.getContext('2d');
 if(!ink)return null;
 const p=image.data,words=new Uint32Array(p.buffer);
 for(let y=0;y<w;y+=2)for(let x=0;x<w;x+=2){
  const u=x/w,v=y/w,k=y*w+x;
  const speck=hash(x,y),small=noise(u*113,v*113,113,113);
  const n=noise(u*22,v*29,22,29),light=noise(u*7,v*9,7,9);
  const variation=(n-.5)*.38+(small-.5)*.21+(speck-.5)*.09;
  const f=clamp((light-.5)*1.06+.48+variation),sun=variation*12+3*speck;
  rgba(p,k*4,78+96*f+sun,123+58*f+sun,78+6*f+sun);
  words[k+1]=words[k+w]=words[k+w+1]=words[k];
 }
 ink.putImageData(image,0,0);
 const rand=sequence(4119);
 for(let i=0;i<3050;i++){
  const x=rand()*w,y=rand()*w,flower=rand()<.037;
  ink.fillStyle=flower?'#fff0a8ab':rand()>.46?'#446a363d':'#d6dc7740';
  for(let j=0;j<(flower?6:3);j++)ink.fillRect((x+rand()*12)%w,(y+rand()*6)%w,flower?2:1+rand()*4,1+rand()*1.7);
 }
 return canvas;
}
export function meadowPattern(ctx){
 if(!patterns.has(ctx)){
  if(!ctx.createPattern)return null;
  meadow??=makeMeadow(ctx);
  patterns.set(ctx,meadow?ctx.createPattern(meadow,'repeat'):null);
 }
 return patterns.get(ctx);
}

// Only the stream is unique to the central valley. Blend damp grass out to
// the shared meadow and keep the two ends aligned with the surveyed river.
export function paintMeadowBanks(ctx,{left,top,right,bottom},offsetX=0){
 const w=right-left,h=bottom-top;
 const image=ctx.createImageData?.(w,h);
 if(!image?.data)return;
 const p=image.data;
 for(let j=0;j<h;j+=2){
  const y=j+top,bank=villageRiverSection(y);
  const shore=4*noise(42,y/12)+7*noise(14,y/39);
  const start=Math.max(0,2*Math.floor((bank.left-left-50)/2));
  for(let i=start;i<Math.min(w,bank.right-left+50);i+=2){
   const x=i+left,alpha=clamp(Math.min(j,h-j)/155);
   const speck=hash(x,y),small=noise(x/9,y/9),n=noise(x/47,y/35);
   const variation=(n-.5)*.38+(small-.5)*.21+(speck-.5)*.09;
   const wet=Math.min(x-bank.left,bank.right-x),k=(j*w+i)*4;
   if(wet>0){
    const d=clamp((wet+variation*9)/24),ripple=noise(x/12,y/1.5);
    const sun=Math.max(0,ripple-.8)*136+(n-.5)*14+small*6;
    const glint=wet<2.5?28:0;
    rgba(p,k,86-52*d+sun+glint,172-52*d+sun+glint,151-16*d+sun+glint,alpha);
   }else if(wet>-shore-3*small){
    const sand=speck*20+small*19+wet*2;
    rgba(p,k,152+sand,143+sand,96+sand,alpha);
   }else{
    const moisture=clamp(1+(wet+shore)/36),sun=variation*16;
    rgba(p,k,80+sun,126+sun,72+sun,alpha*moisture);
   }
   for(let b=0;b<4;b++)p[k+4+b]=p[k+4*w+b]=p[k+4*w+4+b]=p[k+b];
  }
 }
 ctx.putImageData(image,offsetX,0);
 const rand=sequence(4187);
 // Gravel shelves, reeds, small pools of light and ripples on both banks.
 for(let y=top+40;y<bottom-40;y+=4+rand()*10){
  const {left:l,right:r}=villageRiverSection(y);
  const side=rand()>.5?1:-1,x=side===1?r:l;
  const rx=l+7+rand()*(r-l-32);
  ctx.fillStyle=rand()>.6?'#b9eed479':'#a1d8bf4b';
  ctx.fillRect(rx,y,5+rand()*13,1.5);ctx.fillRect(rx-5,y+3,3+rand()*7,1);
  for(let n=0;n<4;n++){
   const px=x+side*(rand()*13-4),py=y+rand()*6,d=1+rand()*3;
   ctx.fillStyle='#435c496e';ctx.fillRect(px,py,d*2,d);
   ctx.fillStyle=rand()>.5?'#c2c099':'#9b9c79';ctx.fillRect(px-1,py-1,d*1.7,d*.7);
  }
  for(let n=0;n<9;n++){
   const px=x+side*(9+rand()*10),py=y+rand()*7,d=3+rand()*7;
   ctx.fillStyle=n%3?'#4c793d':'#b2bb57';ctx.fillRect(px,py-d,1.8,d);
   if(n%5===0){ctx.fillStyle='#825936';ctx.fillRect(px-.3,py-d-3,2,4);}
  }
 }
}
function sequence(seed){
 return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
}

// Join the paths as a single distance field before shading. This keeps
// junctions free of seams, including the joins just outside the village.
export function paintTracks(ctx,roads,{left,top,right,bottom}){
 const w=right-left,h=bottom-top,image=ctx.createImageData?.(w,h);
 if(!image?.data)return false;
 const p=image.data,field=new Float32Array(w*h).fill(Infinity),radius=new Uint8Array(w*h);
 for(const road of roads){
  const r=road.width/2,pad=r+7;
  for(let n=1;n<road.points.length;n++){
   const a=road.points[n-1],b=road.points[n],dx=b.x-a.x,dy=b.y-a.y,ss=dx*dx+dy*dy;
   if(!ss)continue;
   const i0=Math.max(left,Math.floor(Math.min(a.x,b.x)-pad)),i1=Math.min(right,Math.ceil(Math.max(a.x,b.x)+pad));
   const j0=Math.max(top,Math.floor(Math.min(a.y,b.y)-pad)),j1=Math.min(bottom,Math.ceil(Math.max(a.y,b.y)+pad));
   for(let y=j0;y<j1;y++)for(let x=i0;x<i1;x++){
    const t=clamp(((x-a.x)*dx+(y-a.y)*dy)/ss);
    const delta=Math.sqrt((x-a.x-t*dx)**2+(y-a.y-t*dy)**2)-r;
    const k=(y-top)*w+x-left;
    if(delta<field[k]){field[k]=delta;radius[k]=road.width;}
   }
  }
 }
 for(let k=0;k<field.length;k++){
  if(field[k]>7)continue;
  const x=k%w+left,y=Math.floor(k/w)+top,r=radius[k]*.5;
  const grain=hash(x,y),n=noise(x/6,y/6),large=noise(x/26,y/24);
  const edge=field[k]-(n-.5)*3-(large-.5)*4-(grain-.5)*2;
  const track=(field[k]+r)/r,wear=noise(x/12,y/12);
  const rut=r>9?clamp(1-Math.abs(track-.47)*4)*(.4+.6*wear):0;
  if(edge>1){
   const v=grain*26+wear*12;
   rgba(p,k*4,83+v,93+v,37+v,clamp((6-edge)*.18));
  }else{
   const fleck=grain>.978?25:grain<.017?-26:0;
   const v=(grain-.5)*17+(n-.5)*19+(large-.5)*28+fleck+rut*16;
   const verge=clamp(1+edge/4.5);
   const grass=clamp(1-track*3)*clamp((wear-.45)*4)*(r>9?1:0);
   rgba(p,k*4,203+v-38*verge-25*grass,164+v-24*verge-7*grass,104+v-21*verge-13*grass,clamp(1-edge*.48));
  }
 }
 ctx.putImageData(image,0,0);
 return true;
}

// Soft cast shadows and a few low plants anchor the shared 3D trees.
export function understory(ctx,x,y,size){
 const rng=sequence((x*4777+y*8347)|0);
 for(let i=0;i<4;i++){
  ctx.fillStyle=['#143f3920','#1d41291f','#1c422731','#19362650'][i];
  ctx.beginPath();ctx.ellipse(x+(10-i*3)*size,y+2*size,(28-i*5)*size,(14-i*3)*size,-.08,0,Math.PI*2);ctx.fill();
 }
 for(let j=0;j<5;j++){
  const a=x+(rng()-.5)*40*size,b=y+(rng()-.42)*13*size;
  ctx.fillStyle='#446834';ctx.fillRect(a,b,6*size,2*size);
  ctx.fillStyle=j%2?'#91ab49':'#709332';ctx.fillRect(a+size,b-2*size,4*size,3*size);
 }
}
