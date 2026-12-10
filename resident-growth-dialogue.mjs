import {createHash} from 'node:crypto';

// Each row contains the Japanese/English title, followed by the Japanese/English
// question. Branches pose possible investigations; they do not report findings.
const prompts = {
  purpose: {
    overview: ['目指す結果', 'The intended outcome', '二人がそれぞれ望む結果を、一文ずつで表すとどうなりますか？', 'What outcome does each resident want, in one sentence apiece?'],
    compare: ['二人の優先事項', 'Competing priorities', 'どちらかの希望を先にかなえるとしたら、もう一方にはどんな影響がありそうですか？', 'If one resident’s priority came first, what might that mean for the other?'],
    example: ['うまくいった一場面', 'A picture of success', '二人とも満足できたとき、目の前では具体的に何が起きているでしょう？', 'Picture a moment that would satisfy both residents. What would we actually see?'],
    test: ['目的の確かめ方', 'Checking the goal', '目的を取り違えていないか、二人に一つだけ質問するなら何を聞きますか？', 'What single question could we ask both residents to check our reading of their goal?'],
    exception: ['目的を見直す条件', 'When the goal changes', 'どんな事情がわかれば、最初に目指した結果を見直す必要がありますか？', 'What new circumstance would make the original goal worth reconsidering?'],
    decision: ['譲れない結果', 'What matters most', '結果を一つしか選べないとしたら、何を優先し、その理由をどう説明しますか？', 'If only one outcome were possible, which would we choose and why?'],
    followup: ['結果を振り返る', 'Reviewing the outcome', 'あとで結果を振り返るとき、二人は何を見て当初の目的を確かめますか？', 'When the residents look back, what could they use to judge whether the original goal was met?'],
  },
  people: {
    overview: ['関わる人', 'Who is involved', 'いま話に出ている人と、意見をまだ聞けていない人は誰ですか？', 'Whose point of view is represented, and who else might have something to add?'],
    compare: ['立場による違い', 'Different viewpoints', '同じ出来事を二人の立場から見たとき、気になる点はどう違いますか？', 'Which detail would each resident notice first about the same event?'],
    example: ['一人の体験', 'One person’s experience', 'この話が自分の日常に関わる人を一人選ぶと、その人は何を経験しそうですか？', 'Choose someone whose day this might affect. What would the experience look like for them?'],
    test: ['本人に聞くこと', 'A question for those affected', '本人に聞かなければわからないことを、一つに絞ると何ですか？', 'What is one thing we could only learn by asking the person concerned?'],
    exception: ['見落としやすい人', 'An overlooked viewpoint', '二人にとって自然なやり方でも、困る人がいるとすれば、どんな事情からですか？', 'Who might struggle with an approach that feels natural to both residents, and why?'],
    decision: ['判断に参加する人', 'Whose input matters', '決める前に誰の意見を聞くべきか、何を基準に選びますか？', 'How should we decide whose input is needed before making a choice?'],
    followup: ['感想の聞き方', 'Asking for feedback', 'あとから感想を聞くなら、誰に、どの場面について話してもらいますか？', 'For a follow-up, whose experience should we ask about, and which moment should we revisit?'],
  },
  timing: {
    overview: ['時機の見極め', 'Finding the right moment', '何を待ってから始め、何より前に終えるとよいでしょう？', 'What would we wait for before starting, and what do we need to finish in time for?'],
    compare: ['早めるか待つか', 'Earlier or later', '早めに動く場合と少し待つ場合で、それぞれ何を確かめられますか？', 'What could we learn by acting early, and what might we learn by waiting?'],
    example: ['出来事の時系列', 'A sample timeline', '一つの場面を例に、いつ何が起きる想定かを順に並べられますか？', 'Can we place the events of one example on a timeline, marking which times are only estimates?'],
    test: ['待ち時間の観察', 'Measuring the wait', '見込んだ待ち時間が現実に合うか、小さく試して測るにはどうしますか？', 'How could we measure one real wait to check our timing assumptions?'],
    exception: ['遅れたとき', 'If something is late', '予定より遅れが出た場合、最初に見直すべきタイミングはどこですか？', 'If something happened later than expected, which timing decision should be reconsidered first?'],
    decision: ['動き出す合図', 'The signal to start', 'そろそろ動き出してよいと二人が判断できる合図は何ですか？', 'What signal would tell both residents that it is time to act?'],
    followup: ['次の確認時刻', 'When to check again', '次に様子を見るなら、どの出来事の直前か直後がよさそうですか？', 'Which event would be a useful point to check again, just before or just after it happens?'],
  },
  sequence: {
    overview: ['進める順番', 'The order of steps', '最初に確かめることと、その答えを待ってから進めることは何ですか？', 'What needs checking first, and which step depends on the answer?'],
    compare: ['順番を入れ替える', 'Reversing two steps', '二つの手順を逆にすると、できることや結論はどう変わりますか？', 'If we reversed two steps, what would change about the options or the conclusion?'],
    example: ['始まりから終わりまで', 'One complete walkthrough', '一例を決めて、最初の行動から最後の確認までをたどれますか？', 'For one concrete example, can we trace the path from the first action to the final check?'],
    test: ['最初の一手', 'A small first step', '順序が成り立つかを調べるには、どの一手だけを先に試せますか？', 'Which single step could we try first to find out whether the proposed order works?'],
    exception: ['途中で止まったら', 'An interrupted sequence', '途中で進めなくなったとき、どこまで戻ればやり直せますか？', 'If progress stopped halfway, where could we resume without starting again?'],
    decision: ['次へ進む条件', 'Ready for the next step', '何が確認できたら、次の段階に進んでよいと判断しますか？', 'What has to be confirmed before we move on to the next step?'],
    followup: ['手順の記録', 'Recording the sequence', '後から別の人が同じ順で試せるように、どの分かれ道を記録しますか？', 'Which decision points should we record so another resident can follow the same sequence?'],
  },
  resources: {
    overview: ['必要なもの', 'What is needed', '始める前にそろえたいものと、今あるもので代用できるものは何ですか？', 'What would we need before starting, and what could we use from what is already available?'],
    compare: ['二つの代案', 'Two possible substitutes', '同じ役割を果たせる代案が二つあるなら、どんな違いを比べますか？', 'If two alternatives could serve the same purpose, which differences should we compare?'],
    example: ['手元のもので試す', 'Using what is on hand', '手元にあるものだけで試すとしたら、どこまでを一例として形にできますか？', 'Using only what is on hand, how much of one example could we put together?'],
    test: ['足りるかを確かめる', 'Checking capacity', '用意した分で足りるかを確かめるには、何を一回分として測りますか？', 'What would count as one representative trial for measuring whether the available resources are enough?'],
    exception: ['一つ欠けたら', 'When something is missing', '必要だと思っていたものが一つ欠けたとき、何なら続けられますか？', 'If one expected resource were missing, which part could still go ahead?'],
    decision: ['先に用意するもの', 'What to secure first', 'すべてを用意できないなら、どれを先に確保するのがよいでしょう？', 'If we could not secure everything, which resource should come first?'],
    followup: ['使った量を振り返る', 'Reviewing actual use', '次回の見積もりに生かすには、実際に使った量や時間をどう残しますか？', 'How could we record actual time or materials used to improve the next estimate?'],
  },
  evidence: {
    overview: ['わかっていること', 'What the notes establish', '元の発言から確かに言えることと、まだ推測にとどまることは何ですか？', 'Which parts are supported by the original remarks, and which are still assumptions?'],
    compare: ['発言を照合する', 'Comparing the accounts', '二人の発言を照合すると、一致する点と片方だけが触れた点は何ですか？', 'Where do the two accounts agree, and what detail appears in only one of them?'],
    example: ['具体例の出典', 'Tracing one detail', '一つの具体例を選ぶと、その根拠はどちらの発言のどの言葉にありますか？', 'Pick one concrete detail. Which words in which original remark support it?'],
    test: ['もう一度確かめる', 'An independent check', '発言の内容を別の方法で確かめるなら、何を観察すればよいですか？', 'What could we observe independently to check a claim in the notes?'],
    exception: ['説明に合わない例', 'A possible counterexample', 'いまの説明が当てはまらない例を見つけるには、どの条件を変えて探しますか？', 'What condition could we vary to look for an example the current explanation does not cover?'],
    decision: ['判断できる根拠', 'Enough evidence to decide', 'どんな根拠がもう一つ加われば、推測から判断へ進めますか？', 'What additional piece of evidence would let us move from a guess to a decision?'],
    followup: ['後からたどる根拠', 'Keeping the evidence traceable', '後で結論を確かめ直せるように、元の発言と観察結果をどう結びつけて残しますか？', 'How could we keep an observation linked to its source remark so the conclusion can be checked later?'],
  },
  risk: {
    overview: ['気がかりな点', 'What might go wrong', '見込みが外れるとしたら、最初に気をつけたい変化は何ですか？', 'If an assumption turned out to be wrong, what early change would be worth watching for?'],
    compare: ['影響の違い', 'Comparing consequences', '起こりやすい小さな問題と、まれでも影響の大きい問題をどう比べますか？', 'How would we compare a likely small problem with a rarer one that would have a greater impact?'],
    example: ['困りそうな一場面', 'A tricky situation', '実際に困りそうな場面を一つ想像すると、誰が何に気づくでしょう？', 'Imagine one plausible difficulty. Who would notice it, and what would they see?'],
    test: ['早く気づく手がかり', 'Testing an early warning', '早めに気づけるという見込みを、小さな試し方でどう確かめますか？', 'What small trial could tell us whether the proposed warning would arrive early enough?'],
    exception: ['複数の変化が重なる', 'Two changes at once', '二つの条件が同時に変わった場合、どんな対応が難しくなりますか？', 'If two conditions changed at once, which response might become harder?'],
    decision: ['立ち止まる目安', 'A reason to pause', 'どんな兆しが見えたら、進めるより一度立ち止まる方がよいでしょう？', 'Which sign would give us a reason to pause and reassess?'],
    followup: ['再発の見分け方', 'Recognising a recurrence', '一度対処したあと、同じ問題が戻っていないかをどこで確かめますか？', 'After responding once, where could we check whether the same problem is returning?'],
  },
  handoff: {
    overview: ['次に伝えること', 'What to pass on', '二人の話を次の人に引き継ぐなら、最初に伝える一言は何ですか？', 'If another resident took over, what would be the first thing they should hear?'],
    compare: ['伝え方を比べる', 'Two ways to explain it', '初めて聞く人と事情を知る人では、説明の順序をどう変えますか？', 'How would we change the explanation for a newcomer versus someone who already knows the situation?'],
    example: ['短い引き継ぎ文', 'A handoff in two sentences', '次の担当へ二文だけ残すなら、現在地と次の一手をどう伝えますか？', 'With just two sentences, how would we explain the current position and the next step?'],
    test: ['伝わったか確かめる', 'Checking understanding', '引き継ぎが伝わったか確かめるには、受け手に何を説明してもらいますか？', 'What could the recipient explain back to show that the handoff was understood?'],
    exception: ['受け手が不在のとき', 'An absent recipient', 'すぐに引き継げる相手がいない場合、何をどこに残せばよいでしょう？', 'If nobody were available to take over immediately, what should we leave and where?'],
    decision: ['引き継ぎを終える条件', 'When the handoff is complete', '何ができたら、受け渡しが済んだと二人で判断できますか？', 'What would let both residents agree that the handoff is complete?'],
    followup: ['あとで届く返事', 'Closing the loop', '引き継いだあと、どんな返事をどの時点でもらうと次に生かせますか？', 'After the handoff, what feedback would help next time, and when should it arrive?'],
  },
};

