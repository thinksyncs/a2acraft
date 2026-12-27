// Only preloaded by the isolated diary UI fixture. Fail closed for every URL.
import assert from 'node:assert/strict';

globalThis.fetch=async (url,options)=>{
  assert.equal(String(url),'https://api.openai.com/v1/responses');
  assert.equal(options.method,'POST');
  assert.equal(options.headers.Authorization,'Bearer sk-synthetic-parent');
  const {model,input,store}=JSON.parse(options.body);
  assert.equal(model,'gpt-4.1');
  assert.equal(store,false);
  if(input.at(-1).content==='unrelated failure')return Response.json({}, {status:503});
  assert.equal(input.length,1);
  assert.equal(input[0].role,'user');
  assert.match(input[0].content,/^(?:姫ピヨからの相談（\d+）\nそらはなぜあおい？\nわたしにもわかるように、短いひとことで教えて。|HimePiyo asks \(#\d+\)\nそらはなぜあおい？\nPlease explain it to me in one short sentence\.)$/u);
  return Response.json({status:'completed',output:[{type:'message',
    content:[{type:'output_text',text:'空の青は光の散らばり方で決まるよ。二文目。'}]}]});
};
