import path from 'node:path';
import {stat} from 'node:fs/promises';
import {createHash,createPrivateKey,createPublicKey,generateKeyPairSync,sign,verify} from 'node:crypto';
import {createOnce,directory,failure,hasMarkerInAncestors,names,overlaps,readJson,scanNames} from './agent-exchange-store.mjs';

const identityFile='owner.private.json',roomFile='a2acraft-pair-v1.json';
const fingerprint=/^[a-f0-9]{64}$/;
const requestId=/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const filePattern=/^ax-([a-f0-9]{64})-q\.json$/;
const version=1,defaultTTL=86400,minTTL=60,maxTTL=604800;
const utcLimit=300000;
const dayMilliseconds=86400000;
const recentDays=8;
const scanConcurrency=12,scanDirectoryEntries=4096,scanPeerEntries=4096;
const shareErrors=new Set(['UNAVAILABLE','EACCES','EPERM','ENOENT','ENOTDIR','ESTALE','EIO','EROFS','ENOSPC','ENOTSUP']);
const bodyKeys=['version','action','id','from','to','text','createdAt','expiresAt','questionHash'];
const err=(code,msg)=>{throw failure(code,msg);};
const keys=(value,expected)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===expected.length&&expected.every(key=>Object.hasOwn(value,key));
const sha=value=>createHash('sha256').update(value).digest('hex');
const encodeBody=body=>Buffer.from(JSON.stringify(['a2acraft.exchange.v1',...bodyKeys.map(k=>body[k])]));
const keyFor=(sender,id)=>sha(sender+'\0'+id);
const codepoints=(value,length)=>typeof value==='string'&&value.length<=2*length&&[...value].length<=length;
const validText=(value,length,optional=false)=>codepoints(value,length)&&(optional||value.trim().length>0)&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value);
const validName=value=>validText(value,80)&&!/[\r\n\t]/.test(value);
const publicPeer=card=>({id:card.id,name:card.name});

function parseCard(card,code='INVALID_ARGUMENT'){
  if(!keys(card,['version','id','name','publicKey'])||card.version!==version||!fingerprint.test(card.id)||
    !validName(card.name)||typeof card.publicKey!=='string'||card.publicKey.length>128)err(code,'Invalid contact card.');
  try{
    const der=Buffer.from(card.publicKey,'base64'),key=createPublicKey({key:der,format:'der',type:'spki'});
    if(key.asymmetricKeyType!=='ed25519'||key.export({format:'der',type:'spki'}).toString('base64')!==card.publicKey||sha(der)!==card.id)throw Error();
    return key;
  }catch{err(code,'Invalid contact public key or fingerprint.');}
}
function newOwner(name){
  if(!validName(name))err('INVALID_ARGUMENT','Enter a name of 1 to 80 characters.');
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const der=publicKey.export({format:'der',type:'spki'});
  return {card:{version,id:sha(der),name,publicKey:der.toString('base64')},secret:privateKey.export({format:'der',type:'pkcs8'}).toString('base64')};
}

async function loadOwner(profileDir,command,args){
  if(command==='init'&&typeof profileDir==='string'&&path.isAbsolute(profileDir)){
    // Validate the nearest existing ancestor before creating any directories.
    let parent=path.resolve(profileDir);
    while(!await directory(parent))parent=path.dirname(parent);
    if(await hasMarkerInAncestors(await directory(parent),roomFile))err('INVALID_ARGUMENT','Keep the private profile outside exchange folders.');
  }
  const profile=await directory(profileDir,{create:command==='init'});
  if(!profile)return null;
  if(await hasMarkerInAncestors(profile,roomFile))err('INVALID_ARGUMENT','Keep the private profile outside exchange folders.');
  const info=await stat(profile);
  if((info.mode&0o022)!==0||(typeof process.getuid==='function'&&info.uid!==process.getuid()))
    err('INVALID_ARGUMENT','The private profile must be owner-controlled.');
  const identity=path.join(profile,identityFile);
  let value=await readJson(identity);
  if(value===undefined&&command==='init'){
    if(await hasMarkerInAncestors(path.dirname(profile),identityFile))err('INVALID_ARGUMENT','Choose a separate owner profile.');
    const entries=await names(profile);
    if(entries.some(e=>e.name!==identityFile&&e.name!=='.DS_Store'&&!/^\.exchange-[a-f0-9-]+\.tmp$/.test(e.name)))
      err('CONFLICT','Initialize an empty private directory, or restore the original owner profile.');
    const proposed=newOwner(args.name);
    value=await createOnce(identity,proposed);
  }
  if(value===undefined)return null;
  if(!keys(value,['card','secret'])||typeof value.secret!=='string'||value.secret.length>128)err('INVALID_RECORD','Invalid owner identity.');
  const key=parseCard(value.card,'INVALID_RECORD');
  let secret;
  try{
    secret=createPrivateKey({key:Buffer.from(value.secret,'base64'),format:'der',type:'pkcs8'});
    if(createPublicKey(secret).export({type:'spki',format:'der'}).toString('base64')!==value.card.publicKey)throw Error();
  }catch{err('INVALID_RECORD','Invalid private owner key.');}
  if(command==='init'&&value.card.name!==args.name)err('ALREADY_INITIALIZED','This profile already has a different owner name.');
  return {profile,card:value.card,key,secret};
}