export const growthPerspectives = Object.freeze(Object.keys(prompts));
export const growthMethods = Object.freeze(Object.keys(prompts.purpose).filter(key => key !== 'overview'));

function shortText(value, limit) {
  const text = typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, '').trimEnd() + '…';
}

const normalized = text => text.normalize('NFKC').toLowerCase();

function sourceDetail(anchor, topic) {
  const excerpt = shortText(anchor?.excerpt, 200);
  if (!excerpt) return '';
  const focus = shortText(anchor?.focus, 30);
  const needle = normalized(focus);
  const includesFocus = focus && normalized(excerpt).includes(needle);
  // Japanese affinity tokens can end mid-phrase, e.g. 時に from 朝8時に.
  const particleFragment = /^(?:\p{Script=Hiragana}{1,3}|[\p{Script=Han}\d][がはをにへとのでも])$/u.test(focus);
  if (includesFocus && !particleFragment && needle !== normalized(topic)) return focus;
  const passage = includesFocus && excerpt.split(/[、。！？!?]/u).find(part => normalized(part).includes(needle));
  const detail = shortText(passage || excerpt, 30);
  return normalized(detail) === normalized(topic) ? '' : detail;
}

function pairLabel(parts) {
  return parts.filter(Boolean).map(part => shortText(part.replace(/[〔〕]/gu, ''), 10)).join(' × ');
}

