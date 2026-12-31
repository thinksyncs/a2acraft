import path from 'node:path';
import {constants} from 'node:fs';
import {mkdir,open,opendir,lstat,realpath,link,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

const maxBytes=32768;
export function failure(code,message){return Object.assign(new Error(message),{code});}

// Read one bounded regular file. O_NONBLOCK also avoids hanging on a FIFO.
export async function readJson(file){
  let handle;
  try{
    handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size>maxBytes)throw failure('INVALID_RECORD','Invalid exchange file.');
    const buffer=Buffer.alloc(maxBytes+1);
    let size=0;
    while(size<buffer.length){
      const {bytesRead}=await handle.read(buffer,size,buffer.length-size,null);
      if(!bytesRead)break;
      size+=bytesRead;
    }
    if(size>maxBytes)throw failure('INVALID_RECORD','Exchange file exceeds the size limit.');
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,size)));
  }catch(error){
    if(error.code==='ENOENT')return undefined;
    if(error.code==='ELOOP'||error instanceof SyntaxError||error instanceof TypeError)
      throw failure('INVALID_RECORD','Unreadable exchange record.');
    throw error;
  }finally{await handle?.close();}
}

// link(2) exposes a fully written record in one create-if-absent operation,
// including across separate CLI processes. A successful first writer always wins.
export async function createOnce(file,value,{transport=false}={}){
  const temporary=path.join(path.dirname(file),'.exchange-'+randomUUID()+'.tmp');
  const encoded=JSON.stringify(value)+'\n';
  if(Buffer.byteLength(encoded)>maxBytes)throw failure('LIMIT','Exchange record exceeds the size limit.');
  const handle=await open(temporary,'wx',0o600);
  try{
    try{
      // The shared folder controls membership. Group members can read signed
      // records but only the local owner can read private profile files.
      if(transport)await handle.chmod(0o640);
      await handle.writeFile(encoded,'utf8');
      await handle.sync();
    }finally{await handle.close();}
    try{await link(temporary,file);}catch(error){if(error.code!=='EEXIST')throw error;}
    const stored=await readJson(file);
    if(stored===undefined)throw failure('UNAVAILABLE','Exchange storage changed during publication.');
    return stored;
  }finally{await unlink(temporary).catch(()=>{});}
}

export async function directory(candidate,{create=false,sharedMode}={}){
  if(typeof candidate!=='string'||!path.isAbsolute(candidate)||candidate.includes('\0'))
    throw failure('INVALID_ARGUMENT','An absolute directory path is required.');
  if(create&&sharedMode===undefined)await mkdir(candidate,{recursive:true,mode:0o700});
  if(create&&sharedMode!==undefined){
    let created=false;
    try{await mkdir(candidate,{mode:0o700});created=true;}
    catch(error){if(error.code!=='EEXIST')throw error;}
    if(created){
      // The operator already set this mode on the enclosing shared folder.
      // Apply its group bits to new entries even under a restrictive umask.
      const handle=await open(candidate,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
      try{await handle.chmod(sharedMode);}finally{await handle.close();}
    }
  }
  let stat;
  try{stat=await lstat(candidate);}catch(error){if(error.code==='ENOENT')return null;throw error;}
  if(!stat.isDirectory()||stat.isSymbolicLink())throw failure('INVALID_ARGUMENT','A real directory is required.');
  return realpath(candidate);
}

export async function scanNames(folder,visit,maximum=4096){
  if(!Number.isSafeInteger(maximum)||maximum<0)
    throw failure('INVALID_ARGUMENT','A finite exchange scan limit is required.');
  let count=0;
  const entries=await opendir(folder);
  for await(const entry of entries){
    if(count>=maximum)throw failure('LIMIT','Too many exchange files to scan.');
    count++;
    visit({name:entry.name,file:entry.isFile()});
  }
  return count;
}

export async function names(folder,maximum=4096){
  const result=[];
  await scanNames(folder,entry=>result.push(entry),maximum);
  return result;
}

export async function hasMarkerInAncestors(folder,marker){
  for(let current=folder;;current=path.dirname(current)){
    try{await lstat(path.join(current,marker));return true;}
    catch(error){if(error.code!=='ENOENT')throw error;}
    if(current===path.dirname(current))return false;
  }
}
export function overlaps(left,right){
  const contains=(base,target)=>{const relative=path.relative(base,target);return !relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));};
  return contains(left,right)||contains(right,left);
}