const peerListDir=owner=>path.join(owner.profile,'contacts');
const roomMarker=(a,b)=>({version,peers:[a,b].sort()});
function checkRoom(record,marker){
  if(!keys(record,['version','peers'])||record.version!==version||!Array.isArray(record.peers)||record.peers.length!==2||!record.peers.every((p,i)=>p===marker.peers[i]))
    err('CONFLICT','This folder does not match the selected pair.');
}
async function roomPath(owner,candidate){
  const folder=await directory(candidate);
  if(!folder)err('UNAVAILABLE','The private exchange folder is unavailable.');
  if(overlaps(owner.profile,folder)||await hasMarkerInAncestors(folder,identityFile))
    err('INVALID_ARGUMENT','Keep private profiles and the exchange folder separate.');
  return folder;
}
async function pair(owner,{card,folder}){
  parseCard(card);
  if(card.id===owner.card.id)err('INVALID_ARGUMENT','Choose a different owner.');
  folder=await roomPath(owner,folder);
  const contacts=await directory(peerListDir(owner),{create:true});
  const recordFile=path.join(contacts,card.id+'.json');
  const existing=await readJson(recordFile);
  const matches=v=>keys(v,['card','folder'])&&v.folder===folder&&v.card?.id===card.id&&v.card?.name===card.name&&v.card?.publicKey===card.publicKey&&v.card.version===version;
  if(existing!==undefined&&!matches(existing))err('CONFLICT','This peer is already paired with another contact or folder.');
  const marker=roomMarker(owner.card.id,card.id);
  const markerFile=path.join(folder,roomFile);
  let stored=await readJson(markerFile);
  if(stored===undefined){
    if(await hasMarkerInAncestors(path.dirname(folder),roomFile))err('INVALID_ARGUMENT','Use a separate folder for each pair.');
    // A newly paired folder is dedicated to two owners. In particular, an
    // enclosing folder containing another user's profile cannot become one.
    const entries=await names(folder);
    if(entries.some(e=>!/^\.exchange-[a-f0-9-]+\.tmp$/.test(e.name)&&!['.DS_Store',roomFile].includes(e.name)))
      err('CONFLICT','Choose an empty private folder for a new pair.');
    stored=await createOnce(markerFile,marker,{transport:true});
  }
  checkRoom(stored,marker);
  const winner=await createOnce(recordFile,{card,folder});
  if(!matches(winner))err('CONFLICT','The peer was paired with another contact or folder.');
  return {peer:publicPeer(card)};
}

