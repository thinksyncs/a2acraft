import {getLocale} from './i18n.js';
import {organizeNote, proposals, readingChoice} from './village-workshop.js';

const say=(ja,en)=>getLocale()==='en'?en:ja;
function node(tag,text,cls) {
  const n=document.createElement(tag);
  if (text) n.textContent=text;
  if (cls) n.className=cls;
  return n;
}
function button(label,click) {
  const b=node('button',label);
  b.type='button';
  b.onclick=click;
  return b;
}

export function readersSummary(r) {
  const {conflict,chapter,queue}=proposals(r);
  if (conflict) return say('意見が分かれています · '+r.groups+'章に未完了 '+r.left+'件',
    'Two proposals · '+r.left+' open tasks in '+r.groups+' sections');
  if (queue) return say('ハルが未完了 '+r.left+'件を整理','Haru found '+r.left+' open tasks');
  if (chapter && r.heads<2) return say('シオリが見出しの追加を提案','Shiori suggests adding headings');
  if (r.heads) return say('シオリが目次を作成 · '+r.heads+'章','Shiori indexed '+r.heads+' sections');
  return say('整理済み · 未完了の項目なし','Checked · no open tasks');
}

// The two residents use the same document the user has already opened.
// No prompt, excerpt, line number or filename is written to storage.
export function readingDesk(panel,source,id,version) {
  const {sections,pending,report:r}=organizeNote(source);
  const {chapter,queue,conflict}=proposals(r);
  if (!sections.length && !queue && !chapter) return false;
  const desk=node('section',null,'reading-desk'), banner=node('strong'), choices=node('div',null,'reading-choices');
  const links=node('div',null,'reading-links'), pre=node('pre',source);
  const key='a2acraft.workshop.reading.'+id;
  let mode='none';
  try { mode=readingChoice(r,version,JSON.parse(localStorage.getItem(key))); } catch {}
  desk.append(banner);
  if (sections.length || chapter) desk.append(node('p',r.heads<2 && chapter
    ? say('司書シオリ「本文が'+r.lines+'行あります。見出しを増やすと、続きが探しやすくなります」',
        'Shiori · Add headings to make these '+r.lines+' lines easier to revisit.')
    : chapter
      ? say('司書シオリ「'+r.heads+'章あります。前後の流れが分かるよう、章の順で読みませんか？」',
          'Shiori · Keep the '+r.heads+' sections in order for context.')
      : say('司書シオリ「'+r.heads+'章の目次を作りました」','Shiori · Indexed '+r.heads+' sections.')));
  if (queue) desk.append(node('p',r.groups>=2
    ? say('段取り係ハル「'+r.groups+'章を行き来するより、残り'+r.left+'件を一緒に片付けたいな」',
        'Haru · Let’s gather '+r.left+' open tasks across '+r.groups+' sections in one place.')
    : say('段取り係ハル「未完了の'+r.left+'件から始めませんか？」',
        'Haru · Start with the '+r.left+' open tasks?')));
  const rows=source.split(/\r\n?|\n/);
  function jump(line) {
    const target=node('mark',rows[line-1]);
    target.tabIndex=-1;
    pre.replaceChildren(rows.slice(0,line-1).join('\n')+(line>1?'\n':''),target,
      (line<rows.length?'\n':'')+rows.slice(line).join('\n'));
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
  }
  function choose(next) {
    mode=next;
    try { localStorage.setItem(key,JSON.stringify({version,mode})); } catch {}
    draw();
  }
  if (sections.length) choices.append(button(say('章ごとに見る','By section'),()=>choose('sections')));
  if (queue) choices.append(button(say('未完了をまとめる','Open tasks'),()=>choose('pending')));
  const back=button(say('原文のみ','Original'),()=>choose('none'));
  choices.append(back);
  function draw() {
    const byChapter=mode==='sections', byTask=mode==='pending';
    desk.dataset.mode=mode;
    banner.textContent=byChapter?say('シオリの目次から再開','Resume from Shiori’s index')
      :byTask?say('ハルの作業リストから再開','Resume from Haru’s list')
      :conflict?say('二人の意見が分かれています。どこから再開しますか？','Two proposals. Where will you resume?')
      :say('工房からの提案','Workshop suggestions');
    back.hidden=mode==='none';
    const entries=byChapter?sections:byTask?pending:[];
    links.replaceChildren(...entries.slice(0,100).map(({label,line})=>
      button(say(line+'行目','Line '+line)+' · '+label,()=>jump(line))));
    if (entries.length>100) links.append(node('small',say('先頭100件を表示','Showing the first 100 entries')));
    pre.textContent=source;
  }
  desk.append(choices,links);
  panel.append(desk,pre);
  draw();
  return true;
}