// Labels are needed only when several original pairs share a displayed topic.
// The short mark is a last resort for indistinguishable notes AND resident names.
export function growthFamilyLabels(families) {
  const labels = new Map();
  const distinctFamilies = new Map(families.map(family => [family.seed.residentTwin.key, family]));
  const topics = Map.groupBy(distinctFamilies.values(), family => normalized(shortText(family.seed.residentTwin.topic, 35)));
  for (const group of topics.values()) {
    if (group.length === 1) {
      labels.set(group[0].seed.residentTwin.key, '');
      continue;
    }
    const rows = group.map(({seed, anchors}) => ({
      key:seed.residentTwin.key,
      label:pairLabel(anchors.map(anchor => sourceDetail(anchor, seed.residentTwin.topic))),
      names:pairLabel(anchors.map(anchor => anchor.name)),
    }));
    for (const matches of Map.groupBy(rows, row => normalized(row.label)).values()) {
      if (matches.length > 1 || !matches[0].label) {
        for (const row of matches) row.label = row.names || row.label;
      }
    }
    for (const matches of Map.groupBy(rows, row => normalized(row.label)).values()) {
      if (matches.length === 1 && matches[0].label) {
        labels.set(matches[0].key, matches[0].label);
        continue;
      }
      const marks = matches.map(row => createHash('sha256').update(row.key).digest('hex'));
      let length = 4;
      while (length < 64 && new Set(marks.map(mark => mark.slice(0, length))).size < matches.length) length++;
      matches.forEach((row, index) => labels.set(row.key, row.label + '〔' + marks[index].slice(0, length) + '〕'));
    }
  }
  return labels;
}

