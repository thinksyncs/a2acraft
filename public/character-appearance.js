import {worldText} from './i18n-world.js';
const appearances={
  hero:{id:'hero',get label(){return worldText('冒険者');},icon:'hero'},
  priest:{id:'priest',get label(){return worldText('僧侶');},icon:'priest'},
  mage:{id:'mage',get label(){return worldText('魔法使い');},icon:'mage'},
  martialArtist:{id:'martial-artist',get label(){return worldText('武道家');},icon:'martial-artist'}
};

// The portrait belongs to the resident, even when a new quest changes their job.
const portraitsBySeed = ['mage', 'hero', 'martial-artist', 'priest'];

export function residentSeed(id) {
  let seed = 2166136261;
  for (let index = 0; index < id.length; index++) {
    seed = Math.imul(seed ^ id.charCodeAt(index), 16777619);
  }
  return seed >>> 0;
}

export function residentAppearance(seed) {
  return portraitsBySeed[seed % portraitsBySeed.length];
}

export function characterPortrait(conversationId, className = '') {
  const portrait = document.createElement('span');
  portrait.className = ('character-portrait ' + className).trim();
  portrait.dataset.portrait = residentAppearance(residentSeed(conversationId));
  portrait.setAttribute('aria-hidden', 'true');
  return portrait;
}

// Appearance follows the saved role; it never changes skills or permissions.
export function characterAppearance(role){
  const value=String(role??'').normalize('NFKC').toLowerCase();
  if(/僧侶|神官|司祭|ヒーラー|プリースト|\b(?:priest|cleric|healer)\b/.test(value))return {...appearances.priest};
  if(/魔法使い|魔術師|魔導師|魔道士|ウィザード|メイジ|\b(?:mage|wizard|sorcerer)\b/.test(value))return {...appearances.mage};
  if(/武道家|格闘家|拳法|モンク|\b(?:martial[ -]?artist|monk|fighter)\b/.test(value))return {...appearances.martialArtist};
  if(/調査|研究|分析|探索|\b(?:investigation|investigator|research|researcher|analysis|analyst)\b/.test(value))return {...appearances.mage};
  if(/執筆|文章|補助|支援|回復|治療|\b(?:writing|writer|support|healing|editor)\b/.test(value))return {...appearances.priest};
  if(/レビュー|検証|戦闘|\b(?:review|reviewer|combat|battle|testing|tester)\b/.test(value))return {...appearances.martialArtist};
  return {...appearances.hero};
}

export function characterIcon(role,className='equipment-icon',conversationId=''){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),use=document.createElementNS(ns,'use');
  svg.setAttribute('class',className);svg.setAttribute('viewBox','0 0 64 80');svg.setAttribute('aria-hidden','true');
  const style=conversationId ? residentAppearance(residentSeed(conversationId)) : characterAppearance(role).icon;
  use.setAttribute('href','/assets/equipment.svg#'+style);svg.append(use);return svg;
}