async function loadPeer(owner,id){
  if(typeof id!=='string'||!fingerprint.test(id))err('INVALID_ARGUMENT','Supply a peer fingerprint.');
  const contacts=await directory(peerListDir(owner));
  const value=contacts?await readJson(path.join(contacts,id+'.json')):undefined;
  if(value===undefined)err('UNKNOWN_PEER','This owner has not paired that peer.');
  if(!keys(value,['card','folder'])||value.card?.id!==id||typeof value.folder!=='string')err('INVALID_RECORD','Invalid stored contact.');
  return {...value,key:parseCard(value.card,'INVALID_RECORD')};
}
async function peers(owner){
  const contacts=await directory(peerListDir(owner));
  if(!contacts)return [];
  const entries=await names(contacts,256);
  const result=[];
  for(const entry of entries){
    if(entry.file&&/^[a-f0-9]{64}\.json$/.test(entry.name))result.push(await loadPeer(owner,entry.name.slice(0,-5)));
  }
  return result.sort((a,b)=>a.card.id.localeCompare(b.card.id));
}
async function channel(owner,peer,write=false,cached=false){
  let folder=null;
  if(!cached){
    folder=await roomPath(owner,peer.folder);
    if(folder!==peer.folder)err('CONFLICT','The paired folder path has changed.');
    const marker=await readJson(path.join(folder,roomFile));
    if(marker===undefined)err('UNAVAILABLE','The paired folder has not synchronized.');
    checkRoom(marker,roomMarker(owner.card.id,peer.card.id));
  }
  const ledgers=await directory(path.join(owner.profile,'records'),{create:write});
  const ledger=ledgers?await directory(path.join(ledgers,peer.card.id),{create:write}):null;
  const [localMessages,remoteMessages]=await Promise.all([ledger?directory(path.join(ledger,'messages')):null,
    folder?directory(path.join(folder,'messages')):null]);
  return {owner,peer,folder,ledger,localMessages,remoteMessages};
}

function checkedEnvelope(ch,envelope,slot,kind,question){
  const bad=()=>err('INVALID_RECORD','Invalid signed exchange record.');
  if(!keys(envelope,['body','signature'])||typeof envelope.signature!=='string'||envelope.signature.length!==88)bad();
  const b=envelope.body;
  if(!keys(b,bodyKeys)||b.version!==version||typeof b.id!=='string'||!requestId.test(b.id)||
    ![ch.owner.card.id,ch.peer.card.id].includes(b.from)||![ch.owner.card.id,ch.peer.card.id].includes(b.to)||b.from===b.to||
    !Number.isSafeInteger(b.createdAt)||!Number.isSafeInteger(b.expiresAt)||b.createdAt<=0||b.createdAt>Date.now()+utcLimit||b.createdAt>=b.expiresAt)bad();
  if(kind==='q'){
    const ttl=b.expiresAt-b.createdAt;
    if(b.action!=='question'||b.questionHash!==null||!validText(b.text,4000)||ttl%1000||ttl<minTTL*1000||ttl>maxTTL*1000||keyFor(b.from,b.id)!==slot)bad();
  }else{
    const q=question.body;
    if(b.id!==q.id||b.from!==q.to||b.to!==q.from||b.expiresAt!==q.expiresAt||b.createdAt<q.createdAt||b.questionHash!==sha(encodeBody(q)))bad();
    if(kind==='s'?(b.action!=='received'||b.text!==''):(!['answer','decline'].includes(b.action)||!validText(b.text,4000,b.action==='decline')))bad();
  }
  const sig=Buffer.from(envelope.signature,'base64');
  if(sig.length!==64||sig.toString('base64')!==envelope.signature||!verify(null,encodeBody(b),b.from===ch.owner.card.id?ch.owner.key:ch.peer.key,sig))bad();
  return envelope;
}
function signed(ch,body){return {body,signature:sign(null,encodeBody(body),ch.owner.secret).toString('base64')};}
const recordName=(slot,kind)=>'ax-'+slot+'-'+kind+'.json';
const dateBucket=at=>new Date(at).toISOString().slice(0,10);
const recentCutoff=now=>(Math.floor(now/dayMilliseconds)-recentDays)*dayMilliseconds;

async function ensureLedger(ch){
  ch.ledger??=await directory(path.join(ch.owner.profile,'records',ch.peer.card.id),{create:true});
  return ch.ledger;
}

async function ensureCollection(ch,folder,relative){
  const sharedMode=folder===ch.folder?(await stat(folder)).mode&0o2770:undefined;
  let current=folder;
  for(const segment of relative)current=await directory(path.join(current,segment),{create:true,sharedMode});
  return current;
}

async function indexQuestion(ch,folder,slot,question){
  const index=await ensureCollection(ch,folder,['active',dateBucket(question.body.createdAt)]);
  await createOnce(path.join(index,recordName(slot,'q')),{version},{transport:folder===ch.folder});
}

