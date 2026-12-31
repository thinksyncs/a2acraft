import {chatError, chatText, messageAuthorLabel, messageCount, refreshSampleCopy} from './i18n-chat.js';
import {getLocale, onLocaleChange, setLocale, t} from './i18n.js';
import {createVillageResults} from './village-results.js';
import {createResidentWork} from './resident-work.js';
import {setWorldLabel,worldText} from './i18n-world.js';
import {characterIcon,characterPortrait} from './character-appearance.js';
import {initContextSharing} from './context-sharing.js';
import {initAttachments} from './attachments.js';
import {renderMessageMarkdown} from './message-markdown.js';
import {mapTranscriptText} from './world-dialogue.js';
import {initEquipment} from './equipment.js';
import {initParty} from './party.js';
import {initCastle} from './castle.js';
import {initCastlePermissions} from './castle-permissions.js';
import {initPlugins} from './plugins.js';
import {initTodos} from './todos.js';
import {initMedia} from './media.js';
import {initTown} from './town.js';
import {initWorkspaceTabs,chatGroupsFor,groupForConversation} from './workspace-tabs.js';
import {assignCharacterNames} from './character-names.js';
import {initActivity,newestInbox} from './activity.js';
import {initBirthNotice} from './birth-notice.js';
import {createLocalChatControls} from './local-chat.js';
import {initChatReply,bindReplyProvider} from './chat-reply.js';
import {initHistory} from './history.js';
import {findAnchoredMessage} from './conversation-history.js';
import {initConnectionReadiness} from './connection-readiness.js';
import {initAdventure} from './adventure.js';
import {recordSampleVillageResult} from './adventure-sample.js';
import {initVillage} from './village.js';
import {villageChatIdentity} from './village-model.js';
import {initResidentTwin,renderTwinOrigin} from './resident-twin.js';
import {createResidentConversation} from './resident-conversation.js';
import {createResidentDemoAnswer, saveDemoVisit, restoreDemoVisits} from './resident-demo.js';
import {residentVisitFor,residentSquadParty,companionRoster,buildResidentContext} from './resident-companions.js';
import {initDiscoverySharing} from './discovery-sharing.js';
import {initProjects} from './projects.js';
import {observeProjectPullRequests} from './project-pr.js';
import {commandProjectId,projectChatInstruction,projectChatTarget} from './project-chat-command.js';
import {projectVillageActivities} from './village-activity.js';
import {createWorldRoom,button as roomButton} from './world-room.js';
import {projectDemo} from './project-demo.js';
import {villageDemoChats,villageDemoActivityState,villageDemoQuestSource,restoreVillageBirthSample,storeVillageBirthSampleRead} from './village-demo.js';
import {renderAgentDelegation} from './agent-delegation-view.js';
import {withAgentDelegationSample} from './agent-delegation-demo.js';
import {createDraftPersistence,mergeRecoveredDrafts} from './draft-persistence.js';
import {mapStorage} from './map-storage.js';
import {createVillageDrafts, draftPreview} from './village-drafts.js';
import {captureReadingPosition,restoreReadingPosition,conversationCaptions} from './conversation-resume.js';
import {requestForSend,sendWasAccepted,recoverSendDrafts,restoreSendDraft} from './send-delivery.js';
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const demo = new URLSearchParams(location.search).get('demo') === '1';
const villageSample=demo&&new URLSearchParams(location.search).get('village')==='sample';
const birthSample=villageSample&&new URLSearchParams(location.search).get('birth')==='sample';
const projectSample=demo&&new URLSearchParams(location.search).get('projects')==='sample';
const subagentSample=demo&&new URLSearchParams(location.search).get('subagents')==='sample';
const desktop = window.desktop?.isElectron || window.desktop?.isTauri ? window.desktop : null;
const terminalAvailable = Boolean(desktop);
if (!terminalAvailable) $$('button[data-view="terminal"], button[data-tool="terminal"]').forEach(button => button.remove());
const nativeLocalStart = Boolean(desktop && !desktop.practice && !demo);
if (nativeLocalStart) document.getElementById('connect-screen').setAttribute('data-booting', '');
// The map and draft snapshots are independent native reads. Restore their values
// at their existing initialization points while the other request is in flight.
const initialUiState = desktop && !demo
  ? Promise.resolve().then(() => desktop.getUiState()).catch(error => ({loadError: error?.message || String(error)}))
  : null;
await mapStorage.initialize({desktop,demo,onError:error=>toast(error.message)});
const desktopName = desktop?.isTauri ? 'Tauri' : 'Electron';
const storeKey = demo ? 'chat-ui-demo' : 'chat-ui';
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));
const statusLabels = {idle:'待機中', starting:'開始中', running:'実行中', stopping:'停止待ち', completed:'完了', cancelled:'停止', failed:'エラー'};
let state = {connected:false, account:null, limits:null, models:[], policy:{ok:false, reason:'Codexに接続してください。'}};
let chats = [], selected = null, layout = 1, drafts = {}, sendRequests = {}, view = demo ? 'town' : 'chat', sendBlocked = true;
let groupSelections=new Map(), readingPlaces=new Map(), readingOwner=null;
let draftShelf=createVillageDrafts(), draftRole=null, hasDraftShelf=false, hasScopedSends=false;
function draftOwner(){
  if(demo)return villageSample?'sample-village':projectSample?'sample-project':'demo';
  return state.account?.email?.toLowerCase()||'local-profile';
}
function importLegacySends(records,role){
  for(const [conversationId,request] of Object.entries(records||{})){
    let originalRole;try{originalRole=JSON.parse(request.fingerprint)?.draftRole;}catch{}
    draftShelf.requestsForRole(originalRole||role)[conversationId]=request;
  }
}
function syncDraftRole(){
  if(!historyLoaded)return;
  const controller=chatController(), role={owner:draftOwner(),actorId:controller?.conversationId||'',squadId:village.getControlledSquadId()};
  if(readingOwner!==role.owner){
    readingOwner=role.owner;
    let saved={};
    try{saved=JSON.parse(localStorage.getItem(storeKey+'-reading-'+readingOwner)||'{}');}catch{}
    groupSelections=new Map(Array.isArray(saved?.groups)?saved.groups:[]);
    readingPlaces=new Map(Array.isArray(saved?.places)?saved.places:[]);
  }
  if(!hasScopedSends){
    importLegacySends(sendRequests,role);
    hasScopedSends=true;
  }
  sendRequests=draftShelf.requestsForRole(role);
  const texts=draftShelf.forRole(role);
  if(!hasDraftShelf){Object.assign(texts,drafts);hasDraftShelf=true;}
  if(drafts!==texts){drafts=texts;$('#prompt').value=drafts[selected]||'';}
  draftRole=role;
}
function rememberReading(){
  if(!selected||!readingOwner)return;
  const group=currentChatGroup();
  if(group)groupSelections.set(group.id,selected);
  const list=panels.get(selected)?.element.querySelector('.messages'),position=captureReadingPosition(list);
  readingPlaces.set(selected,{layout,position:position||readingPlaces.get(selected)?.position});
  try{localStorage.setItem(storeKey+'-reading-'+readingOwner,JSON.stringify({groups:[...groupSelections],places:[...readingPlaces]}));}catch{}
}
function tabDestination(group){
  if(group.conversationIds.includes(selected))return selected;
  const remembered=groupSelections.get(group.id);
  return group.conversationIds.includes(remembered)?remembered:group.conversationIds[0];
}
function chatCaptions(){
  if(!chats.length)return new Map();
  return conversationCaptions(chats,chat=>villageChatIdentity(chat)?.name);
}
const active = chat => ['starting','running','stopping'].includes(chat?.status);
const pendingSends=new Set();
const pendingProjectInstructions=new Map();
const conversationModeRequests=new Map();
let demoCharacterNames={};
let villageChatSeed, birthChatSeed, projectSeed;
try{const saved=JSON.parse(localStorage.getItem(storeKey+'-character-names')||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))demoCharacterNames=saved;}catch{}
function nameDemoChats(rows){
  for(const chat of rows)if(typeof demoCharacterNames[chat.id]==='string'&&demoCharacterNames[chat.id].trim())chat.characterName=demoCharacterNames[chat.id];
  assignCharacterNames([...chats.filter(chat=>!rows.some(row=>row.id===chat.id)),...rows]);
  for(const chat of rows)demoCharacterNames[chat.id]=chat.characterName;
  try{localStorage.setItem(storeKey+'-character-names',JSON.stringify(demoCharacterNames));}catch{}
  return rows;
}
let motionPreference = 'system';
const demoResponses = new Map();
let renderedNavigation = '';
let conversationRenderTimer = 0;
let booting = true, connectionRequested = false, connectionBusy = false, connectionError = '', serverUnavailable = false, eventStream;
let switchingToLocal = false;
let finishInlineConsent = null;
let workspaceMenuOpener = null;
let loginHandoff = {};
let offlineBrowsing=false,historyLoaded=false,historyLoadError='';
let connectionReadiness;
let practiceEffortInitialized=false;
let townToolsOpen=false,townSidebarWasCollapsed=false,currentTownSection='town';
let contextBoard = [];
let activeEncounter = null;
const panels = new Map();
let draftSaveNotice, draftSaveMessage, draftSaveRetry;
let desktopDraftReadError=null,desktopDraftReloading=false;
function showDraftSaveError(error){
  if(!draftSaveNotice){
    draftSaveNotice=document.createElement('div');draftSaveNotice.className='notice';draftSaveNotice.setAttribute('role','alert');
    draftSaveMessage=document.createElement('span');draftSaveRetry=document.createElement('button');
    draftSaveRetry.type='button';draftSaveRetry.className='text-btn';draftSaveRetry.onclick=retryDesktopDrafts;
    draftSaveNotice.append(draftSaveMessage,draftSaveRetry);$('#composer').before(draftSaveNotice);
  }
  draftSaveNotice.hidden=false;
  draftSaveMessage.textContent=(desktopDraftReadError?chatText('下書きの保存を止めています。'):chatText('下書きを保存できませんでした。'))+error.message+' ';
  draftSaveRetry.textContent=desktopDraftReadError?chatText('下書きの読み込みを再試行'):chatText('下書きの保存を再試行');
}
const desktopDrafts=desktop&&!demo?createDraftPersistence({
  write:snapshot=>{if(desktopDraftReadError)throw desktopDraftReadError;return desktop.saveUiState(snapshot);},
  onChange:status=>{
    if(!draftSaveNotice)return;
    draftSaveNotice.hidden=!status.error&&!desktopDraftReadError;
    draftSaveRetry.disabled=status.saving||desktopDraftReloading;
    draftSaveRetry.textContent=desktopDraftReloading?chatText('読み込んでいます…'):status.saving?chatText('保存しています…'):desktopDraftReadError?chatText('下書きの読み込みを再試行'):chatText('下書きの保存を再試行');
  },
  onError:showDraftSaveError
}):null;
function expandedDrafts(saved){
  return (saved.villageDrafts||[]).map(row=>row.text===null?{...row,text:saved.drafts[row.conversationId]}:row);
}
function expandedSends(saved){
  return (saved.villageSends||[]).map(row=>row.request===null?{...row,request:saved.sendRequests[row.conversationId]}:row);
}
function recoverScopedSends(){
  for(const row of draftShelf.pendingEntries(draftOwner())){
    const texts=draftShelf.forRole(row),records=draftShelf.requestsForRole(row),entry={[row.conversationId]:row.request};
    recoverSendDrafts(entry,chats,texts);
    if(!entry[row.conversationId])delete records[row.conversationId];
  }
}
async function retryDesktopDrafts(){
  if(!desktopDraftReadError)return desktopDrafts?.retry();
  if(desktopDraftReloading)return;
  const wasInert=document.body.inert,focused=document.activeElement;
  desktopDraftReloading=true;document.body.inert=true;
  try{
    // No old fallback snapshot can race the recovered snapshot into the host.
    await desktopDrafts.flush().catch(()=>{});
    const saved=await desktop.getUiState();
    if(!saved||saved.loadError)throw Error(saved?.loadError||chatText('前回の下書きを読み込めませんでした。'));
    if(Array.isArray(saved.villageDrafts)){
      draftShelf.merge(expandedDrafts(saved));hasDraftShelf=true;
      if(Array.isArray(saved.villageSends))draftShelf.mergeRequests(expandedSends(saved));
      else importLegacySends(saved.sendRequests,draftRole);
      selected ||= saved.selected;
    }else{
      const recovered=mergeRecoveredDrafts(saved,{drafts,sendRequests,selected,layout,motion:motionPreference});
      Object.assign(drafts,recovered.drafts);importLegacySends(saved.sendRequests,draftRole||{owner:draftOwner(),actorId:chatController()?.conversationId||'',squadId:village.getControlledSquadId()});selected=recovered.selected;
    }
    syncDraftRole();recoverScopedSends();
    desktopDraftReadError=null;
    $('#prompt').value=drafts[selected]||'';
    persist();await desktopDrafts.flush();renderChats();
  }catch(error){showDraftSaveError(error);}
  finally{desktopDraftReloading=false;document.body.inert=wasInert;focused?.focus?.();if(draftSaveRetry){draftSaveRetry.disabled=false;draftSaveRetry.textContent=desktopDraftReadError?chatText('下書きの読み込みを再試行'):chatText('下書きの保存を再試行');}}
}
let closeFocus=null;
desktop?.onBeforeClose?.(async closing=>{
  if(!closing){mapStorage.resume();document.body.inert=false;closeFocus?.focus?.();closeFocus=null;return;}
  closeFocus ||= document.activeElement;
  document.body.inert=true;
  village.saveView?.();projects.saveView?.();
  await mapStorage.flush();
  await desktopDrafts?.flush();
});
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
try {
  drafts = JSON.parse(localStorage.getItem(storeKey + '-drafts') || '{}');
  const rows=JSON.parse(localStorage.getItem(storeKey+'-village-drafts')||'null');
  if(Array.isArray(rows)){draftShelf=createVillageDrafts(rows);hasDraftShelf=true;}
  sendRequests = JSON.parse(localStorage.getItem(storeKey + '-send-requests') || '{}');
  const pending=JSON.parse(localStorage.getItem(storeKey+'-village-sends')||'null');
  if(Array.isArray(pending)){draftShelf.mergeRequests(pending);hasScopedSends=true;}
  selected = localStorage.getItem(storeKey + '-selected');
  layout = Number(localStorage.getItem(storeKey + '-layout') || 1);
  motionPreference = localStorage.getItem('chat-ui-motion') || 'system';
} catch {}
if (![1,2,4].includes(layout)) layout = 1;
if (!drafts || typeof drafts !== 'object' || Array.isArray(drafts)) drafts = {};
if (!sendRequests || typeof sendRequests !== 'object' || Array.isArray(sendRequests)) sendRequests = {};
const chatVisible=()=>!$('#workspace').hidden&&!$('#chat-view').hidden;
const contextSharing = initContextSharing({
  getChats:() => chats, getBoard:() => contextBoard,
  onBoard:entries => { contextBoard = entries; renderChats(); },
  api, demo, available:chatVisible,
  notify:toast
});

