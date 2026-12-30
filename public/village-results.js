import {readersSummary} from './village-readers.js';
import {proposals} from './village-workshop.js';
import {getLocale} from './i18n.js';
import {fileProgress, harvest} from './village-harvest.js';
import {horizon, paintVillage} from './village-horizon.js';

const say = (ja,en) => getLocale()==='en' ? en : ja;
const labels = {
  shop:['工房','Workshop'], field:['畑','Field'], bridge:['橋','Bridge'], light:['灯台','Lighthouse'],
};
const reasons = {
  shop:['ファイルを保存','File saved'], field:['一人で仕事を完了','Solo job finished'],
  bridge:['仲間と仕事を完了','Team job finished'], light:['PRをマージ','PR merged'],
};
const words = (table,key) => say(...table[key]);
function element(tag,text,cls) {
  const node = document.createElement(tag);
  if (text) node.textContent=text;
  if (cls) node.className=cls;
  return node;
}
function button(label,click,cls) {
  const node=element('button',label,cls);
  node.type='button';
  node.onclick=click;
  return node;
}
function summary(progress,counts,offline) {
  if (offline) return say('接続を確認 · 前回の記録','Offline · last known records');
  if (progress.phase==='stopped') return say('作業が停止 · 会話を確認','Stopped · check this chat');
  if (progress.phase==='busy') return say('作業中 · 完了を待っています','Working · awaiting results');
  if (progress.fresh) return say('工房に成果物を保存しました','Work saved in the workshop');
  if (progress.workshop) return say('この工房に以前の成果があります','Earlier work in this workshop');
  if (progress.permit) return say('ファイルを作ると工房が建ちます','Save a file to build a workshop');
  const names=Object.keys(counts).filter(k=>counts[k]).map(k=>words(labels,k));
  return names.join(say('・',' · '));
}