async function record(ch,slot,kind,question,legacy=question?.legacy??false,{remoteOnly=false}={}){
  const file=recordName(slot,kind);
  const localPath=legacy?ch.ledger:ch.localMessages,remotePath=legacy?ch.folder:ch.remoteMessages;
  const [local,remote]=await Promise.all([localPath?readJson(path.join(localPath,file)):undefined,
    remotePath?readJson(path.join(remotePath,file)):undefined]);
  for(const item of [local,remote])if(item!==undefined)checkedEnvelope(ch,item,slot,kind,question?.envelope);
  if(local!==undefined&&remote!==undefined&&local.signature!==remote.signature)err('CONFLICT','The stored copies disagree.');
  if(remote!==undefined&&local===undefined){
    const ledger=await ensureLedger(ch);
    const localFolder=legacy?ledger:ch.localMessages??=await ensureCollection(ch,ledger,['messages']);
    // Publish the private index first so a failed cache write can be retried by a later scan.
    if(!legacy&&kind==='q'&&remote.body.createdAt>=recentCutoff(Date.now()))await indexQuestion(ch,ledger,slot,remote);
    const saved=await createOnce(path.join(localFolder,file),remote);
    if(checkedEnvelope(ch,saved,slot,kind,question?.envelope).signature!==remote.signature)err('CONFLICT','The stored copies disagree.');
  }
  return remoteOnly?remote:remote??local;
}

async function findQuestion(ch,slot){
  const current=await record(ch,slot,'q');
  if(current)return {envelope:current,legacy:false};
  const legacy=await record(ch,slot,'q',undefined,true);
  return legacy?{envelope:legacy,legacy:true}:null;
}

async function publish(ch,slot,kind,candidate,question,equivalent,legacy=question?.legacy??false){
  const filename=recordName(slot,kind);
  // Persist the winning local intent before transport. Retry republishes the
  // same signed bytes, including after a crash or concurrently invoked CLIs.
  const ledger=await ensureLedger(ch);
  const localFolder=legacy?ledger:ch.localMessages??=await ensureCollection(ch,ledger,['messages']);
  const local=checkedEnvelope(ch,await createOnce(path.join(localFolder,filename),candidate),slot,kind,question?.envelope);
  if(!equivalent(local.body))err('CONFLICT','That request ID already has different content.');
  if(!legacy&&kind==='q'&&local.body.createdAt>=recentCutoff(Date.now()))await indexQuestion(ch,ledger,slot,local);
  const transport=legacy?ch.folder:ch.remoteMessages??=await ensureCollection(ch,ch.folder,['messages']);
  const sent=checkedEnvelope(ch,await createOnce(path.join(transport,filename),local,{transport:true}),slot,kind,question?.envelope);
  if(sent.signature!==local.signature)err('CONFLICT','The transport already contains a different record.');
  if(!legacy&&kind==='q'&&local.body.createdAt>=recentCutoff(Date.now()))await indexQuestion(ch,ch.folder,slot,local);
  return local;
}
async function details(ch,slot,q){
  const [response,receipt]=await Promise.all([record(ch,slot,'r',q),record(ch,slot,'s',q)]);
  const b=q.envelope.body,r=response?.body;
  return {id:b.id,peer:ch.peer.card.id,peerName:ch.peer.card.name,direction:b.from===ch.owner.card.id?'outgoing':'incoming',
    state:r?(r.action==='answer'?'answered':'declined'):Date.now()>=b.expiresAt?'expired':'pending',
    question:b.text,response:r?.text??null,createdAt:b.createdAt,expiresAt:b.expiresAt,
    receivedAt:receipt?.body.createdAt??null,respondedAt:r?.createdAt??null};
}

function latestActivity(row){
  return Math.max(row.createdAt,row.receivedAt??0,row.respondedAt??0,row.state==='expired'?row.expiresAt:0);
}
async function respond(ch,slot,q,kind,action,text){
  const b=q.envelope.body,old=await record(ch,slot,kind,q),same=other=>other.action===action&&other.text===text;
  if(old&&!same(old.body))err('CONFLICT','A different response already exists.');
  if(!old&&Date.now()>=b.expiresAt)err('EXPIRED','This question has expired.');
  const createdAt=Math.max(Date.now(),b.createdAt);
  if(!old&&createdAt>=b.expiresAt)err('EXPIRED','This question has expired.');
  const candidate=old??signed(ch,{version,action,id:b.id,from:b.to,to:b.from,text,createdAt,expiresAt:b.expiresAt,questionHash:sha(encodeBody(b))});
  await publish(ch,slot,kind,candidate,q,same);
}