const attachments=initAttachments({getSelected:()=>selected,onChange:()=>updateComposer(),notify:toast,isAvailable:()=>chatVisible()&&Boolean(selected),demo});
function boardActive(){return ['gathering','starting','running'].includes(state.boardDispatch?.active?.status);}
function partyActive(){return ['running','stopping'].includes(state.party?.quest?.status);}
const equipment=initEquipment({api,demo,storeKey,getEquipmentOwners:()=>village.getEquipmentOwners(),getChats:()=>chats,getSelected:()=>selected,onSelect:id=>select(id,'equipment'),onChat:chat=>{
  const index=chats.findIndex(item=>item.id===chat.id);if(index>=0)chats[index]=chat;renderChats();
},onUse:()=>switchView('chat',()=>$('#prompt').focus()),isVisible:()=>!$('#workspace').hidden&&view==='equipment',isLocked:()=>partyActive()||boardActive(),onShopChange:shop=>town.setShop(shop)});
const party=initParty({api,demo,storeKey,getChats:()=>chats,getState:()=>villageSample?{...state.party,party:villageDemoActivityState(state).party.party}:state.party,getModel:()=>({model:$('#model').value,effort:$('#effort').value}),canConnect:()=>demo||(!serverUnavailable&&state.connected&&state.account?.type==='chatgpt'),onState:applyPartyState,onChat:chat=>{
  const index=chats.findIndex(item=>item.id===chat.id);if(index>=0)chats[index]=chat;renderChats();
},onSelect:id=>select(id),onDemoTurn:chat=>equipment.demoTurn(chat),onPersistQuest:quest=>todoView.syncDemoQuest(quest)});
const castle=initCastle({api,demo,getPractice:practiceMode,getTodos:()=>state.todos,onTodo:id=>switchView('todos',()=>todoView.open(id)),getState:()=>state.party,getChats:()=>chats,getModel:()=>({model:$('#model').value,effort:$('#effort').value}),canConnect:()=>demo||(!serverUnavailable&&state.connected&&state.account?.type==='chatgpt'),getPolicy:()=>demo?{ok:true}:state.policy,getDraft:()=>party.getQuestDraft(),setDraft:value=>party.setQuestDraft(value),onStart:value=>party.startQuest(value),onTavern:()=>switchView('tavern'),onTodos:()=>switchView('todos'),onProgress:()=>openFacilityView('progress')});
const pluginView=initPlugins({api,demo,storeKey,onBoard:openPartyBoard,getTodos:()=>state.todos,onTodo:id=>switchView('todos',()=>todoView.open(id)),onDisabled:()=>{if(view==='backlog')switchView('settings');},onTeamsDisabled:()=>{if(view==='teams')switchView('settings');},getChats:()=>chats,getModel:()=>({model:$('#model').value,effort:$('#effort').value}),getState:()=>state,onSelect:id=>select(id),onOpenExternal:openTeamsExternal,notify:toast});
const mediaView=initMedia({api,getState:()=>state.media,isVisible:()=>!$('#workspace').hidden&&view==='image',motionAllowed:()=>document.body.dataset.motion!=='reduced',onState:value=>{state.media=value;mediaView.render();todoView.hydrate();},onAttach:file=>switchView('chat',()=>attachments.addFiles([file])),notify:toast});
const todoView=initTodos({api,demo,storeKey,onTeams:id=>switchView('teams',()=>pluginView.openTeamsDraft(id)),getState:()=>state.todos,getChats:()=>chats,getParty:()=>state.party,getMedia:()=>state.media,getModel:()=>({model:$('#model').value,effort:$('#effort').value}),canRun:()=>demo||(!serverUnavailable&&state.policy?.ok),onState:value=>{state.todos=value;todoView.hydrate();village.render();results?.render();},onSelect:id=>select(id),onTavern:()=>switchView('tavern'),onMedia:id=>switchView('image',()=>mediaView.select(id)),onDemoStart:params=>party.startTodo(params),onDemoAction:(action,retry)=>party.todoAction(action,retry)});
const town=initTown({api,demo,onTeams:id=>switchView('teams',()=>pluginView.openTeamsDraft(id)),getModel:()=>({model:$('#model').value,effort:$('#effort').value}),onProgress:()=>openFacilityView('progress'),onTodo:id=>switchView('todos',()=>todoView.open(id)),getState:()=>state,getChats:()=>chats,getSelected:()=>selected,onNavigate:place=>switchView(place==='tavern'?'tavern':place==='castle'?'castle':'equipment',()=>{if(!['tavern','castle'].includes(place))equipment.open(place);}),onRefresh:refreshUsage,onCharacterChat:id=>select(id,'chat',()=>$('#prompt').focus()),onCharacterEquip:(id,slot)=>select(id,'equipment',()=>{equipment.open(slot);$('#equipment-chat').focus();})});
const workspaceTabs=initWorkspaceTabs({getGroups:()=>state.chatGroups,getChats:()=>chats,isRunning:active,getSelected:()=>selected,getView:()=>view,onMap:()=>switchView('town',()=>townSection(currentTownSection==='projects'?'projects':'town')),onGroup:chooseChatGroup,onAdd:addChatGroup,getCaptions:chatCaptions,getDestination:tabDestination});
function openFacilityView(place) {
  const next = place === 'progress' ? 'tavern' : place === 'weapon' ? 'equipment' : place;
  switchView(next, () => {
    if (place === 'weapon') {
      equipment.open('weapon');
      $('#equipment-chat').focus();
    } else if (place === 'castle') {
      if (demo) $('#castle-direct-quest').open = true;
      $(demo ? '#castle-quest' : '#castle-work-request').focus();
    } else if (place === 'progress') {
      party.openRecord();
    }
  });
}
const audience = initCastlePermissions({
  demo, getChats:()=>chats, getSelected:()=>selected, toast,
  isBusy:chat=>serverUnavailable || (chat
    ? active(chat) || pendingSends.has(chat.id) || conversationModeRequests.get(chat.id)?.pending
    : Boolean(terminalOpening)),
  hasShell:()=>Boolean(terminalSession && !terminalSession.ended),
  async changeMode(mode, id, readers) {
    const permit = mode==='work' ? (await api('castle/permit',{tool:'files',id})).permit : undefined;
    if (!await changeConversationMode(mode,id,permit,readers)) {
      throw Error(conversationModeRequests.get(id)?.error || chatText('実行範囲の保存を確認できませんでした。'));
    }
  },
  async launch() {
    if (!terminalAvailable) return;
    const {permit} = await api('castle/permit',{tool:'terminal'});
    switchView('terminal',()=>openTerminal(permit).catch(error=>toast(error.message)));
  }
});
$('#castle-permissions').onclick = () => audience.open();
const castleRecords = {
  onPermissions:()=>audience.open(),
  getProgress() {
    const quest = state.party?.quest;
    return {quest, squads: quest ? [] : projectVillageActivities(villageState(), chats).allSquads};
  },
  onProgress(record) {
    if (record.questId && state.party?.quest?.id === record.questId) {
      openFacilityView('progress');
      return;
    }
    switchView('town', () => {
      townSection('town');
      village.openSquadRecord(record.squadId);
    });
  },
};
const villageRoom = createWorldRoom({
  id: 'village-room', onExit: () => village.render(),
  ...castleRecords,
});
function visitVillageFacility(place) {
  const facility = {id: place, name: place === 'weapon' ? chatText('スキルの武器屋') : place === 'castle' ? chatText('王城') : chatText('旅立ちの酒場'),
    host: place === 'weapon' ? chatText('武器屋の店主') : place === 'castle' ? chatText('王様') : chatText('酒場の主人')};
  const label = place === 'weapon' ? chatText('武器を選んで試着する') : place === 'castle' ? chatText('依頼を書く') : chatText('仲間と役割を編成する');
  villageRoom.open(facility, village.getControlledParty()?.members.length || 1, (content, close) => {
    content.append(roomButton(label, () => { close();
      const leader=place==='weapon'&&village.getControlledResident();
      if(leader&&village.getEquipmentOwners().has(leader.conversationId)){
        select(leader.conversationId,'equipment',()=>{equipment.open('weapon');$('#equipment-chat').focus();});
      }else openFacilityView(place); }, 'primary'));
  });
}
function villageState(){return villageSample?villageDemoActivityState(state):state;}
function villageIdeaBlock(){
 if(boardActive()||['running','stopping','paused'].includes(state.party?.quest?.status)||state.workQuestPlanning||state.projects?.activeCount||chats.some(active))return chatText('今の作業が終わったら始めよう。');
 if(!demo&&(serverUnavailable||!state.connected||state.account?.type!=='chatgpt'||state.login))return chatText('開始するにはCodexに接続してください。');
 if(!state.policy?.ok)return chatError(state.policy?.reason)||chatText('現在は依頼を開始できません。');
 return $('#model').value?'':chatText('使用するモデルを選んでください。');
}
async function acceptVillageIdea(invite){
 const blocked=villageIdeaBlock();if(blocked)throw Error(blocked);
 const source=villageState(),party=source.party?.party;
 const sampleItem=villageSample&&source.todos.items.find(task=>task.id===invite.id);
 return todoView.startInvitation(invite,{party,sampleItem});
}
function receiveEncounters(value){state.encounters=value;village.render();}
let birthOrigin=null, birthCamera=null;
const birthBar=$('#birth-visit'), birthReturn=$('#birth-visit-return');
// Localize built-in examples before the village refreshes its labels and camera.
onLocaleChange(() => {
  if(villageChatSeed?.length){
    const translated=villageDemoChats();refreshSampleCopy(chats,villageChatSeed,translated);villageChatSeed=translated;
  }
  if(birthChatSeed){
    const {chat}=restoreVillageBirthSample(chats,localStorage);
    refreshSampleCopy(chats,[birthChatSeed],[chat]);birthChatSeed=chat;
    const report=state.inbox?.items.find(row=>row.source?.conversationId===chat.id);
    if(report)report.title=chat.title;
  }
  if(projectSeed){
    const translated=projectDemo();refreshSampleCopy(chats,projectSeed.chats,translated.chats);refreshSampleCopy(state.projects,projectSeed.projects,translated.projects);projectSeed=translated;
  }
  if(subagentSample)chats=withAgentDelegationSample(chats,{enabled:true});
});
const workViewer=createResidentWork({api,getChat:id=>chats.find(chat=>chat.id===id)});
const village=initVillage({api,demo,onOpenArtifacts:workViewer.open,onResidentVisitChange:updateBirthCamera,isVillageReady:()=>historyLoaded,getWorkOffline:()=>serverUnavailable,onOpenWorkChat:openWorkConversation,onOpenWorkProject:(id,jobId)=>projects.openWork(id,jobId),encounterActions:{
  connected:()=>!serverUnavailable&&state.connected&&state.account?.type==='chatgpt'&&!state.login&&state.policy?.ok,
  model:()=>$('#model').value,receive:receiveEncounters,openTodo:id=>switchView('todos',()=>todoView.open(id)),
},initiative:{blocked:villageIdeaBlock,start:acceptVillageIdea},getState:villageState,getChats:()=>chats,onState:applyVillageState,onOpenChat:openResidentChat,onOpenQuest:openVillageQuest,onOpenTwin:()=>residentTwin.open(),onOpenHistory:()=>history.open({fromVillage:true}),onNavigate:visitVillageFacility,onOpenBoard:()=>projects.openBoard(),
  onOpenSample:()=>openVillageSample('village'),replaceSampleHistory:Boolean(desktop),
  teamMessaging:{
    demo,
    read:id=>{syncDraftRole();return {draft:drafts[id]||'',...teamSendStatus(id)};},
    refreshQuota:refreshUsage,
    write:(id,text)=>{
      if(!chats.some(chat=>chat.id===id))return;
      syncDraftRole();drafts[id]=text;if(selected===id)$('#prompt').value=text;persist();
    },
    send:sendTeamChatMessage
  }});
$('#history-village').append(birthBar);
birthReturn.addEventListener('click',()=>village.returnFromResidentVisit());
// Use the normal composer and explicit Send path. Neither sealing a letter
// nor placing it in a draft grants consent or invokes a provider.
function draftFamilyLetter(id,text,childId,consultation=false){
  const unavailable=()=>toast(worldText('下書きを置けませんでした。相手、操作中の役、会話の状態を確認してください。'));
  if(!historyLoaded||!chats.some(c=>c.id===id)||!text||text.length>8000||demo)return unavailable();
  syncDraftRole();
  const role=draftRole;
  if(role.actorId&&role.actorId!==childId)return consultation?unavailable():toast(worldText('自分か、この手紙を書いた子に操作を切り替えてください。'));
  endResidentConversation();
  select(id,'chat',()=>{
    syncDraftRole();
    const chat=chats.find(c=>c.id===id),prompt=$('#prompt');
    if(!chat||selected!==id||view!=='chat'||role.owner!==draftRole.owner||role.actorId!==draftRole.actorId||
       role.squadId!==draftRole.squadId||active(chat)||chat.project||chat.workMode==='work'||
       pendingSends.has(id)||sendRequests[id]||attachments.get(id).length||attachments.busy(id)||
       desktopDraftReadError||desktopDraftReloading||$('#composer').hidden||prompt.disabled||prompt.readOnly)return unavailable();
    if(consultation){
      const mode=replyMode(chat);
      if(connectionBusy||connectionReadiness?.busy||serverUnavailable||conversationModeRequests.get(id)?.pending||
         !chats.some(c=>c.family?.childId===childId&&c.family.consultation?.parentId===id&&c.family.consultation.text===text))
        return unavailable();
      if(mode!=='responses'&&!(mode==='online'&&state.connected&&state.account?.type==='chatgpt'&&/^gpt-/i.test($('#model').value)))
        return toast(worldText('この会話で GPT を選び、日記からもう一度相談を開いてください。'));
    }
    if(contextBoard.some(entry=>entry.targetId===id&&entry.status==='pending'))
      return consultation?unavailable():toast(worldText('共有待ちの資料があります。先に共有を終えてから、手紙を開いてください。'));
    if(drafts[id]||prompt.value)return toast(worldText('書きかけの内容はそのままです。入力欄を空にしてから、もう一度日記を開いてください。'));
    prompt.value=text;
    prompt.dispatchEvent(new Event('input'));
    prompt.focus({preventScroll:true});
  });
}

const residentTwin=initResidentTwin({api,demo,onDraftLetter:draftFamilyLetter,onOpenExample:()=>{
  const target = new URL(location.href);
  target.searchParams.set('demo','1');
  target.searchParams.set('village','sample');
  target.searchParams.set('birth','sample');
  target.hash='resident-twin-example';
  location.assign(target);
},onVisitBirth:id=>visitReportedBirth(id),getState:()=>state,getChats:()=>chats,onOpenChat:openResidentChat,onOpenHistory:()=>history.open({fromVillage:true}),
  onState:next=>{if(next && next.revision >= (state.residentTwin?.revision ?? 0))state.residentTwin=next;}
});
const adventure=initAdventure({api,demo,getState:()=>state,getChats:()=>chats,getModel:()=>({model:$('#model').value,effort:$('#effort').value}),onState:applyAdventureState,onProgress:()=>openFacilityView('progress'),onTown:()=>{townSection('town');village.focus();},notify:toast});
const discoveries=initDiscoverySharing({host:$('#adventure-world'),api,demo,getState:()=>state.discoveries,getAdventure:()=>state.adventure,onState:applyDiscoveryState,notify:toast});
const projects=initProjects({api,demo,castleRecords,getState:()=>state,getChats:()=>chats,getModel:()=>({model:$('#model').value,effort:$('#effort').value}),onChat:openResidentChat,onProjectChats:projectId=>history.open({projectId}),onMap:showProjectMap,onLegacy:()=>{townSection('town');village.focus();},onNavigate:openFacilityView,onState:applyProjectState,notify:toast});
function applyProjectState(value){
  if(!value || (state.projects?.revision||0)>(value.revision||0))return;
  state.projects=value;projects.render();residentTwin.render();village.render();results?.render();updateComposer();
}
const results=demo?null:createVillageResults({
  read:()=>({chats,chat:chats.find(c=>c.id===selected),state,offline:serverUnavailable}),
  openFiles:(id,activityId,noteVersion)=>workViewer.open(id,{activityId,noteVersion,fromResults:true}),
  openChat:openWorkConversation,
  openTask:id=>switchView('todos',()=>todoView.open(id)),
  openProject:(id,jobId)=>projects.openWork(id,jobId),
});
const pollProjectPRs=demo?null:observeProjectPullRequests({api,getProjects:()=>state.projects?.items||[],visible:()=>!booting&&!serverUnavailable&&view==='town'&&!$('#workspace').hidden,onState:applyProjectState});
// Panels are detached when switching a single-pane conversation. Keep the
// question card itself reachable while its previous transcript is off-screen.
const projectChatContext=$('#project-chat-context');
const residentConversation=createResidentConversation({host:$('#chat-view'),onParty:()=>switchView('tavern'),onExpand:()=>{
  switchView('chat',()=>{if(!$('#composer').hidden)$('#prompt').focus({preventScroll:true});});
},onReturn:()=>{
  const source=activeEncounter?.source;
  switchView('town',()=>{townSection(source==='projects'?'projects':'town');(source==='projects'?projects:village).focus();});
}});
const identityStrip=$('#chat-resident-identity'),controllerChip=$('#chat-controller'),addresseeChip=$('#chat-addressee');
setWorldLabel(controllerChip.querySelector('.identity-label'),'操作中');

function chatController(){
  return activeEncounter?.source==='projects'?activeEncounter.leader:village.getControlledResident({forChat:true});
}
$('#chat-choose-resident').onclick=()=>switchView('town',()=>{
  endResidentConversation();townSection('town');village.openDirectory();
});
function renderChatParticipant(chip,person) {
  const id=person?.conversationId||'',name=person?.name||worldText('あなた');
  if(chip.dataset.conversationId!==id){
    chip.querySelector('.identity-face')?.remove();
    chip.prepend(id?characterPortrait(id,'identity-face'):characterIcon('hero','identity-face'));
    chip.dataset.conversationId=id;
  }
  const nameNode=chip.querySelector('.identity-name');
  if(nameNode.textContent!==name){nameNode.textContent=name;nameNode.title=name;}
}

function isVillageExample(id) {
  return Boolean(id && (birthChatSeed?.id === id || villageChatSeed?.some(chat => chat.id === id)));
}

function updateChatIdentity(chat=chats.find(item=>item.id===selected)) {
  const encounter=chat&&activeEncounter?.conversationId===chat.id?activeEncounter:null;
  const recipient=encounter||village.getResidentIdentity(chat?.id);
  identityStrip.hidden=!recipient;
  $('#prompt').setAttribute('aria-describedby',recipient?'chat-resident-identity send-hint':'send-hint');
  if(recipient){
    const controller=chatController(),own=controller?.conversationId===chat.id,recordOnly=chat.project&&$('#composer').hidden;
    setText('#chat-addressee .identity-label',recordOnly?worldText('担当'):own?worldText('作業会話'):worldText('話し相手'));
    renderChatParticipant(controllerChip,controller);
    renderChatParticipant(addresseeChip,own&&!recordOnly?{...recipient,name:worldText('{name}の作業会話',{name:recipient.name})}:recipient);
    addresseeChip.classList.toggle('own-work',own&&!recordOnly);
    const simulated=demo&&(isVillageExample(chat.id)||Boolean(encounter)||own);
    const source=simulated?worldText('伝言受付（デモ）'):demo?'Codex（DEMO）':apiMode(chat)?apiLabel(replyMode(chat)):replyMode(chat)==='local'?chatText('端末内AI'):'Codex';
    setText('#chat-reply-source',recordOnly?'':worldText('応答 · {source}',{source}));
    $('#chat-demo-scope').hidden=!simulated||recordOnly;
    setText('#chat-demo-scope',worldText('デモでは自由な入力を伝言としてこの会話に保存します。'));
    const choose=$('#chat-choose-resident');choose.hidden=!own||recordOnly;
    choose.textContent=worldText('別の村人を選ぶ');
  }
  const title=chat?.title,heading=recipient?.name||chat?.characterName||title||chatText('会話');
  setText('#target',recipient?.name||title||chatText('会話を作成してください'));
  setText('#chat-heading',heading);
  const topic=title!==heading?title:'';
  setText('#chat-topic',topic||'');$('#chat-topic').hidden=!topic;$('#chat-topic').title=topic||'';
}

function currentResidentParty(){
 if(activeEncounter?.source!=='village')return null;
 if(activeEncounter.squadId===undefined)return villageState().party?.party;
 if(village.getControlledSquadId()!==activeEncounter.squadId)throw Error(chatText('操作する隊が変わりました。地図でもう一度話しかけてください。'));
 return residentSquadParty(activeEncounter.squadId,villageState(),chats);
}
function residentVisitForChat(id){return activeEncounter?.conversationId===id?residentVisitFor(activeEncounter,id,currentResidentParty()):null;}
function scrollChatLatest(id){
  requestAnimationFrame(()=>{const list=panels.get(id)?.element.querySelector('.messages');if(list)list.scrollTop=list.scrollHeight;});
}
function endResidentConversation(){
  if(!activeEncounter)return;
  residentConversation.undock();
  $('#chat-view').hidden=view!=='chat';
  const source=activeEncounter.source==='projects'?projects:village;
  if(source.getEncounter()?.conversationId===activeEncounter.conversationId)source.endEncounter();
  activeEncounter=null;residentConversation.show(null);queueConversationRender();
}
function openResidentChat(id,encounter){
  if(!chats.some(chat=>chat.id===id)){toast(chatText('この会話を開けませんでした。'));return;}
  if(activeEncounter?.source!==encounter?.source||activeEncounter?.conversationId!==id)endResidentConversation();
  const focusChat=()=>{if(!$('#composer').hidden)$('#prompt').focus({preventScroll:true});if(!readingPlaces.get(id)?.position)scrollChatLatest(id);};
  if(!encounter?.scene){select(id,'chat',focusChat);return;}
  select(id,'town',()=>{
    activeEncounter=encounter;
    residentConversation.show(encounter,{recordOnly:Boolean(chats.find(chat=>chat.id===id)?.project)});
    const sourceMap=encounter.source==='projects'?'#project-village':'#history-village';
    residentConversation.dockIn($('#town-view'),$(sourceMap));
    renderChats(); focusChat();
  });
}
function showProjectMap(){switchView('town',()=>{townSection('projects');projects.focus();});}
function openPartyMap(onOpen){
  switchView('town',()=>{
    townSection('town');
    const facilities=$('#town-facilities');facilities.open=true;town.render();
    facilities.scrollIntoView({block:'start',behavior:'instant'});
    $('#town-walkfield').focus({preventScroll:true});
    onOpen?.();
  });
}
function openPartyBoard(){openPartyMap(()=>town.openBoard());}
let observedInbox;
function receiveInbox(value){
  observedInbox=newestInbox(observedInbox,value);
  state.inbox=observedInbox;
}
const activityView=initActivity({api,demo,storeKey,getState:()=>state,getChats:()=>chats,getContextBoard:()=>contextBoard,getModel:()=>({model:$('#model').value,effort:$('#effort').value}),
  onState:(kind,value)=>{
    if(kind==='inbox'){
      receiveInbox(value);
      if(birthSample)storeVillageBirthSampleRead(localStorage,state.inbox);
    }else state[kind]=value;
    activityView.render();
    birthNotice.render();
  },onOpen:openActivitySource,onVisitBirth:item=>visitBirthOnMap(item.source.conversationId),notify:toast});
const birthNotice=initBirthNotice($('#birth-notice'),{getInbox:()=>state.inbox,getChats:()=>chats,onVisit:item=>activityView.visitBirth(item)});
// The map title is a programmatic entry point, outside the ordinary Tab order.
// Give someone entering the map direct access to its pending report.
$('#village-title').addEventListener('keydown',event=>{
  const report=$('#birth-notice');
  if(event.key==='Tab'&&!event.shiftKey&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!report.hidden){
    event.preventDefault();
    report.focus();
  }
});

function visitReportedBirth(id){
  const item=state.inbox?.items?.find(entry=>entry.type==='chat.born'&&entry.source.conversationId===id);
  return item?activityView.visitBirth(item):visitBirthOnMap(id);
}

