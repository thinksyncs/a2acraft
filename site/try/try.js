import {setLocale} from './shared/i18n.js';
import {villageDemoChats} from './shared/village-demo.js';
import {residentDemoReply} from './shared/resident-demo.js';
import {createMapConversationCard} from './shared/map-conversation-card.js';
import {worldText} from './shared/i18n-world.js';
import {createConversationTextSizeControl} from './shared/conversation-text-size.js';

const text = {
  ja: {
    heading: 'サンプルの村', intro: '村人の暮らしを眺めたり、地図から話しかけたりできます。動きと会話はサンプルです。',
    scene: '話しかける村人を選ぶ', languages: '表示言語', you: 'あなた',
    ask: 'この質問をする', bye: 'ありがとう、またね！', restart: 'もう一度話す', next: '次の村人と話す',
    own: '自分の会話を始める（Mac版）', names: ['ルカ', 'エマ', 'シオン'],
    nearby: '近くの会話を読む', activity: '村の様子', pause: '一時停止', play: '再生',
  },
  en: {
    heading: 'Sample village', intro: 'Watch the residents or choose someone on the map to talk. The scenes and replies are scripted.',
    scene: 'Choose a resident to talk to', languages: 'Display language', you: 'You',
    ask: 'Ask this question', bye: 'Thanks, see you!', restart: 'Talk again', next: 'Meet the next resident',
    own: 'Start your own chat on Mac', names: ['Luca', 'Emma', 'Shion'],
    nearby: 'Read nearby conversations', activity: 'Around the village', pause: 'Pause', play: 'Play',
  },
};

const params = new URLSearchParams(location.search);
const locale = params.get('lang') === 'en' ? 'en' : 'ja';
await setLocale(locale);
const copy = text[locale];
const el = id => document.getElementById(id);
const chats = villageDemoChats();
// These are the hiking, gardening and book-club conversations in the village demo.
const residents = ['village-demo-27', 'village-demo-22', 'village-demo-19'].map((id, index) => {
  const chat = chats.find(item => item.id === id);
  return {chat, topic: chat.title.replace(/ · \d+$/, ''), name: copy.names[index], step: 0};
});
let selected = 0;

document.documentElement.lang = locale;
document.title = `${copy.heading} · A2ACraft`;
el('heading').textContent = copy.heading;
el('intro').textContent = copy.intro;
el('home').href = locale === 'en' ? '../en/' : '../';
el('own-chat').textContent = copy.own;
el('own-chat').href = `${el('home').getAttribute('href')}#install`;
el('languages').setAttribute('aria-label', copy.languages);
el('languages').querySelector(`[lang="${locale}"]`).setAttribute('aria-current', 'page');
el('scene').setAttribute('aria-label', copy.scene);

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content) element.textContent = content;
  if (className) element.className = className;
  return element;
}
function button(label, onClick, className) {
  const control = node('button', label, className);
  control.type = 'button';
  control.addEventListener('click', onClick);
  return control;
}
function line(speaker, message) {
  const row = node('div', '', 'line');
  row.append(node('strong', speaker), node('p', message));
  return row;
}
function pick(index) {
  selected = index;
  render();
  el('actions').querySelector('button').focus();
}

const pins = residents.map(({name, topic}, index) => {
  const control = button('', () => pick(index), 'pin');
  control.dataset.resident = index;
  control.setAttribute('aria-label', `${name} · ${topic}`);
  control.setAttribute('aria-controls', 'dialogue');
  const portrait = node('span', '', 'portrait');
  portrait.setAttribute('aria-hidden', 'true');
  control.append(portrait, node('span', name, 'name'));
  el('residents').append(control);
  return control;
});

// These map vignettes loop independently of the selected conversation.
const scenes = [
  {resident: 0, prop: '🗺️', ja: 'ルカが地図を広げ、小川を探しています。', en: 'Luca unfolds a map to find the creek.'},
  {resident: 1, prop: '🌱', ja: 'エマが花壇にマリーゴールドの種をまいています。', en: 'Emma sows marigold seeds in the flower bed.'},
  {resident: 2, prop: '📖', ja: 'シオンが木陰で詩集を開きました。', en: 'Shion opens a book of poems in the shade.'},
  {resident: 0, prop: '🧭', ja: 'ルカが方位磁石で小川への道を確かめています。', en: 'Luca checks the way to the creek with a compass.'},
  {resident: 1, prop: '💧', ja: 'エマが種をまいた土に水をやっています。', en: 'Emma waters the freshly planted seeds.'},
  {resident: 2, prop: '🔖', ja: 'シオンがお気に入りの詩にしおりを挟みました。', en: 'Shion marks a favorite poem with a bookmark.'},
];
const marker = node('span', '', 'activity-marker');
marker.setAttribute('aria-hidden', 'true');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const pauseKey = 'a2acraft-sample-activity-paused';
let sceneIndex = 0, sceneTimer;
let paused = reducedMotion.matches;
try { paused ||= sessionStorage.getItem(pauseKey) === 'true'; } catch {}

