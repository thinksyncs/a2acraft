// The same miniature houses serve as bookplates and as map annotations.
// They are never added to the project's building list or to navigation obstacles.
function cottage(ctx, independent) {
  const rect = (color,x,y,w,h) => { ctx.fillStyle=color; ctx.fillRect(x,y,w,h); };
  const roof = independent ? '#356e73' : '#9c4738';
  rect('#633f32',3,10,18,11);
  rect('#ffe3a6',4,11,16,9);
  rect('#815343',16,3,3,6);
  rect('#56392d',15,2,5,2);
  for (let i=0;i<9;i++) {
    rect('#56392d',9-i,i+2,6+i*2,2);
    rect(roof,10-i,i+3,4+i*2,1);
    rect(independent?'#68a89a':'#e39566',10-i,i+3,2,1);
  }
  rect('#654333',10,14,4,6); rect('#ffd582',12,17,1,1);
  for (const x of [5,15]) {
    rect('#6f5240',x,13,4,4);
    rect('#ffc15c',x+1,14,2,2);
  }
  rect('#506140',1,20,22,2);
  rect('#728451',2,18,4,3); rect('#92a261',18,19,5,2);
}

function portrait(ctx,{hair,eyes},stage) {
  const rect = (color,x,y,w,h) => { ctx.fillStyle=color; ctx.fillRect(x,y,w,h); };
  const cloth = stage === 'independent' ? '#356e73' : '#a6573f';
  const lift = ({infant:4,child:2,youth:1})[stage] || 0;
  rect(cloth,5,16,14,8); rect('#f3dbac',10,18+lift,4,2);
  ctx.translate(0,lift);
  rect(hair,5,5,14,11); rect(hair,7,3,10,3); rect(hair,9,2,6,2);
  rect(hair,4,8,2,7); rect(hair,18,8,2,7);
  rect('#edb588',7,9,10,9); rect('#edb588',6,11,12,5);
  rect('#ffd5a5',7,10,10,6); rect(hair,9,8,2,3); rect(hair,15,8,2,2);
  for (const x of [8,14]) {
    rect('#fff6d8',x-1,11,3,3); rect(eyes,x,11,2,3);
    rect('#302725',x,12,1,1); rect('#fff6d8',x+1,11,1,1);
  }
  rect('#a95c42',11,15,2,1);
  if (stage === 'independent' || stage === 'adult') {
    rect('#f0bf58',17,6,3,2); rect('#f0bf58',18,5,1,4);
  }
}

export function familyPicture(family, kind) {
  const icon=document.createElement('canvas');
  icon.width=icon.height=24;
  icon.className='family-picture';
  icon.setAttribute('aria-hidden','true');
  const ctx=icon.getContext('2d');
  if (ctx) {
    if (kind === 'portrait') portrait(ctx,family.traits,family.stage);
    else cottage(ctx,kind === 'independent');
  }
  return icon;
}

export function familyHomes(chats) {
  const homes=[],names=new Map(chats.map(c=>[c.id,c.characterName||c.title]));
  for (const {family:f} of chats) {
    if (!f?.marriedAt) continue;
    homes.push({owner:f.parentIds[0],members:f.parentIds,label:f.names.join(' · '),independent:false});
    if (f.independentAt) homes.push({owner:f.childId,members:[f.childId],label:names.get(f.childId)||f.childName||f.childId,independent:true});
  }
  return homes;
}

export function drawFamilyHomes(ctx, homes, lots, scale, viewport) {
  if (!homes.length || !lots || scale < .28) return;
  const shared = new Set(homes.filter(h => !h.independent).map(h=>h.owner));
  for (const {owner,label,independent} of homes) {
    const lot=lots.get(owner);
    if (!lot || lot.x<viewport.left-150 || lot.x>viewport.right+150 ||
       lot.y<viewport.top-80 || lot.y>viewport.bottom+120) continue;
    ctx.save();
    // Offset both bookplates if a former child starts a new household here.
    const side=independent && shared.has(owner) ? -1 : 1;
    ctx.translate(lot.x+side*44,lot.y+10);
    ctx.scale(1/scale,1/scale);
    if (scale >= .8) {
      ctx.font='bold 12px sans-serif';
      const width=Math.min(114,Math.ceil(ctx.measureText(label).width)+10);
      ctx.fillStyle=independent?'#19433f':'#543526';ctx.fillRect(-width/2,8,width,18);
      ctx.fillStyle='#fff2cb';ctx.textAlign='center';ctx.fillText(label,0,21,width-6);
    }
    ctx.translate(-12,-14); cottage(ctx,independent);
    ctx.restore();
  }
}