export function growthQuestion({topic, perspective, method, locale, anchors = [], familyLabel = ''}) {
  const branch = method ?? 'overview';
  if (!Object.hasOwn(prompts, perspective) || !Object.hasOwn(prompts[perspective], branch)) {
    throw new RangeError('Unknown village growth question');
  }
  const english = locale === 'en';
  const subject = shortText(topic, 35) || (english ? 'The shared topic' : '共通の話題');
  const [jaTitle, enTitle, jaQuestion, enQuestion] = prompts[perspective][branch];
  const label = english ? enTitle : jaTitle;
  const family = shortText(familyLabel, 36);
  const prefix = family ? shortText(subject, 80 - label.length - family.length - 6) + ' · ' + family : subject;
  const title = prefix + ' · ' + label;
  const details = [...new Set(anchors.slice(0, 2).map(anchor => sourceDetail(anchor, subject)).filter(Boolean))];
  if (english) {
    const clues = details.map(text => '“' + text + '”').join(' and ');
    const question = clues
      ? 'The notes on ' + subject + ' mention ' + clues + '. ' + enQuestion
      : 'The shared subject is ' + subject + '. ' + enQuestion;
    return {title, question};
  }
  const clues = details.map(text => '「' + text + '」').join('と');
  const question = clues
    ? subject + 'の話には' + clues + 'が出てきます。' + jaQuestion
    : subject + 'について考えてみましょう。' + jaQuestion;
  return {title, question};
}
