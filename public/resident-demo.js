import {worldText} from './i18n-world.js';

// Only these complete examples have a scripted answer. A shared topic or a
// matching word in a new question is insufficient to answer it.
const packingQuestions = new Set([
  '雨具と水はどこにしまおう？', '水はどこに入れよう？', 'where do i pack water?',
]);
function exampleReply(chat, text, context) {
  const prompt = text.trim().toLowerCase();
  if (['ありがとう','またね','ありがとう、またね！','thank you','thanks','see you','thanks, see you!','bye'].includes(prompt))
    return worldText('うん、また道で会おうね。');
  const original = worldText('朝から尾根を歩く予定だよ。雨具と水はどこにしまおう？').toLowerCase();
  if (!chat.title?.startsWith(worldText('山歩きの準備')) || !(packingQuestions.has(prompt) || prompt === original)) return null;
  const companions = context?.companions || [];
  const buddy = companions.find(member => /調査|検証|レビュー|research|review|test/i.test(member.role)) || companions[0];
  const next = buddy ? worldText('分岐に着いたら、{name}と一緒に帰り道も確かめてね。', {name:buddy.name})
    : worldText('分岐で一度振り返ると、帰りの目印を覚えやすいよ。');
  return worldText('雨具は上ぶたの下へ。水は立ち止まってすぐ手が届く横ポケットがいいよ。') + next;
}

export function createResidentDemoAnswer(chat,text,context,recipient=chat.characterName||chat.title) {
  const example = exampleReply(chat,text,context);
  if (example) return {origin:'demo-example',residentSpeaker:{name:recipient},text:example};
  const excerpt = Array.from(text.trim().replace(/\s+/gu,' '));
  const preview = excerpt.length > 42 ? excerpt.slice(0,42).join('') + '…' : excerpt.join('');
  const confirmation = worldText('{name}宛ての伝言を保存しました。',{name:recipient});
  return {origin:'demo-note',text:preview ? confirmation + ' ' + worldText('「{text}」',{text:preview}) : confirmation};
}

export function residentDemoReply(chat,text,context) {
  return createResidentDemoAnswer(chat,text,context).text;
}

// Store each sent turn separately so another tab writing a different note
// cannot overwrite it. The fixed sample conversations themselves remain seeds.
const prefix = 'chat-ui-village-demo-note:';
export function saveDemoVisit(storage,id,user,reply) {
  try { storage.setItem(prefix + user.id, JSON.stringify({id,user,reply})); }
  catch { throw Error(worldText('伝言を保存できませんでした。ブラウザーの空き容量を確認してください。')); }
}
export function restoreDemoVisits(storage,chats) {
  const turns = [];
  for (let i=0;i<storage.length;i++) {
    const key=storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      const turn=JSON.parse(storage.getItem(key));
      if (turn?.user?.role==='user' && typeof turn.user.text==='string' && turn.reply?.role==='assistant' && typeof turn.reply.text==='string') turns.push(turn);
    } catch {}
  }
  const byId = new Map(chats.map(chat=>[chat.id,chat]));
  turns.sort((a,b)=>a.user.createdAt-b.user.createdAt);
  for(const turn of turns) {
    const chat=byId.get(turn.id);
    if(chat&&!chat.messages.some(message=>message.id===turn.user.id))chat.messages.push(turn.user,turn.reply);
  }
}