function visitBirthOnMap(id){
  if(!chats.some(chat=>chat.id===id&&chat.residentTwin)||$('#workspace').hidden){
    toast(worldText('この村人は今の地図にいません。'));
    return false;
  }
  const origin=birthOrigin||{view,section:currentTownSection,trigger:document.activeElement};
  let started=false;
  switchView('town',()=>{
    townSection('town');
    birthOrigin=origin;
    started=village.visitResident(id);
    if(started){
      $('#history-village').scrollIntoView({block:'nearest',behavior:'instant'});
      birthReturn.focus({preventScroll:true});
    }else{
      if(!birthCamera)birthOrigin=null;
      toast(worldText('この村人は今の地図にいません。'));
    }
  });
  // The camera supplies the transition, including in the expanded workbench.
  if(pendingView==='town')finishViewTransition();
  return started;
}

function renderBirthCamera(){
  if(!birthCamera)return;
  const chat=chats.find(item=>item.id===birthCamera.id);
  const name=chat?.characterName||chat?.title||worldText('村人');
  const label={returning:'元の場所へ戻っています',visiting:'{name}の場所へ移動中',interrupted:'地図を見回し中',arrived:'{name}の場所'}[birthCamera.phase];
  $('#birth-visit-name').textContent=worldText(label,{name});
  $('#birth-return-label').textContent=worldText('元の場所へ戻る');
  birthReturn.setAttribute('aria-disabled',String(birthCamera.phase==='returning'));
}

function updateBirthCamera(next,reason){
  const previous=birthCamera;
  birthCamera=next;
  birthBar.hidden=!next;
  if(next){renderBirthCamera();return;}
  const origin=birthOrigin;
  birthOrigin=null;
  if(reason!=='return'||previous?.phase!=='returning'||!origin||view!=='town')return;
  const restoreFocus=()=>{
    let trigger=origin.trigger;
    if(!trigger?.isConnected&&trigger?.dataset.inboxOpen)trigger=$('[data-inbox-open="'+CSS.escape(trigger.dataset.inboxOpen)+'"]');
    if(trigger?.isConnected&&trigger!==document.body&&trigger.getClientRects().length)trigger.focus({preventScroll:true});
    else if(view==='town')$('#village-canvas').focus({preventScroll:true});
    else $('#town-navigation-title').focus({preventScroll:true});
  };
  if(origin.view!=='town')switchView(origin.view,restoreFocus);
  else{if(origin.section!==currentTownSection)townSection(origin.section);restoreFocus();}
}
function replyMode(chat=chats.find(item=>item.id===selected)){
  return !demo&&!chat?.project&&['responses','gemini'].includes(chat?.apiProvider)?chat.apiProvider:state.executionMode;
}
function isApiMode(mode){return mode==='responses'||mode==='gemini';}
function apiMode(chat){return !demo&&isApiMode(replyMode(chat));}
function apiLabel(mode){return mode==='gemini'?'Gemini API':'Responses API';}
function apiModel(mode){return mode==='gemini'?state.geminiModel:'gpt-4.1';}
function apiCopy(ja,en){return getLocale()==='en'?en:ja;}
function apiCost(mode=replyMode()){
  return [apiLabel(mode),apiCopy('APIの料金・利用枠を使用','Uses API billing and limits'),apiCopy('テキストのみ','Text only')].join(' · ');
}
const localChat=createLocalChatControls({api,onChange:()=>updateComposer()});
const renderChatReply=initChatReply({
  readDraft:()=>({id:selected, actor:draftRole?.actorId, squad:draftRole?.squadId, owner:draftRole?.owner,
    signedIn:state.account?.type==='chatgpt', text:$('#prompt').value,
    pending:pendingSends.has(selected)||Boolean(sendRequests[selected])}),
  setDraft:text=>{ $('#prompt').value=text; $('#prompt').dispatchEvent(new Event('input')); },
  showPermissions:()=>audience.open({chatId:selected}),
  async switchLocal(){
    if(await switchToLocal()){
      if(view==='chat')$('#prompt').focus({preventScroll:true});
    }
  }
});
bindReplyProvider($('#reply-provider'),{
  current:()=>replyMode(),
  local:()=>switchToLocal(selected),
  online:()=>connect(false,null,apiMode()?selected:null),
  responses:()=>selectApiProvider('responses'),
  gemini:()=>selectApiProvider('gemini')
});
async function selectApiProvider(provider){
  const id=selected,label=apiLabel(provider),company=provider==='gemini'?'Google':'OpenAI';
  $('#reply-provider').focus({preventScroll:true});
  const accepted=await confirmCloudAction(
    apiCopy(label+' をこの会話で使いますか？','Use '+label+' for this chat?'),
    apiCopy('送信時に入力文と、起動後にこの会話で同じAPIを使った履歴（最大6往復）を '+company+' に送ります。APIの料金・利用枠が適用されます。切り替えだけでは送信されません。',
      'Each send shares your text and up to six exchanges with this API in this chat since launch with '+company+'. Your API project’s charges and limits apply. Switching sends nothing.'),
    apiCopy('この会話で使う','Use for this chat'));
  if(!accepted||selected!==id||connectionBusy||pendingSends.has(id))return;
  connectionBusy=true;
  try{
    const saved=await api(provider+'/mode',{id,confirmed:true});
    const chat=chats.find(item=>item.id===id);
    if(chat)chat.apiProvider=saved.apiProvider;
  }catch(error){toast(error.message);}
  finally{connectionBusy=false;updateState();renderChats();}
}
const history=initHistory({api,getDemo:()=>demo,isLocal:()=>state.executionMode!=='online',getPersistenceError:()=>state.persistenceError,onRetrySave:async()=>{await api('history/save');state.persistenceError=null;updateState();history.render();},onImported:result=>{
  for(const chat of result.conversations||[])if(!chats.some(item=>item.id===chat.id))chats.push(chat);
  applyChatGroups(result.chatGroups);historyLoaded=true;historyLoadError='';residentTwin.render();renderChats();
},getChats:()=>chats,getProjects:()=>state.projects?.items||[],getProjectLinks:()=>state.world?.links,getSelected:()=>selected,isLoaded:()=>historyLoaded,getError:()=>historyLoadError,
canQuote:id=>view==='chat'&&selected===id&&!$('#composer').hidden&&!$('#prompt').readOnly&&!$('#prompt').disabled,
onQuote:(id,quote)=>{
  if(id!==selected)return chatText('追加先が変わりました。引用を開き直してください。');
  const prompt=$('#prompt'),next=[prompt.value,quote].filter(Boolean).join('\n\n');
  if(next.length>8000)return chatText('下書きが長すぎます。引用する範囲を小さくしてください。');
  prompt.value=next;drafts[id]=next;persist();updateComposer();
  requestAnimationFrame(()=>{if(selected===id&&view==='chat')prompt.focus();});
},onCreate:async projectContextId=>{
  const chat=await api('conversations',{projectContextId,locale:getLocale()});
  if(!chats.some(item=>item.id===chat.id))chats.push(chat);
  select(chat.id,'chat',()=>$('#prompt').focus());
},onSelect:openHistorySource});
function openWorkConversation(id,anchor){
  const chat=chats.find(item=>item.id===id);
  if(!chat)return toast(chatText('元の会話が見つかりません。'));
  const source=anchor&&findAnchoredMessage(chat,anchor);
  if(anchor&&!source)toast(chatText('元の発言が見つかりません。'));
  openHistorySource(id,source?.domId);
}
function openHistorySource(id,messageId){
  residentTwin.close();
  offlineBrowsing=true;updateState();
  select(id,'chat',()=>requestAnimationFrame(()=>{
    if(selected!==id||view!=='chat')return;
    const panel=panels.get(id),source=messageId&&panel?.messages.get(messageId);
    if(source){source.tabIndex=-1;source.focus({preventScroll:true});source.scrollIntoView({block:'center'});}
    else panel?.element.focus({preventScroll:true});
  }));
  renderChats();
}
function openActivitySource(source){
 const target=source.type==='schedule'?source.target:source;
 if(!target||target.type==='none')return switchView('schedules');
 const id=target.id||target.conversationId||target.todoId||target.questId;
 if(target.type==='chat'){if(!chats.some(chat=>chat.id===id))return toast(chatText('元の会話が見つかりません。'));return select(id);}
 if(target.type==='todo'){if(!state.todos?.items.some(item=>item.id===id))return toast(chatText('元のTODOが見つかりません。'));return switchView('todos',()=>todoView.open(id));}
 if(target.type==='party'){
  if(source.todoId&&state.todos?.items.some(item=>item.id===source.todoId))return switchView('todos',()=>todoView.open(source.todoId));
  if(id&&state.party?.quest?.id!==id)toast(chatText('過去のクエストの通知です。現在保存されている冒険の記録を開きます。'));
  return switchView('tavern');
 }
 switchView('schedules');
}
function openVillageQuest(activity){
 const sampleId=villageSample&&!state.todos?.items?.some(item=>item.id===activity.todoId)&&villageDemoQuestSource(activity.todoId);
 if(sampleId)return select(sampleId,'chat',()=>panels.get(sampleId)?.element.focus({preventScroll:true}));
 if(activity.todoId&&state.todos?.items.some(item=>item.id===activity.todoId))return switchView('todos',()=>todoView.open(activity.todoId));
 if(activity.questId&&state.party?.quest?.id===activity.questId||!activity.questId&&!activity.todoId)return switchView('tavern');
 if(activity.targetConversationId&&chats.some(chat=>chat.id===activity.targetConversationId))return select(activity.targetConversationId,'chat',()=>panels.get(activity.targetConversationId)?.element.focus({preventScroll:true}));
 toast(chatText('この依頼の元の記録が見つかりません。'));
}
function currentChatGroup(){return groupForConversation(state.chatGroups,chats,selected)||chatGroupsFor(state.chatGroups,chats)[0];}
function chooseChatGroup(group, focusInput=false){
  const id=tabDestination(group);
  if(!id)return;
  select(id,'chat',focusInput?()=>{if(!$('#composer').hidden)$('#prompt').focus({preventScroll:true});}:undefined,group.conversationIds.length===1?1:4);
}
async function addChatGroup(){
  let result;
  if(demo){
    const groups=chatGroupsFor(state.chatGroups,chats),id=crypto.randomUUID();
    const conversations=nameDemoChats([{id:crypto.randomUUID(),title:chatText('チャット {index}',{index:groups.length+1}),status:'idle',messages:[]}]);
    const group={id,title:chatText('チャット {index}',{index:groups.length+1}),conversationIds:conversations.map(chat=>chat.id)};
    result={group,conversations,chatGroups:{version:1,revision:(state.chatGroups?.revision||0)+1,items:[...groups,group]}};
  }else result=await api('chat-groups',{single:true,locale:getLocale()});
  for(const chat of result.conversations)if(!chats.some(item=>item.id===chat.id))chats.push(chat);
  applyChatGroups(result.chatGroups);chooseChatGroup(result.group,true);
}
function applyChatGroups(value){
  if(!value||(value.revision||0)<(state.chatGroups?.revision||0))return;
  state.chatGroups=value;renderedNavigation='';workspaceTabs.render();
}
function applyPartyState(value){
  if(!value||(value.revision||0)<(state.party?.revision||0))return;
  state.party=value;updateComposer();equipment.render();town.render();village.render();pluginView.render();
}
function applyDiscoveryState(value){
  if(!value||(value.revision||0)<(state.discoveries?.revision||0))return;
  state.discoveries=value;discoveries.render();
}
function applyAdventureState(value){
  if(!value||(value.revision||0)<(state.adventure?.revision||0))return;
  state.adventure=value;
  if(demo&&value.journal?.length){recordSampleVillageResult(chats,value.journal[0]);renderChats();}
  adventure.render();discoveries.render();town.render();
  updateAdventureReturn();
}
function updateAdventureReturn(){
  const button=$('#party-world-return');
  button.hidden=!state.adventure?.active&&!state.adventure?.candidate;
  button.textContent=state.adventure?.candidate?chatText('世界地図で成果を確認 →'):chatText('世界地図へ戻る →');
}
function townSection(section){
  currentTownSection=section;
  updateTownDraftLink(chats.find(chat=>chat.id===selected));
  projects.setVisible(view==='town'&&section==='projects',{preserveEncounter:activeEncounter?.source==='projects'&&view==='chat'});
  for(const id of ['history-village','adventure-world','town-facilities'])$('#'+id).hidden=section==='projects';
  for(const [id,value] of [['adventure-home','adventure'],['adventure-town-nav','town']]){
    const button=$('#'+id);
    if(view==='town'&&(section===value||section==='projects'&&value==='town'))button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
  }
  village.setVisible(view==='town'&&section==='town'&&!$('#town-view').hidden&&!$('#workspace').hidden,{preserveEncounter:activeEncounter?.source==='village'&&view==='chat'});
  updateAppNavigation();
}
function updateAccountActions() {
  const showLogin = desktop && !demo && state.executionMode === 'local';
  $('#chat-chatgpt-login').hidden = !showLogin;
  if(showLogin){
    const label = state.account?.type==='chatgpt' ? chatText('Codex に切り替える') : chatText('ChatGPTでログイン');
    $('#chat-chatgpt-login').setAttribute('data-signed-in',String(state.account?.type==='chatgpt'));
    $('#chat-cloud-label').textContent=label;
    $('#chat-chatgpt-login').setAttribute('aria-label',label);
  }
  $('#town-chatgpt-login').hidden = !showLogin || view === 'settings';
  $('#settings-connect-btn').hidden = view !== 'settings';
}
function updateAppNavigation(){
  const titles={chat:chatText('会話'),tavern:chatText('仲間'),equipment:chatText('装備'),castle:chatText('依頼'),terminal:chatText('ターミナル'),usage:chatText('利用状況'),settings:t('shell.settings.account','ChatGPT アカウント接続'),todos:chatText('依頼ノート'),image:chatText('画像と資料'),backlog:'Backlog',teams:'Teams',inbox:chatText('お知らせ'),reports:chatText('日報'),schedules:chatText('予約')};
  $('#town-navigation-title').textContent=view==='town'?(currentTownSection==='projects'?chatText('開発の街'):currentTownSection==='town'?chatText('村'):chatText('冒険')):(titles[view]||chatText('旅人の街'));
  updateAccountActions();
  for(const [id,current]of [['town-nav-tavern',view==='tavern'],['town-nav-chat',view==='chat'],['town-tools-toggle',!['town','tavern','chat'].includes(view)]]){
    const node=$('#'+id);if(current)node.setAttribute('aria-current','page');else node.removeAttribute('aria-current');
  }
}
function applyVillageState(value){
  if(!value||value.revision<(state.village?.revision||0))return;
  state.village=value;village.render();updateChatIdentity();
}

