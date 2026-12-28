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
  if(input.at(-1).content.includes('\nA: ')){
    assert.equal(input.at(-1).role,'user');
    const comparison=input.at(-1).content;
    assert.ok(comparison.includes('\nA: そらはなぜあおい？\nB: どうしてそらはあおいの？\n'));
    assert.doesNotMatch(comparison,/つきのたね|あおいひかり|箱を組み立てた/u);
    return Response.json({status:'completed',output:[{type:'message',
      content:[{type:'output_text',text:'SAME'}]}]});
  }
  assert.equal(input.length,1);
  assert.equal(input[0].role,'user');
  assert.match(input[0].content,/^(?:姫ピヨからの相談（\d+）\nそらはなぜあおい？\nひらがなで、句読点を入れて24文字以内のひとことを教えて。|HimePiyo asks \(#\d+\)\nそらはなぜあおい？\nPlease answer in one line of Japanese hiragana, up to 24 characters including punctuation\.)$/u);
  return Response.json({status:'completed',output:[{type:'message',
    content:[{type:'output_text',text:'あおいひかりがちらばるからだよ。二文目。'}]}]});
};