function showScene() {
  const scene = scenes[sceneIndex];
  el('activity-caption').textContent = scene[locale];
  marker.textContent = scene.prop;
  pins[scene.resident].append(marker);
}

function scheduleScene() {
  clearTimeout(sceneTimer);
  if (paused || document.hidden) return;
  sceneTimer = setTimeout(() => {
    sceneIndex = (sceneIndex + 1) % scenes.length;
    showScene();
    scheduleScene();
  }, 6500);
}

function updatePlayback() {
  el('activity-toggle').textContent = paused ? copy.play : copy.pause;
  scheduleScene();
}

el('activity-heading').textContent = copy.activity;
el('activity-toggle').addEventListener('click', () => {
  paused = !paused;
  try { sessionStorage.setItem(pauseKey, String(paused)); } catch {}
  updatePlayback();
});
reducedMotion.addEventListener('change', event => {
  if (event.matches) {
    paused = true;
    updatePlayback();
  }
});
document.addEventListener('visibilitychange', scheduleScene);
showScene();
updatePlayback();

function render(moveFocus = false) {
  const current = residents[selected];
  for (const link of el('languages').querySelectorAll('[lang]')) {
    link.href = `?lang=${link.lang}${selected === 0 && current.step === 1 ? '&ask=hike' : ''}${location.hash === '#nearby' ? '#nearby' : ''}`;
  }
  pins.forEach((pin, index) => pin.setAttribute('aria-pressed', String(index === selected)));
  el('speaker-portrait').dataset.resident = selected;
  el('speaker').textContent = current.name;
  el('topic').textContent = current.topic;
  const question = current.chat.messages.find(message => message.role === 'user').text;
  const answer = current.chat.messages.find(message => message.role === 'assistant').text;
  const dialogue = el('dialogue'), actions = el('actions');
  dialogue.replaceChildren(); actions.replaceChildren();
  if (current.step === 0) {
    const ask = button('', () => { current.step = 1; render(true); }, 'ask');
    ask.append(node('strong', copy.ask), node('span', question));
    actions.append(ask);
  } else {
    dialogue.append(line(copy.you, question), line(current.name, answer));
    if (current.step === 1) {
      actions.append(button(copy.bye, () => { current.step = 2; render(true); }, 'reply'));
    } else {
      dialogue.append(line(copy.you, copy.bye), line(current.name, residentDemoReply(current.chat, copy.bye)));
      actions.append(button(copy.restart, () => { current.step = 0; render(true); }, 'reply'));
    }
    actions.append(button(copy.next, () => pick((selected + 1) % residents.length), 'next'));
  }
  if (moveFocus) actions.querySelector('button').focus({preventScroll: true});
}

const askedFromLanding = params.get('ask') === 'hike';
if (askedFromLanding) residents[0].step = 1;
render();
el('village').hidden = false;
if (askedFromLanding) el('conversation').focus({preventScroll: true});

// Two residents share the photo organizer as a topic, but each keeps their own
// village assignment and exchange. Use the same expandable card as the map.
const nearby = el('nearby');
nearby.querySelector('summary').textContent = copy.nearby;
const sharedTitle = chats.find(chat => chat.id === 'village-demo-2').title;
for (const [index, id] of ['village-demo-18', 'village-demo-30'].entries()) {
  const chat = chats.find(chat => chat.id === id);
  const entries = chat.messages.map(({role, text}) => ({
    label: role === 'user' ? worldText('最新の依頼') : worldText('最新の返答'), text,
  }));
  el('nearby-cards').append(createMapConversationCard({
    id, name: chat.title, title: sharedTitle, showTitle: index === 0,
    preview: entries[0].text, entries,
  }));
}
el('nearby-cards').after(createConversationTextSizeControl());
nearby.hidden = false;
if (location.hash === '#nearby') {
  nearby.open = true;
  nearby.scrollIntoView();
}

const roadwork = el('roadwork');
const roadworkSummary = roadwork.querySelector('summary');
roadworkSummary.textContent = locale === 'ja' ? '道路工事を見る' : 'Watch roadwork';
let mounted = false;
async function openRoadwork() {
  if (!roadwork.open || mounted) return;
  try {
    const {startRoadwork} = await import('./roadwork.js');
    if (!mounted && roadwork.open) {
      startRoadwork(roadwork, locale);
      mounted = true;
    }
  } catch {
    el('roadwork-caption').textContent = locale === 'ja'
      ? '工事を読み込めませんでした。ページを再読み込みしてください。'
      : 'The roadwork could not load. Reload the page to try again.';
  }
}
roadwork.addEventListener('toggle', openRoadwork);
roadwork.hidden = false;
if (location.hash === '#roadwork') {
  roadwork.open = true;
  roadwork.scrollIntoView();
}