async function scanChannel(ch,markRead){
  const candidates=new Map(),items=[];
  const now=Date.now(),cutoff=recentCutoff(now);
  let entriesRemaining=scanPeerEntries;
  const dates=[];
  for(let day=cutoff;day<=now+utcLimit;day+=dayMilliseconds)dates.push(dateBucket(day));
  for(const folder of [ch.folder,ch.ledger].filter(Boolean)){
    const collect=async (source,legacy)=>{
      if(!source)return;
      const scanned=await scanNames(source,entry=>{
        const match=entry.file&&filePattern.exec(entry.name);
        if(match&&(!legacy||!candidates.has(match[1])))candidates.set(match[1],legacy);
      },Math.min(scanDirectoryEntries,entriesRemaining));
      entriesRemaining-=scanned;
    };
    await collect(folder,true);
    const active=await directory(path.join(folder,'active'));
    if(active){
      for(const date of dates)await collect(await directory(path.join(active,date)),false);
    }
  }
  const inspect=async ([slot,legacy])=>{
    try{
      const envelope=await record(ch,slot,'q',undefined,legacy);
      if(!envelope||envelope.body.createdAt<cutoff)return null;
      const q={envelope,legacy};
      if(markRead&&(envelope.body.to!==ch.owner.card.id||Date.now()>=envelope.body.expiresAt))return null;
      let item=await details(ch,slot,q);
      if(markRead){
        const shouldAcknowledge=item.receivedAt||item.state==='pending';
        if(shouldAcknowledge&&!await record(ch,slot,'s',q,legacy,{remoteOnly:true})){
          await respond(ch,slot,q,'s','received','');
          item=await details(ch,slot,q);
        }
        if(item.state!=='pending')return null;
      }
      if(!ch.folder)item.cached=true;
      return item;
    }catch(error){
      // Quarantine a malformed exchange as a whole, even if only its response
      // was damaged. Never treat a damaged terminal response as pending.
      if(!['INVALID_RECORD','CONFLICT','EXPIRED'].includes(error.code))throw error;
      return null;
    }
  };
  const entries=[...candidates];
  for(let i=0;i<entries.length;i+=scanConcurrency){
    // Limit open files and wait for any receipt writes before falling back to a cache.
    const batch=await Promise.allSettled(entries.slice(i,i+scanConcurrency).map(inspect));
    for(const outcome of batch){
      if(outcome.status==='rejected')throw outcome.reason;
      if(outcome.value)items.push(outcome.value);
    }
  }
  return items;
}

async function listRequests(owner,contacts,markRead){
  const requests=[],unavailablePeers=[],limitedPeers=[];
  for(const peer of contacts){
    try{
      const ch=await channel(owner,peer,markRead);
      requests.push(...await scanChannel(ch,markRead));
    }catch(error){
      if(!shareErrors.has(error.code)&&!['CONFLICT','INVALID_ARGUMENT','INVALID_RECORD','LIMIT'].includes(error.code))throw error;
      unavailablePeers.push(peer.card.id);
      if(error.code==='LIMIT')limitedPeers.push(peer.card.id);
      else if(!markRead){
        // The UI can still show prior, locally retained evidence for that peer.
        // A cached row never implies that we contacted or acknowledged a peer.
        const ch=await channel(owner,peer,false,true);
        try{requests.push(...await scanChannel(ch,false));}
        catch(cacheError){
          if(cacheError.code!=='LIMIT')throw cacheError;
          limitedPeers.push(peer.card.id);
        }
      }
    }
  }
  // The observer follows changes. Keep the agent's inbox in question creation order.
  requests.sort((a,b)=>(markRead?0:latestActivity(b)-latestActivity(a))||
    b.createdAt-a.createdAt||a.peer.localeCompare(b.peer)||a.id.localeCompare(b.id)||a.direction.localeCompare(b.direction));
  return {requests,...unavailablePeers.length&&{unavailablePeers},...limitedPeers.length&&{limitedPeers}};
}

