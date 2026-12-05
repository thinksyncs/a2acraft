import {mapTranscriptText} from './world-dialogue.js';

// A name shown on the map must occur in the user's text. A mode can be known
// even when the text supplies no identifiable service or place.
const modes = [
  {kind:'rail',
    named: /(?:富山(?:市内電車|港線)|[\p{Script=Han}]{1,5}市電(?!力|気)|山手線|中央本線|中央線|総武線|銀座線|大阪環状線|東海道新幹線|北陸新幹線|あいの風とやま鉄道|高山本線|氷見線|城端線|東京メトロ|Toyama (?:Port Line|City Tram)|Yamanote Line)/iu,
    cue: /(?:鉄道|電車|列車|地下鉄|新幹線|路面電車|市電|市内軌道線|電停|停留場|\b(?:railway|railroad|subway|streetcar|trams?|trains?) (?:line|route|station|stop|ticket|service|schedule|timetable)s?\b|\b(?:take|ride|catch|board|by) (?:an? |the )?(?:trams?|trains?|subway|rail)\b|\b(?:tram|subway|railway|railroad|shinkansen)\b)/iu},
  {kind:'ferry',
    named: /(?:佐渡汽船|東京九州フェリー|津軽海峡フェリー|阪九フェリー|Sado Kisen|Staten Island Ferry|Washington State Ferries)/iu,
    cue: /(?:フェリー|連絡船|渡し船|旅客船|高速船|乗船|船便|航路|船の(?:時刻表|運賃|出発|乗り場)|船で(?:行|渡|移動)|\b(?:ferr(?:y|ies)|water taxi|passenger boat)\b)/iu},
  {kind:'bus',
    named: /(?:都営バス|京都市(?:営)?バス|横浜市営バス|\bbus (?:route|line)\s+[A-Z]?\d+[A-Z]?\b)/iu,
    cue: /(?:路線バス|高速バス|バス停|バス路線|バス(?:の?(?:時刻表|運行|乗り場|路線|運賃)|に乗|で(?:行|通|移動))|\b(?:take|ride|catch|board|by) (?:an? |the )?bus\b|\bbus (?:stop|station|route|line|ticket|schedule|timetable|service)s?\b)/iu},
  {kind:'trail',
    named: /(?:[\p{Script=Han}ヶケ]{1,6}(?:山|岳)(?=の?(?:登山|登山道|山歩き|ハイキング)|を(?:登|歩))|\b(?:Mount|Mt\.) [A-Z][a-z]+\b|\b(?:Appalachian|Pacific Crest) Trail\b)/u,
    cue: /(?:登山|山歩き|ハイキング|トレッキング|尾根を歩|縦走|\b(?:hik(?:e|es|ing)|trailhead|trekking)\b|\b(?:walking|hiking) trails?\b)/iu},
  {kind:'cycle',
    named: /(?:しまなみ海道|琵琶湖一周|ビワイチ|Shimanami Kaido)/iu,
    cue: /(?:サイクリング|自転車(?!操業)|サイクルルート|\b(?:bicycl(?:e|es|ing)|cycling|bike (?:ride|route|path|tour|lane))\b)/iu},
];