// Only a user's click opens a viewer. Rendering reads the app's current data,
// never fetches folders, runs a provider, changes the draft or starts a chat.
export function createVillageResults({read, openFiles, openChat, openTask, openProject}) {
  const strip=element('section');
  strip.id='work-horizon';
  strip.hidden=true;
  const tiny=horizon(), status=element('strong'), caption=element('small'), copy=element('span');
  status.setAttribute('role','status');
  copy.append(status,caption);
  const browse=button('',show);
  browse.id='work-results-open';
  browse.append(tiny,copy);
  const direct=button('',()=>{
    const {chat,offline}=read();
    if (!chat || offline || chat.id!==direct.dataset.chat) return;
    const p=fileProgress(chat);
    if (p.workshop && p.phase!=='busy') openFiles(chat.id,p.fresh ? chat.activity.id : null);
  });
  direct.id='work-results-current';
  direct.setAttribute('aria-haspopup','dialog');
  strip.append(browse,direct);
  document.querySelector('#grid').before(strip);

  const mapButton=button('',show);
  mapButton.id='village-results-open';
  mapButton.hidden=true;
  const thumb=horizon(), mapLabel=element('span');
  mapButton.append(thumb,mapLabel);
  document.querySelector('#village-work-board > header')?.append(mapButton);
  for (const b of [mapButton,browse]) b.setAttribute('aria-haspopup','dialog');

  const dialog=element('dialog'), heading=element('h2'), close=button('',()=>dialog.close());
  dialog.id='work-results';
  heading.id='work-results-heading';
  dialog.setAttribute('aria-labelledby',heading.id);
  const top=element('header'), scene=horizon(), tally=element('div',null,'harvest-tally');
  top.append(heading,close);
  const search=element('input'), hint=element('aside'), list=element('div',null,'harvest-list');
  search.type='search';
  search.autocomplete='off';
  dialog.append(top,scene,tally,search,hint,list);
  document.body.append(dialog);
  let previous='', current, limit;
  function show() {
    search.value='';
    limit=25;
    previous='';
    dialog.showModal();
    render();
    list.scrollTop=0;
    close.focus({preventScroll:true});
  }
  function follow(row,source=false,note=false) {
    const {chats,state,offline}=read();
    const live=harvest(chats,state).rows.find(r=>r.key===row.key);
    if (!live || live.id!==row.id || live.jobId!==row.jobId) return render();
    if (row.kind==='shop' && !source) {
      if (note && (!row.note || row.note!==live.note)) return render();
      if (!offline && fileProgress(chats.find(c=>c.id===row.id)).phase!=='busy')
        openFiles(row.id,null,note?row.note:undefined);
      return;
    }
    dialog.close();
    if (row.kind==='shop') openChat(row.id);
    else if (row.kind==='light') openProject(row.id,row.jobId);
    else openTask(row.id);
  }
  function entry(row) {
    const line=element('article'), info=element('div');
    const title=row.title || row.owner || words(labels,row.kind);
    const date=row.at ? new Date(row.at).toLocaleDateString(getLocale()) : '';
    info.append(element('strong',title),element('small',
      [words(labels,row.kind),words(reasons,row.kind),row.owner,date].filter(Boolean).join(' · ')));
    if (row.deliveries) info.append(element('small',say('この工房で納品 '+row.deliveries+'回',row.deliveries+' deliveries here')));
    if (row.report) info.append(element('p',readersSummary(row.report),'harvest-report'));
    if (row.note) {
      const resume=button(say('文書を開く','Open document'),()=>follow(row,false,true),'harvest-note');
      resume.setAttribute('aria-haspopup','dialog');
      resume.setAttribute('aria-label',resume.textContent+' · '+title);
      resume.disabled=current.offline || current.busy.has(row.id);
      info.append(resume);
    }
    line.append(info);
    if (row.kind==='shop') line.append(button(say('会話','Chat'),()=>follow(row,true)));
    const action=button(row.kind==='shop'?say('成果物','Files'):say('記録','Record'),()=>follow(row),'harvest-primary');
    action.setAttribute('aria-label',action.textContent+' · '+title);
    if(row.kind==='shop'){
      action.setAttribute('aria-haspopup','dialog');
      action.disabled=current.offline || current.busy.has(row.id);
      if (action.disabled) action.textContent=current.offline?say('未接続','Offline'):say('作業中','Busy');
    }
    line.append(action);
    return line;
  }
  function drawList() {
    const {rows,link}=current;
    const q=search.value.trim().normalize('NFKC').toLowerCase();
    const visible=rows.filter(r=>[r.title,r.owner,words(labels,r.kind)].join(' ').normalize('NFKC').toLowerCase().includes(q));
    const suggest=link && !q;
    hint.hidden=!suggest;
    hint.replaceChildren();
    if (suggest) {
      hint.append(element('strong',say('「'+link.term+'」が共通する工房','Workshops sharing “'+link.term+'”')),
        element('p',say('題名に同じ言葉があります。成果を見比べてみませんか？','Both titles contain this term. Compare the results?')));
    }
    const pair=suggest ? link.pair : [];
    const ordered=pair.concat(visible.filter(r=>!pair.includes(r)));
    list.replaceChildren(...ordered.slice(0,limit).map(entry));
    if (!ordered.length) list.append(element('p',say('該当する記録はありません。','No matching records.')));
    if (ordered.length>limit) list.append(button(say('もっと見る','Show more'),()=>{
      const index=limit;
      limit+=25;
      drawList();
      list.children[index]?.querySelector('button')?.focus();
    }));
  }
  search.oninput=()=>{limit=25;drawList();list.scrollTop=0;};
  function render() {
    const {chats,chat,state,offline}=read();
    const {counts,rows,link}=harvest(chats,state);
    const p=fileProgress(chat);
    const any=rows.length>0;
    const count=rows.reduce((n,row)=>n+(row.deliveries||0),0);
    const home=rows.find(r=>r.kind==='shop' && r.id===chat?.id);
    mapButton.hidden=!any;
    strip.hidden=!any && !p.permit;
    if (!strip.hidden) {
      paintVillage(tiny,counts,count);
      paintVillage(thumb,counts,count);
      const message=summary(p,counts,offline);
      if (status.textContent!==message) status.textContent=message;
      const votes=home?.report && proposals(home.report).conflict;
      caption.textContent=(votes ? say('住民から二つの案','Two suggestions')
        : home?.deliveries ? say('村の発展と成果 · 納品'+home.deliveries+'回','Village results · '+home.deliveries)
        : say('村の発展と成果 ','Village results ')+rows.length)+' ›';
      mapLabel.textContent=say('発展 ','Results ')+rows.length;
      direct.hidden=!p.workshop || offline || p.phase==='busy';
      direct.dataset.chat=chat?.id || '';
      direct.textContent=p.fresh?say('成果物を開く','Open work'):say('以前の成果','Past work');
    }
    if (!dialog.open) return;
    const busy=new Set(chats.filter(c=>fileProgress(c).phase==='busy').map(c=>c.id));
    const signature=JSON.stringify([getLocale(),rows,offline,[...busy]]);
    if(previous===signature) return;
    previous=signature;
    current={rows,link,offline,busy};
    heading.textContent=say('仕事で育った村','The village you built')+
      (count ? say(' · 納品'+count+'回',' · '+count+' deliveries') : '');
    close.textContent=say('閉じる','Close');
    paintVillage(scene,counts,count);
    tally.replaceChildren(...Object.entries(counts).map(([key,count])=>{
      const item=element('span');
      item.dataset.built=String(count>0);
      item.append(element('strong',words(labels,key)+' '+count),element('small',words(reasons,key)));
      return item;
    }));
    search.placeholder=say('仕事の題名・担当・建物を検索','Find a title, resident or landmark');
    search.setAttribute('aria-label',search.placeholder);
    drawList();
  }
  return {render};
}