async function readStatus(ch,id,direction){
  const slots=[];
  if(direction!=='incoming')slots.push(keyFor(ch.owner.card.id,id));
  if(direction!=='outgoing')slots.push(keyFor(ch.peer.card.id,id));
  let found;
  for(const slot of slots){
    const q=await findQuestion(ch,slot);
    if(!q)continue;
    if(found)err('CONFLICT','Both directions use that ID. Specify direction on ambiguous status.');
    found=await details(ch,slot,q);
    if(!ch.folder)found.cached=true;
  }
  return found;
}

async function execute(profileDir,command,args){
  const supported=['init','card','pair','peers','ask','inbox','answer','decline','status','overview'];
  if(!supported.includes(command)||!args||typeof args!=='object'||Array.isArray(args))err('INVALID_ARGUMENT','Invalid exchange command or arguments.');
  const owner=await loadOwner(profileDir,command,args);
  if(!owner){
    if(command==='overview')return {initialized:false,card:null,peers:[],requests:[]};
    err('NOT_INITIALIZED','Initialize this owner profile first.');
  }
  if(command==='init'||command==='card')return {card:owner.card};
  if(command==='pair')return pair(owner,args);
  if(['overview','inbox','peers'].includes(command)){
    const contacts=await peers(owner),list=contacts.map(p=>publicPeer(p.card));
    if(command==='peers')return {peers:list};
    const result=await listRequests(owner,contacts,command==='inbox');
    if(command==='inbox')return result;
    return {initialized:true,card:owner.card,peers:list,...result};
  }
  const {id}=args;
  if(typeof id!=='string'||!requestId.test(id))err('INVALID_ARGUMENT','Supply a valid request ID (1 to 64 ASCII characters).');
  const peer=await loadPeer(owner,args.peer);
  if(command==='status'){
    if(args.direction!==undefined&&!['incoming','outgoing'].includes(args.direction))err('INVALID_ARGUMENT','Invalid request direction.');
    let request;
    try{request=await readStatus(await channel(owner,peer),id,args.direction);}
    catch(error){
      if(!shareErrors.has(error.code))throw error;
      request=await readStatus(await channel(owner,peer,false,true),id,args.direction);
      if(!request)throw error;
    }
    if(!request)err('NOT_FOUND','No matching request.');
    return {request};
  }
  const ch=await channel(owner,peer,true);
  const outgoing=keyFor(owner.card.id,id),incoming=keyFor(ch.peer.card.id,id);
  if(command==='ask'){
    const text=args.text,ttl=args.ttlSeconds===undefined?defaultTTL:args.ttlSeconds;
    if(!validText(text,4000)||!Number.isInteger(ttl)||ttl<minTTL||ttl>maxTTL)err('INVALID_ARGUMENT','Check the question text and lifetime.');
    const previous=await findQuestion(ch,outgoing);
    const old=previous?.envelope;
    const same=b=>b.text===text&&b.expiresAt-b.createdAt===ttl*1000;
    if(old&&!same(old.body))err('CONFLICT','This request ID already represents another question.');
    const createdAt=Date.now();
    const candidate=old??signed(ch,{version,action:'question',id,from:owner.card.id,to:ch.peer.card.id,text,createdAt,expiresAt:createdAt+ttl*1000,questionHash:null});
    const legacy=previous?.legacy??false;
    const envelope=await publish(ch,outgoing,'q',candidate,null,same,legacy);
    return {request:await details(ch,outgoing,{envelope,legacy})};
  }
  const text=command==='decline'&&args.text===undefined?'':args.text;
  if(!validText(text,4000,command==='decline'))err('INVALID_ARGUMENT','Supply valid response text.');
  const q=await findQuestion(ch,incoming);
  if(!q)err('NOT_FOUND','No matching incoming request.');
  await details(ch,incoming,q);
  await respond(ch,incoming,q,'r',command,text);
  return {request:await details(ch,incoming,q)};
}

const knownCodes=new Set(['INVALID_ARGUMENT','NOT_INITIALIZED','ALREADY_INITIALIZED','UNKNOWN_PEER','NOT_FOUND','CONFLICT','EXPIRED','INVALID_RECORD','UNAVAILABLE','LIMIT']);
export async function agentExchange(profileDir,command,args={}){
  try{return await execute(profileDir,command,args);}
  catch(error){if(knownCodes.has(error.code))throw error;throw failure('UNAVAILABLE','Exchange storage is unavailable.');}
}