function persist() {
  const villageDrafts=hasDraftShelf?draftShelf.entries().map(row=>row.owner===draftRole?.owner&&row.actorId===draftRole.actorId?{...row,text:null}:row):null;
  const villageSends=hasScopedSends?draftShelf.pendingEntries().map(row=>row.owner===draftRole?.owner&&row.actorId===draftRole.actorId?{...row,request:null}:row):null;
  const savedDrafts=Object.fromEntries(Object.entries(drafts).filter(([,text])=>text!==''));
  try {
    localStorage.setItem(storeKey + '-drafts', JSON.stringify(savedDrafts));
    if(villageDrafts)localStorage.setItem(storeKey+'-village-drafts',JSON.stringify(villageDrafts.map(row=>row.text===null?{...row,text:savedDrafts[row.conversationId]}:row)));
    localStorage.setItem(storeKey + '-send-requests', JSON.stringify(sendRequests));
    if(villageSends)localStorage.setItem(storeKey+'-village-sends',JSON.stringify(villageSends.map(row=>row.request===null?{...row,request:sendRequests[row.conversationId]}:row)));
    localStorage.setItem(storeKey + '-selected', selected || '');
    localStorage.setItem(storeKey + '-layout', layout);
  } catch {}
  desktopDrafts?.persist({drafts:savedDrafts,...(villageDrafts?{villageDrafts}:{}),...(villageSends?{villageSends}:{}),sendRequests,selected:selected || null,layout,motion:motionPreference});
}
function setText(selector, value) { const element = $(selector); if (element && element.textContent !== String(value)) element.textContent = value; }
function toast(message) {
  setText('#toast', message);
  $('#toast').hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('#toast').hidden = true, 5500);
}
async function api(route, data = {}, signal) {
  const response = await fetch('/api/' + route, {method:'POST', headers:{'Content-Type':'application/json', 'X-Chat-UI':'1'}, body:JSON.stringify(data), signal});
  const result = await response.json();
  if (!response.ok) {
    const reason=result.error || '操作に失敗しました。';
    throw Object.assign(Error(chatError(reason)),{displayReason:reason});
  }
  return result;
}
function loginUrl() {
  if (state.executionMode !== 'online') return null;
  try {
    const url = new URL(state.login?.authUrl);
    if (url.href.length <= 8192 && url.protocol === 'https:' && !url.username && !url.password && (!url.port || url.port === '443') && ['auth.openai.com','login.openai.com','chatgpt.com','auth.chatgpt.com'].includes(url.hostname)) return url.href;
  } catch {}
  return null;
}
function canOpenLoginInSafari() {
  return !demo && desktop?.platform === 'darwin' && typeof desktop.openLoginInSafari === 'function';
}
let loginOpenRequest = 0;
async function openDesktopLogin(url, inSafari = false) {
  if (demo || !desktop || serverUnavailable || !url || url !== loginUrl() || (inSafari && !canOpenLoginInSafari())) return;
  const loginId = state.login.loginId;
  const request = ++loginOpenRequest;
  const isCurrent = () => request === loginOpenRequest && !serverUnavailable &&
    state.login?.loginId === loginId && loginUrl() === url;
  connectionRequested = true;
  let error = '';
  try {
    if (inSafari) await desktop.openLoginInSafari(url);
    else await desktop.openExternal(url);
  } catch {
    if (!isCurrent()) return;
    if (!inSafari && canOpenLoginInSafari()) return openDesktopLogin(url, true);
    if (inSafari) error = 'Safariを開けませんでした。ログインリンクをコピーしてブラウザに貼り付けてください。';
    else error = 'ブラウザを開けませんでした。ログインリンクをコピーしてブラウザに貼り付けてください。';
  }
  if (!isCurrent()) return;
  loginHandoff.openAttempted = true;
  loginHandoff.openError = error;
  if (error) {
    $('#connect-login-options').open = true;
    if ($('#connect-screen').hidden) toast(chatText(error));
  }
  updateConnectionScreen();
}
async function copyLoginLink() {
  const url = loginUrl();
  if (!url || serverUnavailable || connectionBusy) return;
  connectionRequested = true;
  const loginId = state.login.loginId;
  let copied;
  try {
    await navigator.clipboard.writeText(url);
    copied = true;
  } catch { copied = false; }
  if (serverUnavailable || state.login?.loginId !== loginId || url !== loginUrl()) return;
  loginHandoff.copied = copied;
  loginHandoff.manual = !copied;
  updateConnectionScreen();
  if (loginHandoff.manual) {
    const field = $('#connect-manual-login');
    field.focus();
    field.select();
  }
}
async function openTeamsExternal(value){
 if(demo)throw Error(chatText('デモではMicrosoftの認証画面やTeamsを開きません。'));
 let url;try{url=new URL(value);}catch{throw Error(chatText('Teamsのリンクを確認できません。'));}
 const device=url.href==='https://microsoft.com/devicelogin',teams=url.hostname==='teams.microsoft.com'&&url.pathname.startsWith('/l/');
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.href.length>6000||(!device&&!teams))throw Error(chatText('Microsoftの接続画面またはTeamsのメッセージリンクだけを開けます。'));
 if(desktop)await desktop.openExternal(url.href);else window.open(url.href,'_blank','noopener,noreferrer');
}
function practiceMode(){return desktop?.isTauri===true&&desktop.practice===true&&state.practice===true;}
function backendError() {
  return serverUnavailable ? chatText('GUIサーバーとの接続が切れました。サーバーの起動を確認して再接続してください。') : state.error;
}
function updateConnectionScreen() {
  const practice=practiceMode();
  $('#connect-practice-badge').hidden=!practice;$('#practice-banner').hidden=!practice;
  document.body.classList.toggle('practice-mode',practice);
  const authenticated = state.connected && state.account?.type === 'chatgpt' && !state.login;
  const showWorkspace = demo || offlineBrowsing || (connectionRequested && !connectionBusy && !connectionError && !serverUnavailable && authenticated);
  if (!showWorkspace || serverUnavailable || state.executionMode !== 'local') finishInlineConsent?.(false, false);
  const workspace = $('#workspace'), screen = $('#connect-screen'), changed = workspace.hidden === showWorkspace;
  if (!showWorkspace && workspaceMenuOpener) closeWorkspaceMenu(false);
  workspace.hidden = !showWorkspace;
  workspace.inert = !showWorkspace;
  screen.hidden = showWorkspace;
  const waiting = state.executionMode === 'online' && Boolean(state.login && !serverUnavailable), url = waiting ? loginUrl() : null;
  const options = $('#connect-login-options');
  if (loginHandoff.loginId !== state.login?.loginId || !waiting) {
    loginHandoff = {loginId:state.login?.loginId};
    options.open = false;
  }
  const error = connectionError || (waiting && !url ? 'ログインリンクを確認できません。ログインを最初からやり直してください。' : '') ||
    loginHandoff.openError || (!authenticated || serverUnavailable ? backendError() : '') || '';
  const showLogin = waiting && !booting && !connectionBusy;
  const connecting = connectionBusy && !switchingToLocal;
  $('#start-connect').hidden = showLogin;
  $('#start-connect').disabled = booting || connectionBusy;
  $('#open-offline').disabled = booting || connectionBusy;
  $('#connect-spinner').hidden = !(booting || connecting);
  $('#connect-screen').setAttribute('aria-busy', String(booting || connectionBusy));
  const action = authenticated && !serverUnavailable ? 'Codex を使う' : 'ChatGPTでログイン';
  setText('#start-connect-label', chatText(booting ? '準備中…' : connecting ? '接続中…' : error ? '再接続' : action));
  setText('#connect-login-label', chatText(desktop && loginHandoff.openAttempted ? 'ブラウザをもう一度開く' : 'ブラウザでログイン画面を開く'));
  const status = booting ? chatText('保存した街の状態を読み込んでいます…') : switchingToLocal ? chatText('ローカルモードに切り替えています…') : connecting ? chatText('Codexへの接続・ログイン状態を確認しています…') : url && loginHandoff.openAttempted && !loginHandoff.openError ? chatText('ブラウザでログインを完了してください。完了後にメイン画面へ進みます。') : '';
  setText('#connect-status', status); $('#connect-status').hidden = !status;
  setText('#connect-error', chatError(error)); $('#connect-error').hidden = !error;
  const link = $('#connect-login-link'), linkWasHidden = link.hidden;
  link.hidden = !showLogin || !url;
  if (!link.hidden) link.href = url; else link.removeAttribute('href');
  options.hidden = !showLogin;
  const needsHelp = showLogin && Boolean(error);
  if (needsHelp !== Boolean(loginHandoff.needsHelp)) options.open = needsHelp;
  loginHandoff.needsHelp = needsHelp;
  $('#connect-safari-login').hidden = !url || !canOpenLoginInSafari();
  $('#connect-copy-login').hidden = !url;
  $('#connect-copy-status').hidden = !loginHandoff.copied;
  setText('#connect-copy-status', loginHandoff.copied ? chatText('ログインリンクをコピーしました。ブラウザに貼り付けてください。') : '');
  const manual = $('#connect-manual-login');
  manual.hidden = $('#connect-manual-label').hidden = !showLogin || !url || !loginHandoff.manual;
  if (manual.value !== (manual.hidden ? '' : url)) manual.value = manual.hidden ? '' : url;
  if (changed) {
    if (showWorkspace) { applyView(view); $(view === 'chat' ? '#prompt' : '#town-navigation-title').focus(); }
    else {
      clearTimeout(viewTransitionTimer); pendingView = null; pendingViewFocus = null; viewTransition.hidden = true;
      $('#open-offline').focus();
      equipment.invalidate();
    }
  }
  if (!showWorkspace && linkWasHidden && !link.hidden) link.focus();
  contextSharing.render();
  mediaView.visible(showWorkspace&&view==='image');
}
let terminal, terminalFit, terminalSession, terminalStream, terminalOpening;
let terminalWriting = Promise.resolve(), terminalResizeTimer;
function terminalStatus(text, running = false) {
  setText('#terminal-status', text);
  $('#terminal-interrupt').disabled = !running;
  $('#terminal-close').disabled = !running;
}
function writeTerminal(data) {
  const session = terminalSession;
  if (!session || session.ended) return;
  // Preserve keystroke order and keep each paste within the server input bound.
  for (let start = 0; start < data.length; start += 4096) {
    const chunk = data.slice(start, start + 4096);
    terminalWriting = terminalWriting.then(() => api('terminal/input', {id:session.id, data:chunk})).catch(error => { terminalStatus(error.message); });
  }
}
function fitTerminal() {
  if (view !== 'terminal' || !terminal || !$('#terminal-container').clientHeight) return;
  terminalFit.fit();
}
async function openTerminal(permit) {
  if (terminalOpening) return terminalOpening;
  if (demo || !permit) return;
  const restart = Boolean(terminal);
  terminalOpening = (async () => {
    $('#terminal-start').disabled = true;
    terminalStatus(chatText('起動中…'));
    try {
      if (!terminal) {
        const [{Terminal}, {FitAddon}] = await Promise.all([import('/vendor/xterm.mjs'), import('/vendor/addon-fit.mjs')]);
        terminal = new Terminal({cursorBlink:true, fontFamily:'"Share Tech Mono", monospace', fontSize:14, scrollback:3000, screenReaderMode:true, theme:{background:'#090f17',foreground:'#c6e9e5',cursor:'#a5fff1',selectionBackground:'#416b7c80'}});
        terminalFit = new FitAddon(); terminal.loadAddon(terminalFit);
        terminal.open($('#terminal-container'));
        terminal.textarea.setAttribute('aria-label', chatText('ターミナル入力'));
        terminal.onData(writeTerminal);
        terminal.onResize(({cols,rows}) => {
          clearTimeout(terminalResizeTimer);
          terminalResizeTimer = setTimeout(() => { if (terminalSession && !terminalSession.ended) api('terminal/resize',{id:terminalSession.id,cols,rows}).catch(error => terminalStatus(error.message)); },120);
        });
        new ResizeObserver(fitTerminal).observe($('#terminal-container'));
      }
      if (restart) { await closeTerminal(); terminal.reset(); }
      await document.fonts.ready;
      fitTerminal();
      terminalSession = await api('terminal/start',{cols:terminal.cols,rows:terminal.rows,permit});
      const session = terminalSession;
      terminalStream = new EventSource('/api/terminal/events?id=' + encodeURIComponent(session.id));
      const stream = terminalStream;
      stream.addEventListener('open', () => terminalStatus(session.shell + ' · ' + session.cwd, true));
      stream.addEventListener('output', event => terminal.write(JSON.parse(event.data).data));
      stream.addEventListener('gap', () => terminal.writeln('\r\n[' + chatText('再接続前の古い出力を省略しました') + ']'));
      stream.addEventListener('exit', event => {
        const result = JSON.parse(event.data); session.ended = true; stream.close();
        terminal.writeln('\r\n[' + chatText('シェル終了: {code}', {code:result.exitCode}) + ']'); terminalStatus(chatText('終了 · 新しいシェルで再開できます'));
      });
      stream.onerror = () => {
        if (stream.readyState === EventSource.CLOSED) { session.ended = true; terminalStatus(chatText('接続終了 · 新しいシェルで再開できます')); }
        else terminalStatus(chatText('ターミナルに再接続中…'));
      };
      terminalStatus(session.shell + ' · ' + session.cwd, true);
      terminal.focus();
    } catch (error) { terminalStatus(chatText('起動失敗: ') + error.message); throw error; }
    finally { $('#terminal-start').disabled = false; }
  })();
  try { await terminalOpening; } finally { terminalOpening = null; }
}
async function closeTerminal() {
  const session = terminalSession;
  terminalStream?.close(); terminalStream = null;
  terminalSession = null;
  clearTimeout(terminalResizeTimer);
  if (session) await api('terminal/close',{id:session.id});
  terminalStatus(chatText('終了 · 新しいシェルで再開できます'));
}
$('#terminal-start').onclick = () => audience.open({tool:'terminal'});
$('#terminal-interrupt').onclick = () => { writeTerminal('\u0003'); terminal?.focus(); };
$('#terminal-close').onclick = () => closeTerminal().catch(error => toast(error.message));
addEventListener('pagehide', () => {
  rememberReading();
  finishInlineConsent?.(false, false);
  if (terminalSession) fetch('/api/terminal/close',{method:'POST',headers:{'Content-Type':'application/json','X-Chat-UI':'1'},body:JSON.stringify({id:terminalSession.id}),keepalive:true}).catch(() => {});
});