// These travel phrases can suggest a ferry without identifying a real service.
const islandTrip = /(?:離島を?(?:巡|めぐ)[るり]|島(?:巡|めぐ)りの旅|島の港から港を(?:巡|めぐ)る|\bisland[- ]hopping (?:trip|tour|holiday|vacation|itinerary)\b)/iu;
const otherIslandContext = /(?:飛行機|航空|空路|空港|ヘリコプター|プロペラ機|アプリ|ソフトウェア|ゲーム|リポジトリ|ライブラリ|ソースコード|\b(?:flight[s]?|fly|flying|air travel|by air|planes?|aircraft|helicopters?|app|software|game|repository|code|package|plugin)\b)/iu;
const railName = /[\p{Script=Han}\p{Script=Katakana}ー]{1,12}線(?=の?(?:時刻表|始発|終電|運行|乗車券|路線図)|に乗|で(?:行|通勤|移動))|\b[A-Z][a-z]+(?: [A-Z][a-z]+){0,2} [Ll]ine(?= (?:train|tram|subway|service|station|schedule|timetable))/u;
const station = /[\p{Script=Han}ヶケ]{1,7}駅(?:前)?/u;
const localLine = /(?:富山港線|富山ライトレール|\bToyama (?:Port Line|City Tram)\b)/iu;
const localTram = /富山(?:市|駅前?|地方鉄道)?(?:の|で|から|発の|にある)?(?:路面電車|市内電車|市電|市内軌道線|電停)|(?:市電|路面電車)(?:に乗って|で|は)?富山駅|\b(?:Toyama (?:City )?(?:tram|streetcar)|(?:tram|streetcar) (?:from|at|in|to) Toyama)\b/iu;
const localStop = /(?:南富山駅前|(?:堀川小泉|岩瀬浜|いわせはま)(?:電停|駅|停留場)?)/u;
const stopContext = /(?:市電|路面電車|電停|停留場|駅|時刻表|乗車|下車|発車|から.+(?:まで|へ)|で降り)/u;
const otherService = /(?:新幹線|あいの風とやま鉄道|高山本線|氷見線|城端線|大阪環状線|地下鉄|\b(?:shinkansen|subway|bullet train)\b)/iu;
const technical = /(?:\b(?:event|message|service|system|address|data|usb|can|pci) bus\b|(?:イベント|メッセージ|データ|システム|USB|CAN)バス|\b(?:train(?:ing)? (?:an? |the )?(?:AI |ML )?(?:model|network)|audit trail|trail of (?:logs|events)|release train|price hike|hike (?:the )?prices|rail[ -]to[ -]rail)\b)/giu;
const otherMode = /(?:バス|フェリー|船で|\b(?:bus|ferry)\b)/iu;
const comparing = /(?:比較|比べ|対比|\b(?:compar(?:e|ing|ison)|versus|vs)\b)/iu;
const changedTopic = /(?:話題を(?:変|切り替)|別の話|今度は|代わりに|\b(?:change (?:the )?topic|switch to|instead let['’]s)\b)/iu;
const negative = /(?:ではな(?:い|く)|じゃな(?:い|く)|ではありません|(?:使|行|乗|扱|描)わ?ない|乗らな|行かな|乗りません|使いません|除外|無関係|不要|\b(?:no|not|never|without|avoid|exclude|ignore|skip|don['’]?t)\b)/iu;
const contrast = /(?:ではなく|じゃなく|の代わりに|せずに|しないで|\bbut(?: rather)?\b|\binstead,)/iu;

function evidence(value) {
  if (typeof value !== 'string') return '';
  const text = mapTranscriptText(value.slice(0, 10_000));
  if (/^\s*#\s*AGENTS\.md instructions\b/iu.test(text)) return '';
  return text.replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/gu, ' ')
    .replace(/`[^`\n]+`|^\s*>[^\n]*|https?:\/\/[^\s<>]+/gmu, ' ')
    .replace(technical, ' ').trim();
}

function classify(text, allowIslandFerry) {
  const stationName = text.match(station)?.[0] || '';
  const namedStation = /^(?:最寄|出発|到着|始発|終着|次|各|鉄道|地下鉄)駅/u.test(stationName) ? '' : stationName;
  const stop = text.match(localStop)?.[0] || '';
  const toyama = !otherService.test(text) && !otherMode.test(text) && !comparing.test(text) &&
    (localLine.test(text) || localTram.test(text) || (stop && stopContext.test(text)));
  const railPlace = stop && stopContext.test(text) ? stop : namedStation;
  for (const {kind, named, cue} of modes) {
    const name = text.match(named)?.[0] || (kind === 'rail' ? text.match(railName)?.[0] : '');
    // A mountain or a coastal highway alone does not establish how it is travelled.
    if (cue.test(text) || (name && kind !== 'trail' && kind !== 'cycle')) {
      return {kind, name:name || (kind === 'rail' ? railPlace : ''), toyamaTimetable:kind === 'rail' && Boolean(toyama)};
    }
  }
  if (toyama || (namedStation && /時刻表|乗車|下車|乗り換え|発車/u.test(text))) {
    return {kind:'rail', name:railPlace, toyamaTimetable:Boolean(toyama)};
  }
  if (allowIslandFerry && islandTrip.test(text)) return {kind:'ferry', name:'', toyamaTimetable:false};
  return null;
}

// Prefer the current request. A rejected example should not reactivate the same
// topic in an old title. Treat a short continuation as part of the previous request.
function fromPassage(text, context='') {
  const allowIslandFerry = !otherIslandContext.test(text) && !otherIslandContext.test(context);
  let result = null, rejected = false;
  for (let clause of text.split(/[。！？!?\n]|(?<!\bMt)\.\s+/iu)) {
    if (/^\s*(?:instead of|rather than)\b/iu.test(clause)) {
      rejected = true;
      clause = clause.slice(clause.indexOf(',') < 0 ? clause.length : clause.indexOf(',') + 1);
    } else clause = clause.split(/\b(?:instead of|rather than)\b/iu)[0];
    const correction = clause.split(contrast);
    if (correction.length > 1) { rejected = true; clause = correction.at(-1); }
    const candidate = classify(clause, allowIslandFerry);
    if (!candidate) continue;
    if (negative.test(clause) || /^\s*(?:例[:：]|for example[:,])/iu.test(clause)) {
      rejected = true;
      if (result?.kind === candidate.kind && (!candidate.name || result.name === candidate.name)) result = null;
    } else result = candidate;
  }
  return {result, rejected};
}

export function conversationTransit(chat) {
  if (!chat || typeof chat !== 'object') return null;
  const title = evidence(chat.title);
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== 'user' || (message.channel && message.channel !== 'final') ||
        (message.recipient && !['all','user'].includes(message.recipient))) continue;
    const text = evidence(message.text);
    if (!text || /^(?:続けて(?:ください)?|お願い(?:します)?|はい|continue|go ahead|yes)[。.!！\s]*$/iu.test(text)) continue;
    const {result, rejected} = fromPassage(text, title);
    if (result) return result;
    return rejected || changedTopic.test(text) ? null : fromPassage(title, text).result;
  }
  return fromPassage(title).result;
}
