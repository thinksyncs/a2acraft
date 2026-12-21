// Only pairs committed in this process are eligible for subsequent API calls.
// Never infer cloud consent from imported messages, origin tags or Codex grants.
export function createResponsesChat(key, request=globalThis.fetch, { macKeychain=false }={}) {
  let history=new WeakMap();
  let lifetime=new AbortController();
  const model='gpt-4.1';
  function replaceCredential(next) {
    const previous=lifetime;
    key=typeof next==='string'?next.trim():undefined;
    history=new WeakMap();
    lifetime=new AbortController();
    previous.abort();
  }
  function check() {
    if (!key?.trim()) throw Error(macKeychain ? 'Set a key in View → Set Responses API Key… (表示 → Responses APIキーを設定…). Check that your login Keychain is unlocked.' : 'Set A2ACRAFT_OPENAI_API_KEY and restart A2ACraft.');
  }
  async function reply(chat,text,signal) {
    check();
    const active=lifetime.signal;
    const input=[...(history.get(chat)||[]),{role:'user',content:text}];
    const combined=AbortSignal.any([signal,active,AbortSignal.timeout(90000)]);
    let data;
    try {
      combined.throwIfAborted();
      const response=await request('https://api.openai.com/v1/responses',{
        method:'POST',redirect:'error',signal:combined,
        headers:{Authorization:'Bearer '+key.trim(),'Content-Type':'application/json'},
        body:JSON.stringify({model,store:false,input,max_output_tokens:3000})
      });
      if (!response.ok) throw new ResponseError(response.status);
      data=await response.json();
      combined.throwIfAborted();
    } catch(error) {
      signal.throwIfAborted();
      if (active.aborted) throw Error('Responses API key changed. Retry if a key is configured.');
      if (error instanceof ResponseError) throw error;
      throw Error(combined.aborted?'Responses API timeout':'Responses API connection failed');
    }
    const answer=data?.status==='completed' && Array.isArray(data.output) &&
      data.output.flatMap(item=>item?.type==='message' && Array.isArray(item.content)?item.content:[])
        .map(part=>part?.type==='output_text'?part.text:part?.type==='refusal'?part.refusal:null)
        .filter(value=>typeof value==='string').join('\n').trim();
    if (!answer) throw Error('Responses API returned no complete reply.');
    return {answer,commit(){
      if (active.aborted) return;
      const turns=[...input,{role:'assistant',content:answer}].slice(-12);
      while (turns.reduce((n,t)=>n+t.content.length,0)>24000) turns.splice(0,2);
      history.set(chat,turns);
    }};
  }
  return {model,check,reply,replaceCredential};
}
class ResponseError extends Error {
  constructor(status) {
    super('Responses API HTTP '+status+(status===401?' · Check API key.':status===429?' · Check rate limits and API credits.':''));
  }
}

// Private control channel in the packaged Tauri process; not an HTTP handler.
let desktopCredentialSetter,desktopGeminiCredentialSetter;
export function bindDesktopResponsesCredential(setter) { desktopCredentialSetter=setter; }
export function setDesktopResponsesCredential(value) {
  if ((value!==null&&(typeof value!=='string'||!/^sk-[!-~]{5,1021}$/.test(value)))||!desktopCredentialSetter)
    throw Error('Responses credential is unavailable.');
  return desktopCredentialSetter(value);
}

export function bindDesktopGeminiCredential(setter) { desktopGeminiCredentialSetter=setter; }
export function setDesktopGeminiCredential(value) {
  if ((value!==null&&(typeof value!=='string'||!(/^[A-Za-z0-9_-]{8,1024}$/).test(value)))||!desktopGeminiCredentialSetter)
    throw Error('Gemini credential is unavailable.');
  return desktopGeminiCredentialSetter(value);
}