let pendingView = null, pendingViewFocus, viewTransitionTimer;
const viewTransition = $('#view-transition');
function applyView(next) {
  if(next==='terminal'&&!terminalAvailable)next='chat';
  residentConversation.undock();
  if(next!=='chat')endResidentConversation();
  if(next==='backlog'&&!pluginView.enabled())next='settings';
  if(next==='teams'&&!pluginView.teamsEnabled())next='settings';
  view = next;
  document.body.dataset.view=next;
  $('#town-navigation').hidden=false;
  townSection(currentTownSection);
  if(next==='chat')$('#town-nav-chat').setAttribute('aria-current','page');else $('#town-nav-chat').removeAttribute('aria-current');
  for (const name of ['chat','terminal','usage','settings','equipment','tavern','castle','todos','image','backlog','teams','town','inbox','reports','schedules']) $('#' + name + '-view').hidden = name !== next;
  $$('button[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === next));
  const subtitles = {chat:'A2ACRAFT · TOPPY', terminal:'LOCAL TERMINAL', usage:'CODEX PLAN · ACCOUNT QUOTA', settings:'CHATGPT AUTH · LOCAL APP SERVER',equipment:'SKILL EQUIPMENT · ADVENTURER’S SHOP',tavern:'TAVERN · PARTY QUEST',castle:'CASTLE · QUEST REQUEST',todos:'TODO · PARTY QUEST',image:'IMAGE · ORIGINAL MEDIA',backlog:'EXTERNAL SERVICE · PLUGIN',teams:'TEAMS · REVIEWED REPLY',town:'ADVENTURER’S TOWN',inbox:'INBOX · LOCAL ACTIVITY',reports:'DAILY REPORT · SAVED RECORDS',schedules:'SCHEDULED TASKS · LOCAL REMINDERS'};
  setText('#page-subtitle', subtitles[next]);
  contextSharing.render();
  if (next === 'terminal') { fitTerminal(); terminal?.focus(); }
  if (next === 'equipment') equipment.open();
  if (next === 'tavern') party.open();
  if (next === 'castle') party.open().then(()=>castle.open());
  if (next === 'todos') todoView.open();
  if (next === 'image') mediaView.open();
  if (['inbox','reports','schedules'].includes(next))activityView.open(next);
  mediaView.visible(next==='image');
  town.setView(next);
  village.setVisible(next==='town'&&currentTownSection==='town',{preserveEncounter:activeEncounter?.source==='village'&&next==='chat'});
  projects.setVisible(next==='town'&&currentTownSection==='projects',{preserveEncounter:activeEncounter?.source==='projects'&&next==='chat'});
  adventure.render();discoveries.render();
  workspaceTabs.render();
  if(next==='town')pollProjectPRs?.();
  if(next==='chat'){if(activeEncounter)renderChats();else updateComposer();}
}
function finishViewTransition() {
  clearTimeout(viewTransitionTimer);
  viewTransition.hidden = true;
  if (!pendingView) return;
  const next = pendingView, onSwitch = pendingViewFocus;
  pendingView = null; pendingViewFocus = null;
  applyView(next);
  if (onSwitch) onSwitch();
  else if (view === 'settings') {
    const connectButton = $('#settings-connect-btn');
    connectButton.scrollIntoView({block:'nearest', inline:'nearest'});
    connectButton.focus({preventScroll:true});
  }
}
function switchView(next, onSwitch) {
  if ($('#workspace').hidden) return;
  if (next !== view) {
    if(view==='chat')rememberReading();
    finishInlineConsent?.(false, false);
    closeWorkspaceMenu(false);
  }
  if(!townToolsOpen){
    const changed=next!==view;
    pendingView=next;pendingViewFocus=onSwitch;finishViewTransition();
    if(changed&&view!=='settings'&&document.body.dataset.motion!=='reduced'&&!reducedMotion.matches){
      $('#'+view+'-view').animate([{opacity:.65,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:160,easing:'ease-out'});
    }
    return;
  }
  if (next === view || document.body.dataset.motion === 'reduced' || reducedMotion.matches) {
    pendingView = next; pendingViewFocus = onSwitch;
    finishViewTransition();
    return;
  }
  const transitioning = pendingView !== null;
  pendingView = next; pendingViewFocus = onSwitch;
  if (transitioning) return;
  viewTransition.hidden = false;
  // Fall back if an animation is interrupted or its end event is not delivered.
  viewTransitionTimer = setTimeout(finishViewTransition, 650);
}
viewTransition.addEventListener('animationend', event => {
  if (event.target === viewTransition) finishViewTransition();
});
function buckets() {
  return state.limits?.rateLimitsByLimitId ? Object.values(state.limits.rateLimitsByLimitId) : state.limits?.rateLimits ? [state.limits.rateLimits] : [];
}
function windowLabel(window, fallback) {
  const minutes = window.windowDurationMins;
  if (!Number.isFinite(minutes)) return fallback;
  if (minutes >= 1440 && minutes % 1440 === 0) return chatText('{duration}日間の枠', {duration:minutes / 1440});
  if (minutes >= 60 && minutes % 60 === 0) return chatText('{duration}時間の枠', {duration:minutes / 60});
  return chatText('{duration}分間の枠', {duration:minutes});
}
function quotaHtml() {
  let output = '';
  for (const bucket of buckets()) for (const [index, window] of [bucket.primary, bucket.secondary].entries()) if (window) {
    const valid = Number.isFinite(window.usedPercent) && window.usedPercent >= 0 && window.usedPercent <= 100;
    const left = valid ? Math.round(100 - window.usedPercent) : null;
    const reset = window.resetsAt ? new Date(window.resetsAt * 1000).toLocaleString(getLocale(), {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'}) : chatText('未取得');
    output += `<div class="quota-window"><div class="quota-label"><span>${esc(windowLabel(window,index ? chatText('追加枠') : chatText('利用枠')))}</span><strong>${left === null ? '—' : left + '%'} <small>${chatText('残り')}</small></strong></div><div class="bar"><div class="fill ${left !== null && left <= 20 ? 'warn' : ''}" style="width:${left || 0}%"></div></div><div class="quota-reset">${esc(bucket.limitName || bucket.limitId || 'Codex')} · ${esc(chatText('{when} リセット', {when:reset}))}</div></div>`;
  }
  return output || `<div class="quota-window"><div class="quota-label"><span>${chatText('利用枠')}</span><strong>— <small>${chatText('未取得')}</small></strong></div><div class="bar"></div><div class="quota-reset">${chatText('接続後に実際の残量を表示します')}</div></div>`;
}
function updateState() {
  receiveInbox(state.inbox);
  birthNotice.render();
  residentTwin.render();
  projects.render();
  if(!demo&&state.plugins)pluginView.hydrate(state.plugins);else pluginView.render();todoView.hydrate();mediaView.render();
  if(!demo){pluginView.teamsStatusChanged(state.teams);pluginView.teamsDraftsChanged(state.teamsDrafts);}
  updateConnectionScreen();
  town.render();
  village.render();
  workspaceTabs.render();
  $('#quota-windows').innerHTML = quotaHtml();
  $('#usage-detail').innerHTML = '<div class="quota-windows">' + quotaHtml() + '</div>';
  setText('#plan-caption', state.account?.type === 'chatgpt' ? (state.account.planType || 'ChatGPT').toUpperCase() + ' · ' + (demo ? 'SAMPLE' : 'CONNECTED') : chatText('ChatGPTログイン待ち'));
  $('#connection-dot').classList.toggle('mint', state.connected);
  setText('#connection-text', demo ? 'DEMO MODE' : apiMode() ? apiLabel(replyMode()).toUpperCase() : state.executionMode==='local' ? 'LOCAL' : state.connected ? 'APP SERVER ONLINE' : 'DISCONNECTED');
  setText('#quota-updated', state.updatedAt ? chatText('{when} 更新', {when:new Date(state.updatedAt).toLocaleTimeString(getLocale(),{hour:'2-digit',minute:'2-digit'})}) : chatText('未取得'));
  const localMode=!demo&&(apiMode()||state.executionMode==='local');
  $('#settings-local-mode').hidden=demo||state.executionMode!=='online';
  $('#settings-local-mode').disabled=booting||connectionBusy;
  const offline=offlineBrowsing&&!demo&&(localMode||!state.connected||state.account?.type!=='chatgpt');
  const policyReason=!state.policy?.ok?state.policy?.reason||'':'';
  // Only routine sign-in guidance becomes a chip. Unknown policy failures,
  // persistence failures and runtime errors must retain their full notice.
  const routineSignIn=['','Codexに接続してください。','ChatGPTアカウントでログインしてください。APIキー接続は利用できません。'].includes(policyReason);
  const blockingNotice=state.persistenceError||backendError()||(!routineSignIn&&!localMode?policyReason:'');
  $('#chat-connect').hidden=!offline||localMode;
  $('#notice').dataset.kind=blockingNotice?'error':offline?'offline':'policy';
  setText('#notice',chatError(blockingNotice||(apiMode()?apiCost():localMode?chatText('ローカルモード · AI利用料なし'):offline?chatText('Codexは未接続です。送信するにはCodexに接続してください。'):policyReason)));
  history.render();
  setText('#connect-btn', demo ? 'DEMO ONLINE' : localMode ? chatText('Codex を使う') : state.connected ? (state.account?.type === 'chatgpt' ? 'CODEX ONLINE ✓' : chatText('ChatGPTでログイン ↗')) : chatText('Codexに接続 ↗'));
  setText('#auth-pill', state.account?.type === 'chatgpt' ? chatText('ChatGPT認証済み') : state.connected ? chatText('未ログイン') : chatText('未接続'));
  setText('#account-label', state.account?.type === 'chatgpt' ? (state.account.email || chatText('ChatGPTアカウント')) + ' · ' + (state.account.planType || '') : chatText('アカウント未接続'));
  $('#logout-btn').disabled = !state.account || chats.some(active);
  $('#login-btn').disabled = chats.some(active);
  const oldModel = $('#model').value, models = state.models || [];
  $('#model').innerHTML = models.length ? models.map(model => `<option value="${esc(model.model)}">${esc(model.displayName || model.model)}</option>`).join('') : `<option value="">${chatText('接続後にモデルを取得')}</option>`;
  if (models.some(model => model.model === oldModel)) $('#model').value = oldModel;
  else if (models.length) $('#model').value = (models.find(model => model.isDefault) || models[0]).model;
  updateEfforts();
  const url = loginUrl(), link = $('#login-link');
  link.hidden = true;
  if (url && !serverUnavailable) { link.href = url; link.hidden = false; } else link.removeAttribute('href');
  results?.render();
  updateComposer();
}
function updateEfforts() {
  const oldEffort = $('#effort').value, model = state.models.find(model => model.model === $('#model').value);
  const choices = model?.supportedReasoningEfforts || [{reasoningEffort:'medium'}];
  const names = {none:chatText('なし'), minimal:chatText('最小'), low:chatText('軽め'), medium:chatText('標準'), high:chatText('深め'), xhigh:chatText('最大')};
  $('#effort').innerHTML = choices.map(choice => `<option value="${esc(choice.reasoningEffort)}">${esc(names[choice.reasoningEffort] || choice.reasoningEffort)}</option>`).join('');
  $('#effort').value = choices.some(choice => choice.reasoningEffort === oldEffort) ? oldEffort : (model?.defaultReasoningEffort || choices[0]?.reasoningEffort || 'medium');
  if(practiceMode()&&!practiceEffortInitialized&&model){practiceEffortInitialized=true;if(choices.some(choice=>choice.reasoningEffort==='low'))$('#effort').value='low';}
}
function createPanel(chat) {
  const element = document.createElement('article');
  element.className = 'chat-panel';
  element.tabIndex = 0;
  element.dataset.select = chat.id;
  element.innerHTML = '<div class="panel-head"><div class="panel-name"><span class="panel-index"></span><span class="panel-title"></span></div><div class="panel-state"><span class="pane-spinner" aria-hidden="true" hidden></span><span class="status"></span><button class="context-share text-btn" >↗</button></div></div><div class="messages"></div><div class="panel-error" hidden></div><details class="panel-notice" hidden><summary class="panel-notice-title"></summary><p class="panel-notice-body"></p></details><div class="panel-foot"><span class="panel-model"></span><span class="context-count" hidden></span><span class="panel-count"></span></div>';
  element.querySelector('.messages').dataset.chat = chat.id;
  const result = {element, messages:new Map()};
  panels.set(chat.id, result);
  return result;
}
function streamingMessage(chat) {
  if (chat.status !== 'running') return null;
  let lastPrompt = -1, lastAssistant = -1;
  chat.messages.forEach((message, index) => { if (message.role === 'user' && !message.steer) lastPrompt = index; if (message.role === 'assistant') lastAssistant = index; });
  return lastAssistant > lastPrompt ? chat.messages[lastAssistant] : null;
}
function renderWelcome(empty,chat,residentView) {
  const mode=replyMode(chat),local=isApiMode(mode)||mode==='local';
  const welcome=!demo && (local || mode==='online') && chats.length===1 &&
    !chat.messages?.length && !chat.residentTwin && !chat.migration && !chat.project &&
    !residentView && !active(chat) && !chat.error;
  empty.dataset.mode=mode;
  empty.dataset.work=String(chat.workMode==='work');
  empty.dataset.welcome=String(welcome);
  const detail=isApiMode(mode)?apiCost(mode):local ? '端末内 AI で相談できます。\nファイルの作成や編集は Codex に任せられます。'
    : chat.workMode==='work' ? 'Codex がこの会話の専用フォルダで作業します。'
    : 'Codex に相談できます。\nファイルを作るには「ファイル作業を許可」を選びます。';
  empty.querySelector('p').textContent=welcome?chatText('今日は何を進めますか？'):chatText('この会話へ入力できます');
  empty.querySelector('small').textContent=welcome?chatText(detail):chatText('下の入力欄から相談を始めましょう');
  empty.querySelector('.empty-icon').textContent=welcome?'A2ACraft':'＋';
  let resume=empty.querySelector('#chat-open-history');
  if(welcome){
    if(!resume){
      resume=document.createElement('button');
      resume.type='button';resume.id='chat-open-history';
      resume.onclick=()=>history.open();
      empty.append(resume);
    }
    resume.textContent=chatText('過去の会話を開く');
  }else resume?.remove();
  const sample=empty.querySelector('#chat-try-sample');
  if(!welcome || !local)sample?.remove();
  else if(!sample){
    const button=document.createElement('button');
    button.id='chat-try-sample';button.type='button';button.className='text-btn';
    setWorldLabel(button,'サンプルの村へ →');
    button.onclick=()=>openVillageSample('chat');
    empty.append(button);
  }
}
function updatePanel(chat, index) {
  const panel = panels.get(chat.id) || createPanel(chat), element = panel.element;
  element.querySelector('.panel-head').title=chatText('別のペインへドラッグしてコンテキストを共有');
  const share=element.querySelector('.context-share');share.title=chatText('共有先を選択');share.setAttribute('aria-label',chatText('この会話のコンテキストを共有'));
  element.classList.toggle('selected', chat.id === selected);
  for (const status of ['running','starting','stopping']) element.classList.toggle('is-' + status, chat.status === status);
  element.setAttribute('aria-label', chatText('{title}を選択', {title:chat.title}));
  element.setAttribute('aria-busy', String(active(chat)));
  element.querySelector('.pane-spinner').hidden = !active(chat);
  element.querySelector('.panel-index').textContent = chatText('会話 {index}', {index:index + 1});
  element.querySelector('.panel-title').textContent = chat.title;
  const status = element.querySelector('.status');
  status.className = 'status' + (active(chat) ? ' running' : chat.id === selected ? ' selected-status' : '');
  status.textContent = (chat.id === selected ? chatText('選択中 · ') : '') + (chatText(statusLabels[chat.status] || chat.status));
  const error = element.querySelector('.panel-error');
  error.hidden = !chat.error; error.textContent = chatError(chat.error || '');
  const notice = element.querySelector('.panel-notice');
  if(chat.residentTwin)renderTwinOrigin(notice,chat,openResidentChat);
  else {
    notice.hidden = !chat.threadRecovery&&!chat.migration;
    notice.querySelector('summary').textContent = chat.migration ? chatText('移行した会話 · 元の作業環境は引き継ぎません') : chatText('保存した履歴から会話を再開しています');
    notice.querySelector('p').textContent = chat.migration ? (chat.migration.method==='local'?chatText('Codexから移行した会話です。送信すると元の履歴を複製して続けます。'):chatText('ファイルから移行した会話です。最初の送信で過去の本文を新しい会話に渡します。添付の実体・ツール結果は引き継ぎません。'))+chatText(' 作業場所はこのアプリ専用のフォルダです。元のプロジェクトは開きません。') : chat.threadRecovery ? chatText('履歴を引き継いだ新しい接続で続けています。元の会話は保持しています。') : '';
  }
  const mode=replyMode(chat),localMode = !demo && mode === 'local';
  element.querySelector('.panel-model').textContent = (isApiMode(mode)?apiModel(mode):localMode ? chat.localModel : chat.model) || chatText('モデル未選択');
  const list = element.querySelector('.messages');
  // A focusable region lets keyboard and assistive-technology users reach the
  // scrollable history. Imported transcripts must not become live announcements.
  list.tabIndex = 0;
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', chatText('{title}の会話履歴', {title:chat.title}));
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  const current = streamingMessage(chat), ids = new Set();
  const residentView = activeEncounter?.conversationId === chat.id;
  let visibleCount = 0;
  for (const [index, message] of chat.messages.entries()) {
    const body = demo && message.demoMessage ? chatText(message.demoMessage) : residentView ? mapTranscriptText(message.text) : message.text;
    // Only omit records whose entire body was internal context. Keep blank
    // streaming placeholders and messages with attachments or equipped skills.
    if (residentView && !body && message.text?.trim() && !message.attachments?.length && !message.skills?.length) continue;
    const id = message.id || `${chat.id}:${index}:${message.role}`;
    ids.add(id);
    let node = panel.messages.get(id);
    if (!node) {
      node = document.createElement('div');
      node.className = 'msg ' + (message.role === 'user' ? 'user' : 'assistant') + ' message-enter';
      node.dataset.message = id;
      node.innerHTML = '<div class="msg-label"><span></span><b></b></div><div class="message-attachments"></div><div class="msg-text"></div><span class="streaming-caret" aria-hidden="true" hidden></span>';
      panel.messages.set(id, node);
      list.append(node);
      node.addEventListener('animationend', () => node.classList.remove('message-enter'), {once:true});
    }
    node.querySelector('.msg-label b').textContent = messageAuthorLabel(message, residentView ? activeEncounter.name : null, demo);
    const text = node.querySelector('.msg-text');
    renderMessageMarkdown(text, body, {onConversationLink:url=>history.openReference(url),openLink:desktop ? url=>desktop.openExternal(url) : undefined,onLinkError:error=>toast(error.message)});
    attachments.renderMessage(node.querySelector('.message-attachments'),message.attachments || []);
    equipment.renderMessage(node,message.skills||[]);
    let partyLabel=node.querySelector('.party-message-label');
    if(message.partyRole&&!partyLabel){partyLabel=document.createElement('div');partyLabel.className='party-message-label';node.querySelector('.msg-label').after(partyLabel);}
    if(partyLabel)partyLabel.textContent=message.partyRole?'PARTY · '+message.partyRole:'';
    let visitLabel=node.querySelector('.resident-message-context');
    if(message.residentContext&&!visitLabel){visitLabel=document.createElement('div');visitLabel.className='resident-message-context';node.querySelector('.msg-label').after(visitLabel);}
    if(visitLabel)visitLabel.textContent=message.residentContext?.companions?.length?chatText('同行：{party}',{party:message.residentContext.companions.map(member=>getLocale()==='en'?member.name+' ('+member.role+')':member.name+'（'+member.role+'）').join(getLocale()==='en'?', ':'・')}):chatText('ひとりで相談');
    node.querySelector('.streaming-caret').hidden = message !== current || Boolean(demo && chat.project);
    if(list.children[visibleCount]!==node)list.insertBefore(node,list.children[visibleCount]||null);
    visibleCount++;
  }
  for (const [id, node] of panel.messages) if (!ids.has(id)) { node.remove(); panel.messages.delete(id); }
  panel.visibleMessageCount = visibleCount;
  element.querySelector('.panel-count').textContent = (demo ? 'DEMO' : isApiMode(mode)?apiLabel(mode):localMode ? chatText('端末内AI') : 'CODEX PLAN') + ' · ' + messageCount(visibleCount);
  if (visibleCount) list.querySelector('.empty')?.remove();
  else if (!list.querySelector('.empty')) {
    const empty = document.createElement('div'); empty.className = 'empty';
    empty.innerHTML = '<div class="empty-icon" aria-hidden="true">＋</div><p></p><small></small>';
    list.prepend(empty);
  }
  const empty=list.querySelector('.empty');
  if(empty)renderWelcome(empty,chat,residentView);
  let progress = list.querySelector('.run-progress');
  if (active(chat)) {
    if (!progress) {
      progress = document.createElement('div'); progress.className = 'run-progress';
      progress.innerHTML = '<div class="typing-indicator" aria-hidden="true"><span class="typing-orbit"></span><span class="typing-dots"><i></i><i></i><i></i></span></div><span class="progress-label" role="status"></span>';
      list.append(progress);
    }
    const label = progress.querySelector('.progress-label');
    const progressText = chat.status === 'starting' ? chatText('実行を準備しています') : chat.status === 'stopping' ? chatText('停止を待っています') : chat.project ? chatText('作業を進めています') : chatText('応答を作成しています');
    if (label.textContent !== progressText) label.textContent = progressText;
    list.append(progress);
  } else progress?.remove();
  if (nearBottom) list.scrollTop = list.scrollHeight;
  equipment.renderPane(element,chat);
  party.renderPane(element,chat);
  renderAgentDelegation(element,chat,{sample:subagentSample});
  return element;
}
function queueConversationRender() {
  workViewer.refreshAccess();
  // Apply every incoming record immediately, but paint a burst of history
  // imports or streamed tokens together instead of rebuilding all screens.
  if (!conversationRenderTimer) conversationRenderTimer = setTimeout(() => {
    conversationRenderTimer = 0;
    residentTwin.render();
    renderChats();
  },16);
}
function renderChats() {
  clearTimeout(conversationRenderTimer); conversationRenderTimer = 0;
  if (!chats.some(chat => chat.id === selected)) selected = chats[0]?.id || null;
  if(activeEncounter&&activeEncounter.conversationId!==selected)endResidentConversation();
  equipment.render();
  setText('#count', chats.length === 1 ? chatText('1件の会話') : chatText('{count}件の会話', {count:chats.length}));
  const group=currentChatGroup(),groupChats=(group?.conversationIds||[]).map(id=>chats.find(chat=>chat.id===id)).filter(Boolean);
  const navigation = JSON.stringify([getLocale(),selected,group?.id,group?.conversationIds,chats.map(chat => [chat.id,chat.characterName,chat.title,active(chat)])]);
  if (navigation !== renderedNavigation) {
    const focusedChat = document.activeElement?.matches('.conversation-link,.chat-tab') ? {id:document.activeElement.dataset.select,tab:document.activeElement.matches('.chat-tab')} : null;
    const captions=chatCaptions();
    $('#mobile-chat').innerHTML = groupChats.map(chat => `<option value="${esc(chat.id)}">${esc(captions.get(chat.id))}</option>`).join('');
    $('#mobile-chat').value = selected;
    $('#conversation-list').innerHTML = chats.map((chat,index) => `<button class="conversation-link ${chat.id === selected ? 'selected' : ''}" data-select="${esc(chat.id)}"><small>${String(index + 1).padStart(2,'0')}</small>${esc(captions.get(chat.id))}${active(chat) ? `<span class="conversation-running" aria-label="${chatText('実行中')}"></span>` : ''}</button>`).join('');
    $('#chat-tabs').innerHTML = groupChats.map(chat => {
      const running = active(chat) ? `<small class="chat-run-label">${chatText('実行中')}</small>` : '';
      return `<button type="button" class="chat-tab" data-select="${esc(chat.id)}" aria-pressed="${chat.id === selected}"><span class="tab-name">${esc(captions.get(chat.id) || chat.title)}</span>${running}</button>`;
    }).join('');
    renderedNavigation = navigation;
    if (focusedChat) $((focusedChat.tab ? '.chat-tab' : '.conversation-link') + '[data-select="' + CSS.escape(focusedChat.id) + '"]')?.focus({preventScroll:true});
  }
  // Show only the person being addressed beside the map. Expanding the
  // conversation restores the workspace layout without changing its setting.
  const paneLayout=activeEncounter&&view==='town'?1:layout;
  const selectedIndex = Math.max(0,groupChats.findIndex(chat => chat.id === selected)), count = paneLayout === 1 ? 1 : paneLayout === 2 ? 2 : 4;
  const start = Math.floor(selectedIndex / count) * count, shown = groupChats.slice(start,start + count), grid = $('#grid');
  for (const value of [1,2,4]) grid.classList.toggle('layout-' + value, paneLayout === value);
  $('#chat-view').classList.toggle('multi-chat',paneLayout>1);
  $('#chat-view').classList.toggle('has-other-chats',groupChats.length>count);
  for (const child of [...grid.children]) if (!shown.some(chat => chat.id === child.dataset.select)) child.remove();
  shown.forEach((chat,index) => {
    const panel=updatePanel(chat,chats.indexOf(chat));
    if(grid.children[index]!==panel)grid.insertBefore(panel,grid.children[index]||null);
  });
  for (const id of panels.keys()) if (!chats.some(chat => chat.id === id)) panels.delete(id);
  $$('[data-layout]').forEach(button => { const on = +button.dataset.layout === layout; button.classList.toggle('selected',on); button.setAttribute('aria-pressed',on); });
  results?.render();
  updateComposer(); persist(); contextSharing.render();workspaceTabs.render();town.render();history.render();village.render();
}
function updateHud() {
  setText('#town-connection-status',demo?chatText('デモ'):serverUnavailable?chatText('再接続が必要です'):apiMode()?apiCost():state.executionMode==='local'?chatText('ローカルモード · AI利用料なし'):state.connected&&state.account?.type==='chatgpt'?chatText('Codex 接続済み'):chatText('Codex 未接続'));
  updateAccountActions();
  const chatLogin = $('#chat-chatgpt-login'), townLogin = $('#town-chatgpt-login');
  chatLogin.disabled = townLogin.disabled = booting || connectionBusy || serverUnavailable || Boolean(connectionReadiness?.busy) || chats.some(active);
  const activeChats = chats.filter(active), chat = chats.find(chat => chat.id === selected);
  const running = active(chat) ? chat : activeChats[0];
  setText('#hud-active', String(activeChats.length));
  setText('#hud-model', apiMode()?apiModel(replyMode()):state.executionMode==='local' ? localChat.model||'LOCAL' : $('#model').selectedOptions[0]?.textContent||'MODEL PENDING');
  setText('#hud-effort', apiMode()?'API':state.executionMode==='local'?'LOCAL':$('#effort').value.toUpperCase());
  setText('#mission-title', running?.title || chat?.title || chatText('会話未選択'));
  setText('#mission-state', running ? (chatText(statusLabels[running.status] || running.status)).toUpperCase() : chatText('READY · 入力待ち'));
  activityView.render();
  birthNotice.render();
  setText('#service-codex', demo ? 'CODEX DEMO' : state.connected ? 'CODEX ONLINE' : 'CODEX OFFLINE');
  setText('#service-runtime', desktop ? desktopName.toUpperCase() + ' · LOCAL' : 'BROWSER · LOCAL');
  document.body.classList.toggle('has-running-task', Boolean(running));
}
function normalSendUnavailable(chat,steering){
  return $('#workspace').hidden || (!demo&&(!state.connected||state.account?.type!=='chatgpt'||state.login||serverUnavailable)) || Boolean(state.sharedExecutionBusy) || Boolean(state.workQuestPlanning) || boardActive() || partyActive() || !chat || pendingSends.has(chat.id) || conversationModeRequests.has(chat.id) || !state.policy?.ok || (active(chat) && !steering) || !$('#model').value;
}
function teamSendStatus(id){
  const chat=chats.find(item=>item.id===id);
  if(!chat)return {reason:chatText('会話を開けません。')};
  if(chat.project)return {reason:chatText('この会話は作業の記録です。')};
  if(apiMode(chat)){
    const provider=apiLabel(replyMode(chat));
    return {reason:apiCopy('会話を開くと '+provider+' で返信できます。','Open the chat to send via '+provider+'.')};
  }
  if(chat.workMode==='work')return {reason:chatText('作業モードの会話です。送信は会話画面で確認してください。')};
  if(!demo&&(!state.connected||state.account?.type!=='chatgpt'||state.login||serverUnavailable))return {reason:chatText('送信するにはCodexに接続してください。')};
  if(attachments.get(id).length||attachments.busy(id))return {reason:chatText('準備中の添付を会話画面で確認してください。')};
  if(!state.policy?.ok){
    const quota=state.policy?.quota, reason=chatError(state.policy?.reason)||chatText('現在は送信できません。');
    if(!quota)return {reason};
    const bucket=buckets()[quota.bucketIndex], window=bucket?.[quota.slot];
    if(!window)return {reason,refreshQuota:true};
    const name=windowLabel(window,quota.slot==='secondary'?chatText('追加枠'):chatText('利用枠'));
    const remaining=new Intl.NumberFormat(getLocale(),{maximumFractionDigits:1}).format(100-window.usedPercent);
    const reset=new Date(window.resetsAt*1000);
    const next=Number.isFinite(window.resetsAt)&&reset.getTime()>Date.now()
      ? chatText('（{when} リセット予定）', {when:reset.toLocaleString(getLocale(),{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}):'';
    return {reason:reason+' '+(bucket.limitName||bucket.limitId||'Codex')+' · '+name+' '+chatText('残り{left}%', {left:remaining})+next,refreshQuota:true};
  }
  if(chats.some(active)||normalSendUnavailable(chat,false)||connectionReadiness?.busy||state.projects?.activeCount)return {reason:chatText('現在は送信できません。')};
  return {reason:''};
}
function sendTeamChatMessage(id,mapSquadId){
  if(typeof mapSquadId!=='string'||!mapSquadId)return;
  const chat=chats.find(item=>item.id===id),text=(drafts[id]||'').trim();
  if(!text||teamSendStatus(id).reason)return;
  return sendConversationTurn(chat,text,{mapSquadId,controller:chatController()});
}
function visibleDrafts(){
  if(!draftRole)return [];
  const ids=new Set(chats.map(chat=>chat.id));
  return draftShelf.entries(draftOwner()).filter(row=>ids.has(row.conversationId)&&row.text.trim());
}
function draftLabel(row){
  const recipient=village.getResidentIdentity(row.conversationId)?.name;
  const topic=chats.find(chat=>chat.id===row.conversationId)?.title;
  const actor=villageChatIdentity(chats.find(chat=>chat.id===row.actorId))?.name||(row.actorId?chatText('以前の担当者'):worldText('あなた'));
  if(row.actorId===row.conversationId)return [worldText('{name}の作業会話',{name:recipient||actor}),topic].filter(Boolean).join(' · ');
  return actor+' → '+[recipient,topic].filter(Boolean).join(' · ');
}
function resumeDraft(row){
  const current=visibleDrafts().find(item=>item.actorId===row.actorId&&item.conversationId===row.conversationId);
  if(!current)return;
  endResidentConversation();
  if((chatController()?.conversationId||'')!==row.actorId){
    if(currentTownSection!=='town')townSection('town');
    const previousSquad=village.getControlledSquadId();
    village.setControlledSquad(row.squadId);
    if((chatController()?.conversationId||'')!==row.actorId&&row.actorId)village.setControlledSquad('resident:'+row.actorId);
    if((chatController()?.conversationId||'')!==row.actorId){
      village.setControlledSquad(previousSquad);
      toast(getLocale()==='en'?'The author is unavailable. The draft is still saved.':'この役は現在操作できません。下書きは残っています。');return;
    }
  }
  syncDraftRole();
  select(row.conversationId,'chat',()=>$('#prompt').focus({preventScroll:true}));
}
let draftDialogOwner=null;
function openVillageDrafts(){
  const rows=visibleDrafts(),dialog=$('#village-drafts-dialog');
  if(!rows.length){switchView('chat');return;}
  if(rows.length===1){resumeDraft(rows[0]);return;}
  setText('#village-drafts-heading',getLocale()==='en'?'Drafts':'下書き');
  setText('#village-drafts-close',chatText('閉じる'));
  $('#village-drafts-list').replaceChildren(...rows.map(row=>{
    const button=document.createElement('button');button.type='button';button.className='outline';
    const label=document.createElement('span'),preview=document.createElement('small');
    label.textContent=draftLabel(row);preview.textContent=draftPreview(row.text);
    button.append(label,preview);
    button.onclick=()=>{dialog.close();resumeDraft(row);};return button;
  }));
  draftDialogOwner=draftOwner();
  dialog.showModal();
}
function updateTownDraftLink(){
  const dialog=$('#village-drafts-dialog');
  if(dialog.open&&draftDialogOwner!==draftOwner())dialog.close();
  const rows=view==='town'?visibleDrafts():[],cue=$('#town-chat-draft'),button=$('#town-nav-chat'),bar=$('#village-resume-drafts');
  const hasDraft=rows.length>0,one=rows.length===1;
  $('#town-nav-chat-label').hidden=hasDraft;cue.hidden=!hasDraft;
  bar.hidden=!hasDraft||Boolean(activeEncounter)||currentTownSection!=='town';
  if(!hasDraft){button.removeAttribute('aria-label');button.removeAttribute('title');return;}
  const count=getLocale()==='en'?'Drafts ('+rows.length+')':'下書き '+rows.length+'件';
  const label=one?(getLocale()==='en'?'Resume draft · ':'下書きを再開 · ')+draftLabel(rows[0]):count;
  setText('#town-draft-name',one?village.getResidentIdentity(rows[0].conversationId)?.name||chats.find(chat=>chat.id===rows[0].conversationId)?.title:count);
  button.setAttribute('aria-label',label);button.title=label;bar.textContent=label;
}
$('#village-resume-drafts').onclick=openVillageDrafts;
$('#village-drafts-close').onclick=()=>$('#village-drafts-dialog').close();
$('#village-drafts-dialog').onclose=()=>{
  if(!$('#village-drafts-dialog').open){
    draftDialogOwner=null;
    $('#village-drafts-list').replaceChildren();
  }
};
$('#discard-village-draft').onclick=()=>{
  if(!selected||!drafts[selected])return;
  drafts[selected]='';if(!pendingSends.has(selected))delete sendRequests[selected];
  $('#prompt').value='';persist();updateComposer();
  $('#discard-village-draft').closest('details').open=false;
  $('#prompt').focus({preventScroll:true});
};
function updateComposer() {
  syncDraftRole();
  const chat = chats.find(chat => chat.id === selected), steering = !chat?.project&&chat?.status === 'running';
  const mode=replyMode(chat),apiSelected=!demo&&isApiMode(mode);
  updateTownDraftLink();
  const discard=$('#discard-village-draft');discard.hidden=!drafts[selected];discard.textContent=getLocale()==='en'?'Discard this draft':'この下書きを破棄';
  updateConversationMode(chat);
  if(apiSelected){
    $('#conversation-mode').disabled=true;
    setText('#conversation-mode-note',apiCost());
  }
  const project=state.projects?.items.find(p=>p.id===chat?.project?.id),question=project?.events.find(e=>e.conversationId===chat?.id&&e.kind!=='progress'&&e.status==='open');
  // A project asks for input only when it actually has an open question.
  // Normal chat keeps its composer; autonomous work shows its record instead.
  $('#composer').hidden=Boolean(chat?.project&&!question);
  projects.chatContext(chat,option=>{$('#prompt').value=option;drafts[selected]=option;updateComposer();$('#prompt').focus();});
  // Questions are part of the transcript, so even a long set of choices cannot
  // take height away from the conversation and composer as separate panels.
  const transcript=panels.get(selected)?.element.querySelector('.messages'),questionCard=projectChatContext;
  // A provider switch updates the composer without a conversation event.
  const empty=transcript?.querySelector('.empty');
  if(empty && chat && (empty.dataset.mode!==mode || empty.dataset.work!==String(chat.workMode==='work')))
    renderWelcome(empty,chat,activeEncounter?.conversationId===chat.id);
  if(transcript&&questionCard&&questionCard!==transcript.lastElementChild){
    const atBottom=transcript.scrollHeight-transcript.scrollTop-transcript.clientHeight<60;
    transcript.append(questionCard);if(atBottom)transcript.scrollTop=transcript.scrollHeight;
  }
  if(activeEncounter?.conversationId===selected){
    try{residentConversation.updateCompanions(companionRoster(currentResidentParty(),chats,selected));}
    catch(error){residentConversation.updateCompanions([],error.message);}
  }
  updateChatIdentity(chat);
  setText('#chat-status',demo?chatText('デモ'):chat?(chatText(statusLabels[chat.status]||chat.status)):'');
  setText('#chat-information',chat?((apiSelected?apiModel(mode):mode==='local'?chat.localModel:chat.model)||chatText('モデル未選択'))+' · '+messageCount(panels.get(chat.id)?.visibleMessageCount??chat.messages.length)+' · '+chatText('会話ごとに下書きを保存'):chatText('履歴を選ぶか、新しい会話を作成してください。'));
  $('#chat-share').disabled=!chat;
  const responses=apiSelected,local=responses||(!demo&&mode==='local');
  const provider=$('#reply-provider');
  const canChooseProvider=!demo&&!state.practice&&Boolean(chat)&&!chat.project;
  const showLocalSettings=local&&!responses&&!chat?.project&&!$('#workspace').hidden&&view==='chat';
  const replySettings=$('#reply-settings');
  replySettings.hidden=!canChooseProvider&&!showLocalSettings;
  replySettings.dataset.provider=mode;
  $('#local-chat-status').hidden=!showLocalSettings;
  $('#reply-provider-row').hidden=!canChooseProvider;
  setText('#reply-device',responses?apiLabel(mode):local?apiCopy('端末内 AI','On-device AI'):'Codex');
  $('#reply-cost').hidden=!showLocalSettings;
  $('#local-chat-current').hidden=!showLocalSettings;
  provider.value=mode;
  provider.disabled=Boolean(booting||connectionBusy||connectionReadiness?.busy||serverUnavailable||pendingSends.size||state.sharedExecutionBusy||chats.some(active));
  $('#responses-cost').hidden=!responses;
  setText('#responses-cost',responses?apiCost():'');
  const files=attachments.get(selected),model=state.models.find(item=>item.model===(steering?chat?.model:$('#model').value));
  const unsupportedImage=files.some(file=>file.kind==='image')&&Array.isArray(model?.inputModalities)&&!model.inputModalities.includes('image');
  sendBlocked = normalSendUnavailable(chat,steering) || (!$('#prompt').value.trim() && !files.length) || attachments.busy(selected) || unsupportedImage;
  localChat.render({visible:showLocalSettings,chat,locked:pendingSends.has(selected)||active(chat)});
  if(local)sendBlocked=(!responses&&!localChat.model)||!chat||state.sharedExecutionBusy||!$('#prompt').value.trim()||files.length>0||attachments.busy(selected)||pendingSends.has(selected)||active(chat)||serverUnavailable;
  if(chat?.project)sendBlocked=local||demo||!question||serverUnavailable||$('#workspace').hidden||pendingSends.has(selected)||!$('#prompt').value.trim()||files.length>0;
  else if(state.projects?.activeCount)sendBlocked=true;
  if(connectionReadiness?.busy)sendBlocked=true;
  const command=projectChatCommand(chat);
  if(command)sendBlocked=serverUnavailable||$('#workspace').hidden||pendingSends.has(selected);
  attachments.render();
  $('#send-btn').setAttribute('aria-disabled', String(sendBlocked));
  $('#send-btn').innerHTML = steering ? chatText('追加') + ' <span>↗</span>' : chatText('送信') + ' <span>↑</span>';
  $('#send-btn').setAttribute('aria-label',steering?chatText('実行中の会話に指示を追加'):chatText('メッセージを送信'));
  setText('#send-hint', state.workQuestPlanning?chatText('お城でクエストを分解中です'):boardActive()?chatText('掲示板の仲間が集合・処理中です'):partyActive()?chatText('PARTY QUEST · 酒場でクエストを停止できます'):unsupportedImage?chatText('画像対応モデルを選択してください'):attachments.busy(selected)?chatText('添付の準備完了を待つか、エラーの添付を削除してください'):steering ? chatText('STEER · 実行中の会話へ指示を追加') : chatText('Enter 送信 · Shift+Enter 改行'));
  if(chat?.project){setText('#send-hint',demo?question?chatText('会話内の選択肢から回答を選んでください'):chatText('作業の記録'):question?chatText('回答を送信すると、条件を確認して自動で再開します'):chatText('作業の記録です。必要な判断があるときだけ確認します'));$('#send-btn').textContent=chatText('回答 ↑');$('#send-btn').setAttribute('aria-label',chatText('相談への回答を送信'));}
  $('#composer-options').hidden=local;
  if(local&&!chat?.project){
    const label=responses?apiCopy('APIで送信','Send via API'):chatText('この端末で送信');
    $('#send-btn').textContent=label;$('#send-btn').setAttribute('aria-label',label);
    setText('#send-hint',responses?(files.length?apiCopy('添付を外してください','Remove attachments'):apiCost()):files.length?chatText('ローカルの会話はテキスト専用です。添付を外して送信してください。'):chatText('返信は選んだモデルがこの端末で生成します。'));
  }
  $('#prompt').placeholder = !local&&steering ? chatText('追加の指示…') : chatText('メッセージを入力…');
  $('#prompt').readOnly = Boolean(chat?.project && (demo || !question));
  if ($('#prompt').readOnly) $('#prompt').placeholder = demo ? question?chatText('回答を選ぶ'):chatText('作業の記録') : chatText('相談が届くと回答できます');
  if(command){
    const hint=command.target?`${command.target.repository} #${command.target.number} · ${command.target.headSha.slice(0,8)} → ${command.target.base}`:command.instruction.action==='status'?command.project.name:
      getLocale()==='en'?'Include the PR number or open its record in the village.':'PR番号を入力するか、村で対象のPRを開いてください。';
    const localRepair=command.target&&command.instruction.action==='repair'&&command.project.executionEnvironment==='cloud';
    setText('#send-hint',localRepair ? [getLocale()==='en'?'CI repair on this device':'この端末でCI修正',hint].join(' · ') : hint);$('#send-btn').textContent=chatText('送信');$('#send-btn').setAttribute('aria-label',chatText('メッセージを送信'));
  }
  $('#prompt').title=$('#send-hint').textContent;
  $('#stop-btn').hidden = !active(chat);
  $('#stop-btn').disabled = chat?.status !== 'running' && !(local && chat?.status === 'starting');
  setText('#stop-btn', chat?.status === 'stopping' ? chatText('停止待ち') : chatText('停止'));
  $('#stop-btn').setAttribute('aria-label',chat?.status === 'stopping'?chatText('停止要求中'):chatText('この会話を停止'));
  $('#model').disabled = Boolean(state.workQuestPlanning)||boardActive()||partyActive()||active(chat); $('#effort').disabled = $('#model').disabled;
  $('#logout-btn').disabled = !state.account || connectionBusy || Boolean(connectionReadiness?.busy) || Boolean(state.workQuestPlanning)||boardActive()||partyActive()||chats.some(active);
  $('#login-btn').disabled = connectionBusy || Boolean(connectionReadiness?.busy) || Boolean(state.workQuestPlanning)||boardActive()||partyActive()||chats.some(active);
  connectionReadiness?.render();
  party.render();castle.render();for(const chat of chats){const panel=panels.get(chat.id);if(panel)party.renderPane(panel.element,chat);}
  todoView.render();
  adventure.render();discoveries.render();updateAdventureReturn();
  updateHud();
  renderChatReply({chat,demo,online:mode==='online',
    connected:state.connected&&state.account?.type==='chatgpt'&&!serverUnavailable,
    locked:$('#chat-chatgpt-login').disabled||Boolean(pendingSends.size)||state.sharedExecutionBusy,
    scopeLocked:$('#conversation-mode').disabled});
}
function select(id,nextView='chat',onSwitch,defaultLayout=layout) {
  if(activeEncounter&&activeEncounter.conversationId!==id)endResidentConversation();
  if (selected === id && view === nextView && !pendingView) {onSwitch?.();return;}
  if(view==='chat')rememberReading();
  if(selected)drafts[selected]=$('#prompt').value;
  syncDraftRole();
  const place=readingPlaces.get(id);
  selected=id; layout=[1,2,4].includes(place?.layout)?place.layout:defaultLayout;
  const group=currentChatGroup();if(group)groupSelections.set(group.id,id);
  $('#prompt').value=drafts[id]||'';
  switchView(nextView,()=>{
    requestAnimationFrame(()=>{
      if(selected===id)restoreReadingPosition(panels.get(id)?.element.querySelector('.messages'),place?.position);
    });
    onSwitch?.();
  });
  renderChats();
}
async function addChat() {
  if (demo) { const [chat]=nameDemoChats([{id:crypto.randomUUID(),title:`Prompt ${chats.length + 1}`,status:'idle',messages:[]}]); chats.push(chat); select(chat.id); return; }
  try { const chat = await api('conversations',{locale:getLocale()}); if (!chats.some(item => item.id === chat.id)) chats.push(chat); select(chat.id); } catch (error) { toast(error.message); }
}
async function confirmCloudAction(title, detail, action, source = null) {
  const dialog=$('#cloud-choice');
  if(dialog.open || finishInlineConsent)return false;
  if (source) return confirmInlineCloudAction(source, title, detail, action);
  const returnFocus = document.activeElement;
  $('#cloud-choice-title').textContent=chatText(title);
  $('#cloud-choice-help').textContent=detail;
  $('#cloud-choice-accept').textContent=chatText(action);
  dialog.returnValue='';
  const result=new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='accept'),{once:true}));
  dialog.showModal();
  $('#cloud-choice-cancel').focus();
  const accepted = await result;
  returnFocus?.focus({preventScroll:true});
  return accepted;
}

function confirmInlineCloudAction(source, title, detail, action) {
  const row = source.closest('.workspace-toolbar, .setting-buttons, #town-navigation');
  if (!row || source.disabled || source.closest('[hidden], [inert]')) return false;
  const panel = $('#inline-cloud-choice');
  const cancel = $('#inline-cloud-choice-cancel'), accept = $('#inline-cloud-choice-accept');
  $('#inline-cloud-choice-title').textContent = chatText(title);
  $('#inline-cloud-choice-help').textContent = detail;
  accept.textContent = chatText(action);
  row.after(panel);
  panel.hidden = false;
  source.setAttribute('aria-expanded', 'true');
  return new Promise(resolve => {
    function finish(accepted, restoreFocus = true) {
      if (finishInlineConsent !== finish) return;
      finishInlineConsent = null;
      cancel.onclick = accept.onclick = panel.onkeydown = null;
      panel.hidden = true;
      source.removeAttribute('aria-expanded');
      if (restoreFocus) {
        source.focus({preventScroll:true});
        if (!accepted) source.scrollIntoView({block:'nearest', inline:'nearest'});
      }
      resolve(accepted && !source.disabled && !source.closest('[hidden], [inert]'));
    }
    finishInlineConsent = finish;
    cancel.onclick = () => finish(false);
    accept.onclick = () => finish(true);
    panel.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    };
    cancel.focus();
  });
}

async function connect(login = false, source = null, chatId = null) {
  if (demo) return toast(chatText('デモ表示です。実接続モードでログインできます。'));
  if (booting || connectionBusy || connectionReadiness?.busy) return;
  pendingLocalStart = null;
  const allowCloud=state.executionMode!=='online';
  if(allowCloud&&!await confirmCloudAction('Codex を有効にしますか？',
    chatText('このアプリの会話を Codex に切り替えます。送信や作業には ChatGPT の利用枠を使い、有効な予約や自動作業も再開できます。下書きは送信されません。'),
    'Codex を有効にする', source))return;
  connectionReadiness?.reset();
  offlineBrowsing=false;
  connectionRequested = true; connectionBusy = true; connectionError = ''; updateState();
  try {
    // Re-read account state on every retry, including when the app-server is still alive.
    state = await api('connect',{allowCloud,...(chatId?{id:chatId}:{})}); serverUnavailable = false; subscribeEvents(); updateState();
    if (state.executionMode !== 'online') return;
    if(chatId){const chat=chats.find(item=>item.id===chatId);if(chat)chat.apiProvider=null;}
    // Returning to local mode can leave Codex's browser sign-in in progress.
    if (allowCloud && state.login) {
      if (desktop) void openDesktopLogin(loginUrl());
      return;
    }
    if (login || (!state.login && state.account?.type !== 'chatgpt')) {
      const beforeLogin = state;
      const pendingLogin = await api('login');
      // A completion notification can arrive before the HTTP response.
      if (state === beforeLogin || (!state.error && state.account?.type !== 'chatgpt' &&
          (!state.login || state.login.loginId === beforeLogin.login?.loginId))) state.login = pendingLogin;
      if (desktop && state.login?.loginId === pendingLogin.loginId) void openDesktopLogin(loginUrl());
    }
  } catch (error) { connectionError = error.displayReason || error.message; }
  finally { connectionBusy = false; updateState(); }
}
function applyMotion() {
  const reduced = motionPreference === 'reduced' || (motionPreference === 'system' && reducedMotion.matches);
  document.body.dataset.motion = reduced ? 'reduced' : 'full';
  window.dispatchEvent(new Event('chat-ui-motion'));
  if (reduced || reducedMotion.matches) finishViewTransition();
  if (reduced) document.getAnimations().filter(animation=>animation.effect?.target?.getRootNode()===document).forEach(animation => animation.cancel());
  contextSharing.render();
  const button = $('#motion-toggle');
  if (button) { button.setAttribute('aria-pressed', !reduced); button.title = reduced ? chatText('アニメーションを有効にする') : chatText('アニメーションを減らす'); button.querySelector('[data-motion-label]')?.replaceChildren(document.createTextNode(reduced ? 'MOTION OFF' : 'MOTION ON')); }
}
reducedMotion.addEventListener('change', applyMotion);
$('#motion-toggle')?.addEventListener('click', () => { motionPreference = document.body.dataset.motion === 'full' ? 'reduced' : 'full'; try { localStorage.setItem('chat-ui-motion',motionPreference); } catch {} applyMotion(); persist(); });
$('#sidebar-toggle')?.addEventListener('click', () => { const collapsed = document.body.classList.toggle('sidebar-collapsed'); $('#sidebar-toggle').setAttribute('aria-expanded', !collapsed); });
$$('[data-window-action]').forEach(button => { button.hidden = !desktop; button.onclick = () => { const actions = {minimize:'minimize',maximize:'toggleMaximize',close:'close'}; desktop?.[actions[button.dataset.windowAction]]?.(); }; });
async function updateDesktopSettings() {
  if (!desktop) return;
  const container = $('#desktop-settings'); if (container) container.hidden = false;
  setText('#desktop-version', desktopName + ' ' + desktop.version);
  setText('#desktop-runtime', desktopName.toUpperCase() + ' RUNTIME');
  const settings = await desktop.getSettings();
  setText('#codex-path', settings.codexPath || chatText('アプリに同梱したCodex'));
  setText('#work-directory', settings.workDirectory || chatText('アプリ専用の作業フォルダ'));
  if($('#work-directory-input'))$('#work-directory-input').value=settings.workDirectory||'';
  setText('#desktop-settings-status',settings.restartRequired?chatText('保存しました。アプリを終了して開き直すと反映されます。'):'');
}
$('#select-codex-path')?.addEventListener('click', async () => { try { await desktop.selectCodexPath(); await updateDesktopSettings(); } catch (error) { toast(error.message); } });
$('#reset-codex-path')?.addEventListener('click', async () => { try { await desktop.resetCodexPath(); await updateDesktopSettings(); } catch (error) { toast(error.message); } });
$('#select-work-directory')?.addEventListener('click', async () => { try { await desktop.selectWorkDirectory(); await updateDesktopSettings(); } catch (error) { setText('#desktop-settings-status',error.message); } });
$('#save-work-directory')?.addEventListener('click', async () => { try { await desktop.setWorkDirectory($('#work-directory-input').value.trim()); await updateDesktopSettings(); } catch (error) { setText('#desktop-settings-status',error.message); } });
function continueLogin(event) {
  const url = loginUrl();
  if (!url || serverUnavailable || connectionBusy || event.currentTarget.getAttribute('href') !== url) {
    event.preventDefault();
    return;
  }
  connectionRequested = true;
  if (desktop) {
    event.preventDefault();
    void openDesktopLogin(url);
  } else {
    loginHandoff.openAttempted = true;
    updateConnectionScreen();
  }
}
for (const link of [$('#login-link'),$('#connect-login-link')]) link.addEventListener('click', continueLogin);
$('#connect-safari-login').onclick = () => openDesktopLogin(loginUrl(), true);
$('#connect-copy-login').onclick = copyLoginLink;
$('#connect-restart-login').onclick = () => connect(true);
if (desktop) {
  document.body.classList.add('desktop-app', ...(desktop.isTauri ? ['tauri-app','is-tauri'] : ['electron-app','is-electron']));
  document.body.dataset.platform = desktop.platform;
  desktop.onWindowState?.(windowState => { document.body.classList.toggle('window-maximized',windowState.maximized); for (const button of $$('[data-window-action="maximize"]')) { button.title = windowState.maximized ? chatText('元のサイズに戻す') : chatText('最大化'); button.setAttribute('aria-label',button.title); } });
  updateDesktopSettings().catch(error => toast(error.message));
}
function updateClock() { setText('#hud-clock', new Date().toLocaleTimeString('en-GB',{hour12:false})); }
updateClock(); setInterval(updateClock,1000); applyMotion();
const workspaceMenu = $('#workspace-menu');
function openWorkspaceMenu(opener) {
  if (workspaceMenuOpener === opener) {
    closeWorkspaceMenu();
    return;
  }
  if ($('#workspace').hidden) return;
  const toolbar = opener.closest('.workspace-toolbar, #town-navigation');
  if (!toolbar) return;
  closeWorkspaceMenu(false);
  toolbar.after(workspaceMenu);
  workspaceMenuOpener = opener;
  opener.setAttribute('aria-expanded', 'true');
  workspaceMenu.hidden = false;
  workspaceMenu.scrollTop = 0;
  $('#workspace-menu-settings').focus();
}

function closeWorkspaceMenu(restoreFocus = true) {
  if (!workspaceMenuOpener) return;
  const opener = workspaceMenuOpener;
  workspaceMenuOpener = null;
  opener.setAttribute('aria-expanded', 'false');
  workspaceMenu.hidden = true;
  if (restoreFocus && !$('#workspace').hidden) opener.focus();
}

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !workspaceMenuOpener) return;
  event.preventDefault();
  event.stopPropagation();
  closeWorkspaceMenu();
});
function dismissWorkspaceMenuOutside(target) {
  if (workspaceMenuOpener && !workspaceMenuOpener.contains(target) && !workspaceMenu.contains(target)) {
    closeWorkspaceMenu(false);
  }
}
document.addEventListener('pointerdown', event => dismissWorkspaceMenuOutside(event.target));
document.addEventListener('focusin', event => dismissWorkspaceMenuOutside(event.target));

