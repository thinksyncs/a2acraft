// Split user-selected portable exports on session boundaries. Read small byte
// slices, even for a giant single line, and release a finished session before
// reading the next. A bad session never supplies a partial chat to the server.
const MAX_BYTES=16*1024*1024, CHUNK=64*1024, MAX_RECORDS=50000;
const tooLarge='この会話の履歴が上限を超えたためスキップしました。';
const malformed='この会話のJSONL履歴が不正なためスキップしました。';
const assistantText=payload=>(payload.channel==null||['final','commentary'].includes(payload.channel))&&
 (payload.recipient==null||['all','user'].includes(payload.recipient));

async function* lines(file){
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let parts=[],length=0;
 function finish(){
  let row;
  if(length>MAX_BYTES)row={error:tooLarge};
  else{
   const bytes=new Uint8Array(length);let at=0;
   for(const part of parts){bytes.set(part,at);at+=part.length;}
   try{row={line:decoder.decode(bytes)};}catch{row={error:malformed};}
  }
  parts=[];length=0;return row;
 }
 for(let offset=0;offset<file.size;offset+=CHUNK){
  const chunk=new Uint8Array(await file.slice(offset,offset+CHUNK).arrayBuffer());
  for(let start=0;start<chunk.length;){
   const nl=chunk.indexOf(10,start),end=nl<0?chunk.length:nl;
   length+=end-start;
   if(length<=MAX_BYTES)parts.push(chunk.subarray(start,end));
   else parts=[];
   if(nl<0)break;
   yield finish();start=end+1;
  }
 }
 if(length)yield finish();
}

export async function* rolloutSessions(file){
 const encoder=new TextEncoder();
 let records=[],bytes=0,error=null,opened=false,sawData=false,omitted=false;
 function result(){return error?{error}:{text:records.join('\n')};}
 function append(line){
  bytes+=encoder.encode(line).length+(records.length?1:0);
  if(bytes>MAX_BYTES||records.length>=MAX_RECORDS){records=[];error=tooLarge;}
  else records.push(line);
 }
 for await(const row of lines(file)){
  if(row.error){records=[];error=row.error;sawData=true;continue;}
  if(!row.line.trim())continue;
  sawData=true;
  let record;
  try{record=JSON.parse(row.line);}catch{records=[];error=malformed;continue;}
  if(record?.type==='session_meta'){
   if(opened||error)yield result();
   records=[];bytes=0;error=null;opened=true;omitted=false;
  }
  if(!opened||!record||typeof record.type!=='string'||!record.payload||typeof record.payload!=='object'){
   error=malformed;records=[];continue;
  }
  if(error)continue;
  // Skip full tool traces, reasoning and runtime records before the request
  // crosses even the loopback boundary. The server revalidates every message.
  const {type,payload,timestamp}=record;
  let visible;
  if(type==='session_meta'){
   const {id,name,title,timestamp}=payload;visible={id,name,title,timestamp};
  }else if(type==='response_item'&&payload.type==='message'&&(payload.role==='user'||(payload.role==='assistant'&&assistantText(payload)))){
   const {type,role,id,recipient,channel,content}=payload;
   if(!Array.isArray(content)){error=malformed;records=[];continue;}
   visible={type,role,id,recipient,channel,content:content.map(part=>['text','input_text','output_text'].includes(part?.type)?{type:part.type,text:part.text}:{type:'attachment'})};
  }else if(type==='event_msg'&&(['user_message','thread_name_updated'].includes(payload.type)||(payload.type==='agent_message'&&assistantText(payload)))){
   const {type,recipient,channel,message,thread_name,name}=payload;
   visible={type,recipient,channel,message,thread_name,name};
   if([payload.images,payload.local_images,payload.attachments].some(items=>Array.isArray(items)&&items.length))visible.attachments=[{}];
  }
  if(visible)append(JSON.stringify({type,payload:visible,timestamp}));
  else if(!omitted){append('{"type":"response_item","payload":{"type":"omitted"}}');omitted=true;}
 }
 if(opened||error)yield result();
 else if(!sawData)yield {error:malformed};
}
