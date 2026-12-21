import assert from 'node:assert/strict';
import test from 'node:test';
import {createResponsesChat,bindDesktopResponsesCredential,setDesktopResponsesCredential,bindDesktopGeminiCredential,setDesktopGeminiCredential} from '../responses-chat.mjs';
const response = {ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'ok'}]}]})};

test('remove during request cancels the stale reply and requires key for next request',async()=>{
 let complete;
 const calls=[];
 const api=createResponsesChat('sk-fixture-one',(url,options)=>{
   calls.push(options);
   return new Promise(resolve=>{complete=resolve;});
 });
 const chat={};const signal=new AbortController().signal;
 const pending=api.reply(chat,'wait',signal);
 api.replaceCredential(null);
 assert.equal(calls[0].signal.aborted,true);
 complete(response);
 await assert.rejects(pending,/key changed/);
 await assert.rejects(api.reply(chat,'not sent',signal),/A2ACRAFT_OPENAI_API_KEY/);
 assert.equal(calls.length,1);
});

test('rotate does not send either committed or pending history from the earlier credential',async()=>{
 const calls=[];
 const api=createResponsesChat('sk-fixture-one',async(url,options)=>{calls.push(options);return response;});
 const chat={};const signal=new AbortController().signal;
 (await api.reply(chat,'old committed',signal)).commit();
 const stale=await api.reply(chat,'old pending',signal);
 api.replaceCredential('sk-fixture-two');
 stale.commit();
 await api.reply(chat,'new only',signal);
 assert.equal(calls[2].headers.Authorization,'Bearer sk-fixture-two');
 assert.deepEqual(JSON.parse(calls[2].body).input,[{role:'user',content:'new only'}]);
 assert.ok(!JSON.stringify(JSON.parse(calls[2].body)).includes('sk-fixture'));
});

test('desktop setter validates the private control-channel value and exposes no credential in its result',()=>{
 let calls=[];
 bindDesktopResponsesCredential(value=>{calls.push(value);return true;});
 assert.throws(()=>setDesktopResponsesCredential('foo'),/credential is unavailable/);
 assert.deepEqual(calls,[]);
 assert.equal(setDesktopResponsesCredential('sk-fixture-only'),true);
 assert.equal(setDesktopResponsesCredential(null),true);
 assert.deepEqual(calls,['sk-fixture-only',null]);
});

test('Mac app guides credential setup through the native menu without consulting the provider',()=>{
 const api=createResponsesChat(undefined,()=>assert.fail('provider must not be called'),{macKeychain:true});
 assert.throws(api.check,error=>error.message.includes('View → Set Responses API Key')&&!error.message.includes('A2ACRAFT_OPENAI_API_KEY'));
});

test('private credential updates go only to the selected API provider',()=>{
 const updates=[];
 bindDesktopResponsesCredential(value=>{updates.push(['openai',value]);return true;});
 bindDesktopGeminiCredential(value=>{updates.push(['gemini',value]);return true;});
 assert.throws(()=>setDesktopGeminiCredential('synthetic\ninvalid'),/credential is unavailable/);
 assert.equal(setDesktopGeminiCredential('gemini-fixture-key'),true);
 assert.equal(setDesktopResponsesCredential('sk-openai-fixture'),true);
 assert.equal(setDesktopGeminiCredential(null),true);
 assert.deepEqual(updates,[['gemini','gemini-fixture-key'],['openai','sk-openai-fixture'],['gemini',null]]);
});