$$('button[data-view]').forEach(button => button.onclick = () => {
  if(button.id==='town-nav-chat'&&view==='town'&&visibleDrafts().length){openVillageDrafts();return;}
  const destination = button.dataset.view;
  closeWorkspaceMenu(destination !== 'settings');
  if (destination === 'terminal' && !terminalAvailable) return;
  if (destination === 'terminal' && !terminalOpening && (!terminalSession || terminalSession.ended)) {
    audience.open({tool:'terminal'});
    return;
  }
  switchView(destination);
});
$('#settings-shortcut').onclick = () => switchView('settings');
$('#adventure-home').onclick=()=>switchView('town',()=>{townSection('adventure');adventure.focusCurrent();});
$('#adventure-town-nav').onclick=()=>switchView('town',()=>$('#adventure-town-access').click());
$('#adventure-town-access').addEventListener('click',()=>townSection('town'));
$('#town-facilities').addEventListener('toggle',()=>town.render());
$('#town-tools-toggle').onclick = event => openWorkspaceMenu(event.currentTarget);
$('#chat-navigation').onclick = event => openWorkspaceMenu(event.currentTarget);
$('#chat-connect').onclick=()=>switchView('settings');
$('#workspace-menu-close').onclick=()=>closeWorkspaceMenu();
$('#workspace-menu-language').onclick=async()=>{
  try {
    await setLocale(getLocale()==='ja'?'en':'ja');
    closeWorkspaceMenu();
  } catch {
    toast(t('shell.languageSaveFailed','言語の設定を保存できませんでした。もう一度選んでください。'));
  }
};
$('#workspace-menu-resident-twin').onclick=()=>{closeWorkspaceMenu();residentTwin.open();};
$('#workspace-menu-party-map').onclick=()=>{closeWorkspaceMenu();openPartyMap();};
$('#workspace-menu-village-preview').onclick=()=>{closeWorkspaceMenu(false);return openVillageSample(view==='chat'?'chat':'village');};
$('#workspace-menu-open-history').addEventListener('click',()=>closeWorkspaceMenu(),{capture:true});
$('#workbench-toggle').onclick=()=>{
  closeWorkspaceMenu();
  townToolsOpen=!townToolsOpen;
  document.body.dataset.townTools=townToolsOpen?'open':'closed';
  if(townToolsOpen){townSidebarWasCollapsed=document.body.classList.contains('sidebar-collapsed');document.body.classList.remove('sidebar-collapsed');}
  else if(townSidebarWasCollapsed)document.body.classList.add('sidebar-collapsed');
  $('#workbench-toggle').setAttribute('aria-pressed',String(townToolsOpen));
  $('#workbench-toggle').textContent=townToolsOpen?chatText('シンプルな画面に戻す'):chatText('詳細な作業デスクを表示');
  $('#sidebar-toggle').setAttribute('aria-expanded',String(!document.body.classList.contains('sidebar-collapsed')));
};
$('#party-world-return').onclick=()=>switchView('town',()=>{townSection('adventure');adventure.focusCurrent();});
async function openVillageSample(from) {
  if(!demo){
    if(from==='village')village.saveView?.();
    try { await Promise.all([desktopDrafts?.flush(),mapStorage.flush()]); }
    catch(error){toast(error.message);return;}
    finally { mapStorage.resume(); }
  }
  const destination='/?demo=1&village=sample&returnTo='+(from==='chat'?'chat':'village');
  if(desktop)location.replace(destination);
  else location.assign(destination);
}
function openOfflineWorkspace() {
  if (booting || connectionBusy) return;
  offlineBrowsing=true;updateState();
  const chat=chats.find(chat=>chat.id===selected)||chats[0];
  if(chat)select(chat.id,'chat',()=>$('#prompt').focus());
  else switchView('chat');
}
async function switchToLocal(chatId=null) {
  if(booting||connectionBusy)return false;
  pendingLocalStart = null;
  switchingToLocal=true;connectionBusy=true;updateState();
  try {
    const id=typeof chatId==='string'?chatId:null;
    state=id?await api('local-mode',{id}):await api('local-mode');
    if(id){const chat=chats.find(item=>item.id===id);if(chat)chat.apiProvider=null;}
    connectionError='';connectionRequested=false;offlineBrowsing=true;
    return true;
  } catch(error){toast(error.message);return false;}
  finally{switchingToLocal=false;connectionBusy=false;updateState();}
}
$('#settings-local-mode').onclick=switchToLocal;
$('#open-offline').onclick = async () => {
  if(!demo&&!await switchToLocal())return;
  openOfflineWorkspace();
};
$('#connect-settings').onclick = () => {
  offlineBrowsing=true;updateState();
  switchView('settings');
};
connectionReadiness=initConnectionReadiness({api,getState:()=>({...state,connected:state.executionMode==='online'&&state.connected&&!serverUnavailable}),demo,onConnect:()=>connect(false, $('#settings-connect-btn')),
  isBlocked:()=>booting||connectionBusy||(state.executionMode!=='local' && Boolean(state.login))||Boolean(state.workQuestPlanning)||boardActive()||partyActive()||Boolean(state.projects?.activeCount)||chats.some(active),
  onBusyChange:busy=>{for(const id of ['select-codex-path','reset-codex-path','select-work-directory','save-work-directory'])$('#'+id).disabled=busy;updateComposer();}});
