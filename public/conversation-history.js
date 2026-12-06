const text=value=>typeof value==='string'?value:'';
const normalized=value=>text(value).normalize('NFKC').toLocaleLowerCase('ja');

function timestamp(value){
  if(typeof value==='number')return Number.isFinite(value)&&Math.abs(value)<=8640000000000000?value:null;
  // Local date strings do not identify an instant and depend on the device's timezone.
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value))return null;
  const day=value.slice(0,10),midnight=Date.parse(day+'T00:00:00Z');
  if(!Number.isFinite(midnight)||new Date(midnight).toISOString().slice(0,10)!==day)return null;
  const date=Date.parse(value);
  return Number.isFinite(date)?date:null;
}

export function conversationProjectId(chat,links={}){
  return chat.project?.id||links?.[chat.id]||chat.projectContextId||'';
}

// Map a personal chat into its district without turning its persisted record into a project job.
export function districtResidentChat(chat,links){
  const id=conversationProjectId(chat,links);
  return id&&!chat.project?{...chat,project:{id}}:chat;
}

/** Read the app's existing visible transcript without changing saved conversations. */
export function historyEntries(chats,{query='',projects=[],projectId='',links={}}={}){
  const reference=parseConversationLink(query.trim()),projectNames=new Map(projects.map(project=>[project.id,project.name]));
  const terms=reference?[]:normalized(query).trim().split(/\s+/u).filter(Boolean),entries=[],seen=new Set();
  for(const chat of Array.isArray(chats)?chats:[]){
    if(!chat||typeof chat.id!=='string'||!chat.id||seen.has(chat.id))continue;
    if(reference&&!matchesConversationLink(chat,reference))continue;
    const membership=conversationProjectId(chat,links);
    if(projectId&&membership!==projectId)continue;
    const projectName=projectNames.get(membership)||membership;
    const messages=(Array.isArray(chat.messages)?chat.messages:[]).filter(message=>['user','assistant'].includes(message?.role));
    const title=text(chat.title).trim()||'会話',characterName=text(chat.characterName).trim();
    if(terms.length){
      const searchable=normalized([title,characterName,projectName,...messages.map(message=>text(message.text))].join('\n'));
      if(!terms.every(term=>searchable.includes(term)))continue;
    }
    const times=[timestamp(chat.createdAt),timestamp(chat.updatedAt),...messages.map(message=>timestamp(message.createdAt))].filter(value=>value!==null);
    const latestText=messages.findLast(message=>text(message.text).trim());
    const previewCharacters=Array.from(text(latestText?.text).trim().replace(/\s+/gu,' '));
    const preview=previewCharacters.length>160?previewCharacters.slice(0,159).join('')+'…':previewCharacters.join('');
    entries.push({id:chat.id,title,characterName,projectId:membership,projectName,status:text(chat.status)||'idle',updatedAt:times.reduce((latest,time)=>latest===null||time>latest?time:latest,null),messageCount:messages.length,preview});
    seen.add(chat.id);
  }
  // Stable ties preserve existing group order, including legacy undated histories.
  return entries.sort((a,b)=>(b.updatedAt??-Infinity)-(a.updatedAt??-Infinity)||0);
}

// These two schemes only look up conversations available in the current profile.
export function parseConversationLink(value){
  if(typeof value!=='string'||value.length>4096)return null;
  const matched=/^(a2acraft:\/\/conversation\/|codex:\/\/threads\/)([^/?#\s]+)(?:\?message=([^&#\s]+))?$/.exec(value);
  if(!matched)return null;
  try {
    const id=decodeURIComponent(matched[2]),message=matched[3]?decodeURIComponent(matched[3]):null;
    if(id.length>512||message?.length>1024||/[\x00-\x1f\x7f]/.test(id+(message||'')))return null;
    const kind=matched[1].startsWith('codex:')?'codex':'local';
    if(kind==='codex'&&(message||!/^[-\w]+$/.test(id)))return null;
    return {kind,id,message};
  } catch {return null;}
}

export function matchesConversationLink(chat,reference){
  if(reference.kind==='local')return chat.id===reference.id;
  return [chat.threadId,chat.migration?.sourceThreadId,chat.threadRecovery?.fromThreadId].includes(reference.id);
}

export function messageAnchor(message,index){
  if(typeof message.id==='string'&&message.id)return message.id;
  // Detect replacement at the saved position in legacy records without message IDs.
  let digest=2166136261;
  for(const char of message.role+'\n'+text(message.text))digest=Math.imul(digest^char.codePointAt(0),16777619);
  return 'legacy-'+index+'-'+(digest>>>0).toString(16);
}

export function findAnchoredMessage(chat,anchor){
  const index=chat.messages?.findIndex((message,i)=>['user','assistant'].includes(message?.role)&&messageAnchor(message,i)===anchor);
  if(index==null||index<0)return null;
  const message=chat.messages[index];
  return {message,domId:message.id||[chat.id,index,message.role].join(':')};
}

export function quoteText(chat,message,index,excerpt,label){
  if(!excerpt.trim()||!text(message.text).replace(/\r\n?/g,'\n').includes(excerpt.replace(/\r\n?/g,'\n')))return '';
  const escapeId=id=>encodeURIComponent(id).replace(/[()]/g,char=>char==='('? '%28':'%29');
  const url='a2acraft://conversation/'+escapeId(chat.id)+'?message='+escapeId(messageAnchor(message,index));
  const title=label.replace(/[\r\n]+/g,' ').replace(/[\\[\]*_~\x60]/g,'\\$&');
  return '['+title+']('+url+')\n'+excerpt.split(/\r\n?|\n/).map(line=>'> '+line).join('\n');
}