$('#start-connect').onclick = () => connect(); $('#connect-btn').onclick = () => connect(); $('#login-btn').onclick = event => connect(true, event.currentTarget);
$('#town-chatgpt-login').onclick = () => connect();
$('#chat-chatgpt-login').onclick = event => connect(false, event.currentTarget);
$('#logout-btn').onclick = async () => { if (demo) return toast(chatText('デモアカウントです。')); try { await api('logout'); } catch (error) { toast(error.message); } };
async function refreshUsage() { if (demo) { state.updatedAt = Date.now(); updateState(); return toast(chatText('デモの残量表示を更新しました。')); } try { state = await api('refresh'); updateState(); } catch (error) { toast(error.message); } }
$('#refresh-btn').onclick = refreshUsage;
$('#mobile-chat').onchange = () => {select($('#mobile-chat').value);$('#chat-actions').open=false;$('#prompt').focus();};
$('#add-side').onclick = addChat; $('#add-chat').onclick = addChat;
$('#chat-share').onclick=()=>panels.get(selected)?.element.querySelector('.context-share')?.click();
const chatDisclosures=$$('.chat-disclosure');
for(const disclosure of chatDisclosures){
  disclosure.addEventListener('toggle',()=>{if(disclosure.open)for(const other of chatDisclosures)if(other!==disclosure)other.open=false;});
  disclosure.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&disclosure.open){event.preventDefault();event.stopPropagation();disclosure.open=false;disclosure.querySelector('summary').focus();}
  });
  disclosure.addEventListener('click',event=>{if(event.target.closest('button'))disclosure.open=false;});
}
document.addEventListener('pointerdown',event=>{for(const disclosure of chatDisclosures)if(disclosure.open&&!disclosure.contains(event.target))disclosure.open=false;});
document.addEventListener('click', event => {
  const target=event.target.closest('[data-select]');if(!target)return;
  const control=event.target.closest('a,button,input,textarea,select,summary,details,label,[role="button"],[contenteditable]:not([contenteditable="false"])');
  // A transcript control owns its action. Only the conversation selector itself
  // (including a tab's nested text) should also select a chat.
  if(control&&control!==target)return;
  if(view==='town'&&activeEncounter&&target.classList.contains('chat-panel'))return;
  const focusInput=target.matches('.chat-tab')?()=>$('#prompt').focus({preventScroll:true}):undefined;
  select(target.dataset.select,'chat',focusInput);
});
document.addEventListener('keydown', event => { if (event.target.matches('.chat-panel') && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); if(view!=='town'||!activeEncounter)select(event.target.dataset.select); } });
$$('[data-layout]').forEach(button => button.onclick = () => {
  if (layout === +button.dataset.layout) return;
  const before = new Map($$('.chat-panel').map(panel => [panel.dataset.select,panel.getBoundingClientRect()]));
  layout = +button.dataset.layout; $('#grid').classList.add('is-layout-changing'); renderChats();
  if (document.body.dataset.motion !== 'reduced') for (const panel of $$('.chat-panel')) {
    const old = before.get(panel.dataset.select), next = panel.getBoundingClientRect();
    if (old && next.width && next.height) panel.animate([
      {transformOrigin:'top left',transform:`translate(${old.x - next.x}px,${old.y - next.y}px) scale(${old.width / next.width},${old.height / next.height})`},
      {transformOrigin:'top left',transform:'none'}
    ],{duration:380,easing:'cubic-bezier(.2,.8,.2,1)'});
  }
  clearTimeout(renderChats.layoutTimer);
  renderChats.layoutTimer = setTimeout(() => $('#grid').classList.remove('is-layout-changing'),400);
});
let pointerFrame;
$('#grid').addEventListener('pointermove',event => {
  if (event.pointerType === 'touch' || document.body.dataset.motion === 'reduced') return;
  const panel = event.target.closest('.chat-panel'); if (!panel) return;
  cancelAnimationFrame(pointerFrame);
  pointerFrame = requestAnimationFrame(() => {
    const rectangle = panel.getBoundingClientRect();
    panel.style.setProperty('--pointer-x',((event.clientX - rectangle.x) / rectangle.width * 100).toFixed(1) + '%');
    panel.style.setProperty('--pointer-y',((event.clientY - rectangle.y) / rectangle.height * 100).toFixed(1) + '%');
  });
});
$$('[data-prompt]').forEach(button => button.onclick = () => { switchView('chat', () => $('#prompt').focus()); $('#prompt').value = button.dataset.prompt; if (selected) drafts[selected] = $('#prompt').value; persist(); updateComposer(); });
$('#prompt').oninput = () => { if (selected) drafts[selected] = $('#prompt').value; persist(); updateComposer(); };
$('#model').onchange = () => { updateEfforts(); updateComposer(); }; $('#effort').onchange = updateComposer;
function updateConversationMode(chat) {
  const request=conversationModeRequests.get(selected),control=$('#conversation-mode');
  control.value=request?.pending?request.mode:chat?.workMode==='work'?'work':'chat';
  control.disabled=demo||!chat||Boolean(chat.project)||active(chat)||pendingSends.has(selected)||Boolean(request?.pending)||serverUnavailable;
  setText('#conversation-mode-note',chat?.project?chatText('この作業の範囲は依頼時の設定に従います。'):control.value==='work'?chatText('この会話の専用フォルダにファイルを作成・編集します。'):chatText('相談ではファイルを変更しません。'));
  setText('#conversation-mode-error',request?.error||'');$('#conversation-mode-error').hidden=!request?.error;
  const retry=$('#conversation-mode-retry');retry.hidden=!request?.error;retry.disabled=control.disabled;
}
async function changeConversationMode(mode,id=selected,permit,readers=false) {
  const chat=chats.find(chat=>chat.id===id),previous=conversationModeRequests.get(id);
  if(mode==='work'&&!permit)return false;
  if(demo||!chat||chat.project||active(chat)||pendingSends.has(id)||previous?.pending||serverUnavailable||!['chat','work'].includes(mode))return updateComposer();
  if(!previous&&mode===(chat.workMode==='work'?'work':'chat'))return true;
  const request={mode,pending:true,error:''};conversationModeRequests.set(id,request);updateComposer();
  try {
    const saved=await api('conversation-mode',{id,mode,permit,...(readers?{readers:true}:{})});
    if(saved?.id!==id||(saved.workMode==='work'?'work':'chat')!==mode)throw Error(chatText('実行範囲の保存を確認できませんでした。'));
    const current=chats.find(chat=>chat.id===id);if(current){
      current.workMode=mode;
      if(mode==='work'&&saved.workPermitFor===id)current.workPermitFor=id;
      else delete current.workPermitFor;
      if(mode==='work' && saved.workReadersFor===id)current.workReadersFor=id;
      else delete current.workReadersFor;
      if(saved.workshop)current.workshop=saved.workshop;
      workViewer.refreshAccess();
      results?.render();
    }
    conversationModeRequests.delete(id);
    return true;
  } catch(error) {
    request.pending=false;request.error=chatText('実行範囲を保存できませんでした。送信前に再試行してください。 ')+error.message;
  } finally {updateComposer();}
}
$('#conversation-mode').onchange=()=>{
  const mode=$('#conversation-mode').value;
  updateComposer();
  if(mode==='work')audience.open({chatId:selected});
  else changeConversationMode('chat');
};
$('#conversation-mode-retry').onclick=()=>{
  const request=conversationModeRequests.get(selected);
  if(request?.mode==='work')audience.open({chatId:selected});
  else if(request)changeConversationMode('chat');
};
$('#prompt').onkeydown = event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Tab' && !event.shiftKey) { event.preventDefault(); $('#send-btn').focus(); }
  else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); if (!sendBlocked) $('#composer').requestSubmit(); }
};
function cancelDemoResponse(id) {
  const response = demoResponses.get(id);
  if (!response) return;
  clearTimeout(response.delay);
  clearInterval(response.stream);
  demoResponses.delete(id);
}
function startDemoResponse(chat) {
  const timers = {};
  demoResponses.set(chat.id,timers);
  timers.delay = setTimeout(() => {
    const response = {id:crypto.randomUUID(),role:'assistant',text:''}; chat.messages.push(response);
    const output = chatText('これは画面確認用の応答です。\n実接続ではChatGPT認証済みのCodex App Serverが応答します。\n\n会話・下書きは各ペインで独立しています。実行中はSteerで補足を追加し、停止ボタンで処理を中断できます。');
    let cursor = 0;
    timers.stream = setInterval(() => {
      cursor += 7;
      response.text = output.slice(0,cursor);
      if (cursor >= output.length) {
        cancelDemoResponse(chat.id);
        chat.status = 'completed';
      }
      renderChats();
    },70);
  },900);
}
function savedProjectInstruction(key){
  if(pendingProjectInstructions.has(key))return pendingProjectInstructions.get(key);
  try{return JSON.parse(localStorage.getItem(key));}catch{return null;}
}
function projectChatCommand(chat){
  const projectId=commandProjectId(chat,state.world?.links);
  if(demo||!projectId||attachments.busy(chat.id)||attachments.get(chat.id).length)return null;
  const text=$('#prompt').value,instruction=projectChatInstruction(text),project=state.projects?.items.find(p=>p.id===projectId);
  if(!instruction||!project)return null;
  const key=storeKey+'-work-instruction-'+chat.id,saved=savedProjectInstruction(key);
  // A lost HTTP response can leave a completed PR and a different open one.
  // Keep showing the original target until this particular request is settled.
  const retry=saved?.text===text?saved:null;
  const moved=Boolean(retry&&retry.projectId!==projectId);
  const target=moved?null:retry?retry.target:projectChatTarget(project,instruction);
  return {instruction,project,target,retry,key,moved};
}
async function submitProjectChatCommand(chat,command){
  const id=chat.id,submittedDrafts=drafts,text=$('#prompt').value,{key}=command;
  if(command.moved){
    toast(getLocale()==='en'?'This conversation changed projects. Open the original PR in the village to check the earlier request.':'この会話の所属が変わりました。村で元のPRを開き、先ほどの指示の結果を確認してください。');return;
  }
  if(!command.target&&command.instruction.action!=='status'){
    toast(getLocale()==='en'?'Include the PR number and check its current revision in the village.':'PR番号を入力し、村の作業記録で現在のコミットを確認してください。');return;
  }
  const delivery=command.retry||{text,projectId:command.project.id,target:command.target,requestId:crypto.randomUUID()};
  pendingProjectInstructions.set(key,delivery);
  try{localStorage.setItem(key,JSON.stringify(delivery));}catch{}
  pendingSends.add(id);updateComposer();
  try{
    await api('projects/chat-command',{conversationId:id,text,requestId:delivery.requestId,target:delivery.target,locale:getLocale()});
    if(submittedDrafts[id]===text)submittedDrafts[id]='';
    if(selected===id&&drafts===submittedDrafts&&$('#prompt').value===text)$('#prompt').value='';
    pendingProjectInstructions.delete(key);
    try{localStorage.removeItem(key);}catch{}persist();
  }catch(error){toast(error.message);}finally{pendingSends.delete(id);updateComposer();}
}
$('#composer').onsubmit = async event => {
  event.preventDefault(); if (sendBlocked||pendingSends.has(selected)) return;
  const projectChat=chats.find(chat=>chat.id===selected);
  const command=projectChatCommand(projectChat);if(command)return submitProjectChatCommand(projectChat,command);
  if(projectChat?.project){
    const project=state.projects.items.find(p=>p.id===projectChat.project.id),question=project.events.find(e=>e.conversationId===selected&&e.kind!=='progress'&&e.status==='open');if(!question)return;
    const submittedDrafts=drafts,submittedDraft=$('#prompt').value,text=submittedDraft.trim(),id=selected,deliveryKey=storeKey+'-project-answer-'+question.id;let delivery;
    try{delivery=JSON.parse(localStorage.getItem(deliveryKey));}catch{}if(delivery?.text!==text)delivery={text,requestId:crypto.randomUUID()};try{localStorage.setItem(deliveryKey,JSON.stringify(delivery));}catch{}
    pendingSends.add(id);updateComposer();
    try{
      state.projects=await api('projects/answer',{id:project.id,eventId:question.id,...delivery});
      // A reply may finish after the user has begun another draft or selected
      // another conversation. Only consume the text this request submitted.
      if(submittedDrafts[id]===submittedDraft)submittedDrafts[id]='';
      if(selected===id&&drafts===submittedDrafts&&$('#prompt').value===submittedDraft)$('#prompt').value='';
      try{localStorage.removeItem(deliveryKey);}catch{}
      persist();projects.render();
    }
    catch(error){toast(error.message);}finally{pendingSends.delete(id);updateComposer();}return;
  }
  const mode=replyMode(projectChat),provider=apiMode(projectChat)?mode:null;
  return sendConversationTurn(projectChat,$('#prompt').value.trim(),{controller:chatController(),apiProvider:provider,localModel:provider?apiModel(provider):!demo&&mode==='local'?localChat.model:null});
};
async function sendConversationTurn(chat,text,{mapSquadId,localModel,controller,apiProvider=null}={}) {
  const fromMap=mapSquadId!==undefined;
  const submittedDrafts=drafts,submittedRequests=sendRequests,submittedRole=draftRole;
  const id=chat.id,isSteer=!fromMap&&chat.status==='running',expectedTurnId=chat.turnId;
  const originalText=submittedDrafts[id]??text;
  const whitespace=originalText!==text&&originalText.trim()===text?{draftWhitespace:[originalText.match(/^\s*/u)[0],originalText.match(/\s*$/u)[0]]}:{};
  const local=Boolean(localModel||apiProvider);
  const senderContext=controller?.conversationId?{senderId:controller.conversationId}:{};
  const shareImported=!apiProvider&&!demo&&!isSteer&&chat.migration&&(local ? !chat.residentTwin : chat.migration.shareApproved!==true);
  const importedContextVersion=shareImported?(chat.migration.sourceDigest||String(chat.migration.importedAt??'')):null;
  if(shareImported){
    const confirmed=local?await confirmCloudAction('この会話を端末のモデルで続けますか？',
      chatText('「{title}」の履歴をこの端末の {model} が参照して返信します。',{title:chat.title,model:localChat.labelFor(localModel)}),
      '端末のモデルで送信'):await confirmCloudAction('この会話の履歴を Codex に共有しますか？',
      chatText('「{title}」に表示された履歴を Codex に共有します。Codex はこの会話の作業フォルダで履歴の全文を参照できます。送信には利用枠を使います。',{title:chat.title}),
      '履歴を共有して送信');
    if(!confirmed||state.executionMode!==(local?'local':'online')||pendingSends.has(id)||active(chat))return;
  }
  let residentVisit;
  try{if(!fromMap&&!local)residentVisit=residentVisitForChat(id);}catch(error){toast(error.message);return;}
  const demoVisit=demo&&(fromMap||residentVisit||controller?.conversationId===id||isVillageExample(id));
  const model=localModel||$('#model').value,effort=local?null:$('#effort').value,previousStatus=chat.status,files=fromMap||local?[]:attachments.take(id);
  const mapContext=fromMap?{mapSquadId}:residentVisit?{residentVisit}:{};
  const requestId=demo&&!files.length?null:requestForSend(submittedRequests,id,{...mapContext,...senderContext,...whitespace,...(submittedRole?{draftRole:submittedRole}:{}),text,model,effort,attachmentIds:files.map(file=>file.id),kind:apiProvider|| (local?'local':isSteer?'steer':'send'),expectedTurnId:isSteer?expectedTurnId:null});
  let dispatched=false;pendingSends.add(id);
  submittedDrafts[id] = ''; if(selected===id&&drafts===submittedDrafts)$('#prompt').value=''; persist(); chat.error = null;
  if(!isSteer&&!demoVisit)chat.status='starting';
  renderChats();scrollChatLatest(id);
  try {
    if (demo) {
      if(files.length)await api('attachments/demo-send',{conversationId:id,attachmentIds:files.map(file=>file.id)});
      const pending = contextBoard.filter(entry => entry.targetId === id && entry.status === 'pending');
      const residentContext=buildResidentContext({visit:residentVisit,conversation:chat,conversations:chats,party:currentResidentParty(),getVillageState:villageState});
      const user={id:crypto.randomUUID(),role:'user',text,createdAt:Date.now(),...(requestId?{delivery:{requestId}}:{}),...(controller?.conversationId?{sentAs:{conversationId:controller.conversationId,name:controller.name}}:{}),...(residentContext.metadata?{residentContext:residentContext.metadata}:{}),skills:equipment.demoTurn(chat),attachments:files,steer:isSteer,contextIds:pending.map(entry => entry.id)};
      if (demoVisit) {
        const recipient=village.getResidentIdentity(id)?.name||chat.characterName||chat.title;
        const answer={id:crypto.randomUUID(),role:'assistant',...createResidentDemoAnswer(chat,text,residentContext.metadata,recipient)};
        if(villageSample)saveDemoVisit(localStorage,id,user,answer);
        chat.messages.push(user,answer);
        if(!isSteer)chat.status='completed';
      } else {
        chat.messages.push(user);
        if(!isSteer){chat.status='running';chat.turnId=crypto.randomUUID();startDemoResponse(chat);}
      }
      for (const entry of pending) entry.status = 'attached';
      delete submittedRequests[id];renderChats();return;
    }
    // Keep the retry identity durable before dispatching a desktop request.
    await desktopDrafts?.flush();
    dispatched=true;
    const permission=shareImported?{allowImportedContext:true,importedContextVersion}:{};
    if(apiProvider)await api(apiProvider+'/send',{id,text,model,requestId,confirmed:true,...senderContext});
    else if(local)await api('local/send',{id,text,model,requestId,...senderContext,...(shareImported?{allowImportedContext:true,importRevision:importedContextVersion}:{})});
    else await api(isSteer ? 'steer' : 'send',{id,text,...permission,...mapContext,...senderContext,attachmentIds:files.map(file=>file.id),expectedTurnId:isSteer?expectedTurnId:null,model,effort,requestId});
    delete submittedRequests[id];persist();
  } catch (error) {
    let accepted=false;
    if(demo||!dispatched)chat.status=previousStatus;
    else try {
      const response=await fetch('/api/state');
      if(!response.ok)throw Error(chatText('状態を取得できません。'));
      const result=await response.json();chats=result.conversations || [];state=result;
      // Both text-only and attached messages carry a durable retry identity.
      accepted=sendWasAccepted(chats,id,requestId,files);
    } catch { state.policy={ok:false,reason:chatText('サーバーへの接続を確認してください。')}; }
    if(accepted)delete submittedRequests[id];
    if(!accepted){
      attachments.restore(id,files);
      submittedDrafts[id]=restoreSendDraft(submittedRequests,id,originalText,submittedDrafts[id]);
      if(selected===id&&drafts===submittedDrafts)$('#prompt').value=submittedDrafts[id] || '';
    }
    persist();toast(accepted?chatText('送信は受け付けられています。応答を取得できなかったため、会話を更新しました。'):error.message);
    updateState();renderChats();
  } finally { pendingSends.delete(id);updateComposer(); }
}
$('#stop-btn').onclick = async () => { const chat = chats.find(chat => chat.id === selected); if (demo) { cancelDemoResponse(chat.id); chat.status = 'cancelled'; renderChats(); return; } try { await api('stop',{id:chat.id}); } catch (error) { toast(error.message); } };
async function boot() {
  if (desktop && !demo) {
    try{
      const saved = await initialUiState;
      if(saved?.loadError)throw Error(saved.loadError);
      if (saved && typeof saved === 'object') {
        drafts = saved.drafts || {}; hasDraftShelf=Array.isArray(saved.villageDrafts);draftShelf=createVillageDrafts(expandedDrafts(saved));
        hasScopedSends=Array.isArray(saved.villageSends);draftShelf.mergeRequests(expandedSends(saved));sendRequests = saved.sendRequests || {}; selected = saved.selected || null;
        if ([1,2,4].includes(saved.layout)) layout = saved.layout;
        if (['system','full','reduced'].includes(saved.motion)) motionPreference = saved.motion;
        applyMotion();
      }
    }catch(error){desktopDraftReadError=error;showDraftSaveError(error);}
  }
  if (demo) {
    setText('#mode-tag','DEMO');
    const now = Date.now();
    state = {connected:true,account:{type:'chatgpt',email:'demo@example.com',planType:'pro'},limits:{rateLimits:{limitId:'codex',primary:{usedPercent:24,windowDurationMins:300,resetsAt:Math.floor(now/1000)+7800},secondary:{usedPercent:42,windowDurationMins:10080,resetsAt:Math.floor(now/1000)+259200}}},models:[{model:'demo-model',displayName:'CODEX · DEMO MODEL',supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'medium'},{reasoningEffort:'high'}]}],policy:{ok:true,reason:''},updatedAt:now};
    state.todos=todoView.demoSnapshot();
    villageChatSeed=villageSample?villageDemoChats():[];
    chats = nameDemoChats([
      {id:'demo1',title:'Main',model:'CODEX · DEMO MODEL',status:'completed',messages:[{id:'demo-user',role:'user',text:'このUIをCodexの利用枠で使いたい。',demoMessage:'このUIをCodexの利用枠で使いたい。'},{id:'demo-assistant',role:'assistant',text:'ChatGPTアカウントを接続して、Codexの利用枠で会話を始められます。\n\n各ペインの会話は独立し、利用枠はアカウント全体で共有します。',demoMessage:'ChatGPTアカウントを接続して、Codexの利用枠で会話を始められます。\n\n各ペインの会話は独立し、利用枠はアカウント全体で共有します。'}]},
      {id:'demo2',title:'Prompt 17',status:'idle',messages:[]}, {id:'demo3',title:'Prompt 18',status:'idle',messages:[]}, {id:'demo4',title:'Prompt 19',status:'idle',messages:[]},
      ...structuredClone(villageChatSeed)
    ]);
    if(birthSample){
      const sample=restoreVillageBirthSample(chats,localStorage);
      birthChatSeed=sample.chat;
      chats.push(...nameDemoChats([structuredClone(birthChatSeed)]));
      state.inbox=sample.inbox;
    }
    if(villageSample){try{restoreDemoVisits(localStorage,chats);}catch(error){toast(error.message);}}
    state.adventure=adventure.demoSnapshot();
    recordSampleVillageResult(chats,state.adventure?.journal[0]);
    if(!villageSample){
      try { const response=await fetch('/api/state');if(response.ok){const saved=await response.json();state.media=saved.media;attachments.hydrate((saved.attachmentDrafts||[]).filter(item=>chats.some(chat=>chat.id===item.conversationId)));} } catch {}
    }
  } else {
    subscribeEvents();
    const response = await fetch('/api/state');
    if (!response.ok) throw Error(chatText('GUIサーバーの状態を取得できません ({status})。', {status:response.status}));
    state = await response.json(); chats = state.conversations || []; contextBoard = state.contextBoard || []; attachments.hydrate(state.attachmentDrafts || []);
    if (!chats.length) {
      const chat = await api('conversations',{initial:true,locale:getLocale()});
      if (!chats.some(item => item.id === chat.id)) chats.push(chat);
    }
  }
  historyLoaded=true;historyLoadError='';
  syncDraftRole();
  recoverScopedSends();persist();
  if(projectSample){projectSeed=projectDemo();const sample=structuredClone(projectSeed);state.projects=sample.projects;chats.push(...nameDemoChats(sample.chats));}
  if(subagentSample)chats=withAgentDelegationSample(chats,{enabled:true});
  if (!chats.some(chat => chat.id === selected)) selected = chats[0]?.id;
  $('#prompt').value = drafts[selected] || ''; updateState(); renderChats();
  if(demo&&new URLSearchParams(location.search).get('village')==='sample')switchView('town',()=>{townSection('town');village.focus();});
  if(birthSample && location.hash==='#resident-twin-example')openResidentChat(birthChatSeed.id);
  else if(projectSample&&state.projects?.items?.length){currentTownSection='projects';showProjectMap();}
}
function subscribeEvents() {
  if (eventStream && eventStream.readyState !== EventSource.CLOSED) return;
  eventStream = new EventSource('/events');
  eventStream.addEventListener('state',event => {
    state = JSON.parse(event.data); serverUnavailable = false;
    if (pendingLocalStart) {
      const destination = pendingLocalStart;
      pendingLocalStart = null;
      if (state.executionMode === 'local'||state.executionMode === 'responses') openInitialView(destination);
    }
    updateState();
  });
  eventStream.addEventListener('conversations',event => { chats = JSON.parse(event.data); queueConversationRender(); });
  eventStream.addEventListener('chat-groups',event=>{applyChatGroups(JSON.parse(event.data));queueConversationRender();});
  eventStream.addEventListener('context-board',event => { contextBoard = JSON.parse(event.data); contextSharing.render(); });
  eventStream.addEventListener('skills-changed',()=>equipment.invalidate());
  eventStream.addEventListener('party',event=>applyPartyState(JSON.parse(event.data)));
  eventStream.addEventListener('discoveries',event=>applyDiscoveryState(JSON.parse(event.data)));
  eventStream.addEventListener('adventure',event=>applyAdventureState(JSON.parse(event.data)));
  eventStream.addEventListener('village',event=>applyVillageState(JSON.parse(event.data)));
  eventStream.addEventListener('projects',event=>applyProjectState(JSON.parse(event.data)));
  eventStream.addEventListener('backlog',event=>pluginView.statusChanged(JSON.parse(event.data)));
  eventStream.addEventListener('teams',event=>{state.teams=JSON.parse(event.data);pluginView.teamsStatusChanged(state.teams);town.render();});
  eventStream.addEventListener('teams-drafts',event=>{state.teamsDrafts=JSON.parse(event.data);pluginView.teamsDraftsChanged(state.teamsDrafts);town.render();});
  eventStream.addEventListener('plugins',event=>{state.plugins=JSON.parse(event.data);pluginView.hydrate(state.plugins);town.render();});
  eventStream.addEventListener('board-dispatch',event=>{state.boardDispatch=JSON.parse(event.data);updateState();town.render();});
  eventStream.addEventListener('encounters',event=>receiveEncounters(JSON.parse(event.data)));
  eventStream.addEventListener('todos',event=>{state.todos=JSON.parse(event.data);results?.render();todoView.hydrate();castle.render();town.render();village.render();pluginView.render();updateChatIdentity();});
  eventStream.addEventListener('media',event=>{state.media=JSON.parse(event.data);mediaView.render();todoView.hydrate();});
  eventStream.addEventListener('inbox',event=>{receiveInbox(JSON.parse(event.data));activityView.render();birthNotice.render();});
  for(const kind of ['schedules','reports'])eventStream.addEventListener(kind,event=>{state[kind]=JSON.parse(event.data);activityView.render();});
  eventStream.addEventListener('activity-error',event=>toast(JSON.parse(event.data).error));
  eventStream.addEventListener('conversation',event => { const chat = JSON.parse(event.data), index = chats.findIndex(item => item.id === chat.id); if (index < 0) chats.push(chat); else chats[index] = chat; queueConversationRender(); });
  eventStream.onerror = () => {
    serverUnavailable = true;
    state.policy = {ok:false,reason:backendError()}; updateState();
  };
}
onLocaleChange(() => {
  updateAppNavigation();
  updateAdventureReturn();
  renderBirthCamera();
  updateState();
  renderChats();
});
let pendingLocalStart = null;
async function focusReturnedChat() {
  const prompt = $('#prompt'), chatId = selected;
  if (!prompt || !chatId || document.hidden || prompt.readOnly || prompt.disabled) return;
  try {
    if (!await desktop.focusReturnedChat()) return;
  } catch { return; }
  if (view !== 'chat' || selected !== chatId || document.hidden ||
      prompt.closest('[hidden], [inert]') || (document.activeElement !== prompt && document.activeElement !== document.body)) return;
  // WebKit may retain DOM focus after navigation while AppKit has a different
  // first responder. Re-establish the editor once that responder is our webview.
  const {selectionStart, selectionEnd, selectionDirection} = prompt;
  if (document.activeElement === prompt) prompt.blur();
  prompt.focus({preventScroll:true});
  prompt.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
}
function openInitialView(destination) {
  if (!destination || offlineBrowsing || connectionRequested || connectionBusy || connectionError || state.error || state.login) return;
  if (serverUnavailable) {
    // Only a successfully hydrated local workspace may resume when the event stream reconnects.
    if (state.executionMode === 'local') pendingLocalStart = destination;
    return;
  }
  if (destination === 'village') {
    offlineBrowsing = true; updateState();
    switchView('town',()=>{townSection('town');village.focus();});
  } else {
    openOfflineWorkspace();
    if (desktop?.focusReturnedChat && location.search === '?view=chat') void focusReturnedChat();
  }
}
async function startApp() {
  try {
    await boot();
    booting = false;
    if (!demo) {
      const destination=new URLSearchParams(location.search).get('view');
      if (destination === 'chat' || destination === 'village') openInitialView(destination);
      else if (nativeLocalStart && (state.executionMode === 'local'||state.executionMode === 'responses')) openInitialView('chat');
    }
  } catch (error) {
    connectionError = error.displayReason || error.message;
    historyLoadError = error.message;
    history.render();
  } finally {
    booting = false;
    $('#connect-screen').removeAttribute('data-booting');
    updateState();
    desktop?.startupReady?.();
  }
}
void startApp();
