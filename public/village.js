import {equipmentPresentation,equipmentSlots} from './equipment-catalog.js';
import {characterIcon,characterPortrait} from './character-appearance.js';
import {twinWorkStatus} from './resident-twin.js';
import {worldText, worldBinding, setWorldLabel, onLocaleChange} from './i18n-world.js';
import {mapBuildingBounds} from './world-map-models.js';
import {projectModel} from './world-model-descriptors.js';
import {mapStorage} from './map-storage.js';
import {mapWheelCamera,createMapInputFrame,mapFlightPose} from './map-camera-input.js';
import {buildConversationAffinity} from './conversation-affinity.js';
import {conversationTransit} from './conversation-transit.js';
import {buildVillageSemanticLayout} from './village-semantic-layout.js';
import {buildResidentPatrols,residentPatrolPosition} from './village-resident-motion.js';
import {createVillageRail,drawRailMarkers,railActivityLabel,railResidentPose} from './village-rail.js';
import {createVillageWorkBoard} from './village-work-board.js';
import {createVillageContext,conversationRoadSigns,drawConversationRoadSigns,villagePeopleAtPoint} from './village-context.js';
import {invitationsForVillage} from './village-initiative.js';
import {createAmbientNotice} from './village-ambient.js';
import {createVillageCouncil} from './village-council.js';
import {createVillageLife, paintVillageLife, square} from './village-life.js';
import {createVillageConstruction} from './village-construction.js';
import {createRoadworksNotice} from './village-roadworks-view.js';
import {createVillageEncounters} from './village-encounters.js';
import {projectVillage,villageChatIdentity,villageResidentIdentity,VILLAGE_STAGES} from './village-model.js';
import {drawFamilyHomes,familyHomes} from './resident-family-art.js';
import {drawVillageWorld,drawVillageIslandBackground,drawVillageConversationFocus,worldPersonColor} from './village-art.js';
import {delegationCacheKey,delegationSummary,villageDelegateActors} from './village-delegates.js';
import {projectVillageActivities} from './village-activity.js';
import {controlledResidentId,residentControlTarget,villageControlTarget} from './village-party-control.js';
import {createTeamChat,teamChatRecipient} from './village-team-chat.js';
import {VILLAGE_WORLD,VILLAGE_PLACES} from './village-world.js';
import {PartyTravel} from './world-travel.js';
import {sceneBuildingObstacles} from './project-buildings.js';
import {villageRiverWater,villageBridge} from './world-terrain.js';
import {villageFootways,highStreet,promenade} from './village-lanes.js';
import {closestRoadPoint,roadWalkingRoute} from './world-road-walk.js';
import {residentReport,acknowledgeResidentReport} from './world-dialogue.js';
import {renderConversationDetails,renderEncounterContext} from './conversation-details.js';
import {createWorld3D} from './world-3d.js';
import {village3DScene,readVillageView,villageFacing,villageEncounterActors,villageEncounterApproach,villageEncounterSightline,villageSpeechPlacement,villageIsland,villageOverviewCamera,villageResidentCamera,villageBiomes,VILLAGE_MIN_ZOOM} from './village-3d-scene.js';
import {drawIslandWater,clipIslandLand,drawIslandCoast} from './world-island-art.js';
import {pointInIsland} from './world-island.js';
import {islandLandRoute,islandWaterObstacles,islandRouteWalkable} from './world-island-travel.js';

const WORLD=VILLAGE_WORLD.core,PROJECTS_PER_DISTRICT=12,RESIDENT_LIMIT=180,LIST_PAGE=50;
const DEMO_KEY='chat-ui-demo-village';
const make=(tag,text,className)=>{const node=document.createElement(tag);if(text?.worldLabel)setWorldLabel(node,text.worldLabel);else if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
const button=(id,label,handler,className='outline')=>{const node=make('button',label,className);node.id=id;node.type='button';node.onclick=handler;return node;};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const normalized=value=>String(value||'').normalize('NFKC').toLowerCase();
const shortLabels={get planned(){return worldText('構想');},get building(){return worldText('建設');},get testing(){return worldText('検証');},get complete(){return worldText('完成');}};
const iconPaths={find:'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',history:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',quests:'M5 21V3m0 1h14l-3 5 3 5H5',shop:'m4 4 16 16M7 3 3 7m14 10 4 4M5 19l14-14m-4-2 6 6',tavern:'M4 9h13v11H4zm13 2h3v6h-3M6 3v3m5-3v3m5-3v3',castle:'M3 21V5h4v4h3V3h4v6h3V5h4v16H3m7 0v-6h4v6',board:'M3 4h18v13H3zm4 13v4m10-4v4M7 8h10M7 12h7'};
function iconButton(node,key,label){setWorldLabel(node,label,'title');setWorldLabel(node,label,'aria-label');node.replaceChildren();const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',iconPaths[key]);icon.append(path);node.append(icon);return node;}

export function initVillage({api,demo=false,isVillageReady=()=>true,getChats,getState,onState,onOpenChat,onOpenArtifacts,onOpenHistory,onOpenTwin,onResidentVisitChange,onOpenSample,replaceSampleHistory=false,onNavigate,onOpenBoard,onOpenQuest,onOpenWorkChat,onOpenWorkProject,getWorkOffline,teamMessaging,initiative,encounterActions}){
 const root=document.querySelector('#history-village');if(!root)return {render(){},setVisible(){},focus(){},visitResident(){return false;},returnFromResidentVisit(){return false;},openSquadRecord(){},getEncounter(){return null;},endEncounter(){},setControlledSquad(){return false;},getControlledSquadId(){return 'protagonist';},getControlledParty(){return null;},getControlledResident(){return null;},getResidentIdentity(){return null;},getEquipmentOwners(){return new Map();}};
 const workHost=document.querySelector('#village-work-board');
 const workBoard=workHost&&createVillageWorkBoard(workHost,{demo,openChat:onOpenWorkChat||(onOpenChat&&(id=>onOpenChat(id))),openProject:onOpenWorkProject,openQuest:onOpenQuest,saveDocument:demo?null:input=>api('todos/handoff-document',input),focusHandoff});
 root.classList.add('history-village');root.setAttribute('aria-labelledby','village-title');
 let visible=false,disposed=false,projection=projectVillage([],[]),signature='',district=0,selected=null,busy=false;
 let demoOverrides=[],demoRevision=0;
 try{const stored=JSON.parse(mapStorage.getItem(DEMO_KEY)||'null');if(demo&&Array.isArray(stored?.overrides)){demoOverrides=stored.overrides;demoRevision=Number.isSafeInteger(stored.revision)?stored.revision:0;}}catch{}
 const heading=make('header',undefined,'village-heading'),headingCopy=make('div');
 const title=make('h2',worldBinding('村'));title.id='village-title';title.tabIndex=-1;
 const intro=make('p',worldBinding('会話が村人に。ソフトづくりが建物に。'),'village-intro');headingCopy.append(title,intro);
 const headerActions=make('div',undefined,'village-header-actions');
 const find=iconButton(button('village-find',undefined,openDirectory), 'find','村人を探す');find.setAttribute('aria-expanded','false');
 const history=iconButton(button('village-history',undefined,()=>onOpenHistory?.()),'history','履歴を取り込む');
 const questButton=iconButton(button('village-quests',undefined,()=>{questDrawer.hidden=!questDrawer.hidden;if(!questDrawer.hidden){closeQuestPeek(false);directory.open=false;questClose.focus();}questButton.setAttribute('aria-expanded',String(!questDrawer.hidden));}),'quests','依頼とパーティを見る');questButton.setAttribute('aria-expanded','false');headerActions.append(find,history,questButton);
 const twinLink=button('village-resident-twin',worldBinding('住民の対話'),()=>onOpenTwin?.());
 twinLink.setAttribute('aria-haspopup','dialog');twinLink.setAttribute('aria-controls','resident-twin-dialog');headerActions.append(twinLink);
 const statistics=make('div',undefined,'village-statistics');setWorldLabel(statistics,'村の成長','aria-label');
 const stat=(id,label)=>{const row=make('div'),value=make('strong','0');value.id=id;row.append(value,make('span',label));statistics.append(row);return value;};
 const population=stat('village-population',worldBinding('人')),projectCount=stat('village-project-count',worldBinding('棟')),finished=stat('village-completed-count',worldBinding('完成'));
 const controller=button('village-controller',undefined,()=>openResident(controller.dataset.conversationId),'village-controller');
 const controllerFace=make('span'),controllerName=make('strong');controllerName.id='village-controller-name';
 controller.append(controllerFace,make('span',worldBinding('操作中')),controllerName);
 headingCopy.append(statistics);
 const previewNote=make('p',undefined,'village-preview-note');previewNote.id='village-preview-note';previewNote.hidden=!demo;
 const params=demo?new URLSearchParams(location.search):null,sample=params?.get('village')==='sample';
 const sampleNavigation=sample&&params.get('walk')!=='resident';
 if(demo){
  if(sampleNavigation)previewNote.classList.add('village-sample-navigation');
  previewNote.append(make('span',worldBinding(sample?'サンプル':'自分の村')));
  if(!sample){const link=make('a',worldBinding('サンプルの村へ →'));link.href='/?demo=1&village=sample';previewNote.append(link);}
  const fromChat=sample&&params.get('returnTo')==='chat';
  const back=make('a',worldBinding(fromChat?'自分の会話に戻る':'自分の村に戻る'));
  back.id='village-preview-return';back.href=fromChat?'/?view=chat':'/?view=village';
  if(sample&&replaceSampleHistory)back.onclick=event=>{
   if(event.defaultPrevented||event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
   event.preventDefault();location.replace(back.href);
  };
  previewNote.append(back);
  if(fromChat){headingCopy.classList.add('village-return-heading');headingCopy.append(previewNote);}
 }
 headingCopy.append(controller);
 heading.append(headingCopy);
 if(!previewNote.parentElement)heading.append(previewNote);
 heading.append(headerActions);
 const mapSection=make('section',undefined,'village-map-section');setWorldLabel(mapSection,'村の風景','aria-label');
 const frame=make('div',undefined,'village-map-frame'),canvas=make('canvas');canvas.id='village-canvas';canvas.tabIndex=0;canvas.setAttribute('role','img');setWorldLabel(canvas,'冒険者の村。村人に話しかけ、建物やパーティを確認できます。Enterで名簿、矢印キーで見回す、WASDキーで仲間と歩きます。','aria-label');canvas.setAttribute('aria-describedby','village-map-help');
 const sites=make('div',undefined,'village-sites');setWorldLabel(sites,'この地区の建物','aria-label');
 const questSites=make('div',undefined,'village-quest-sites');setWorldLabel(questSites,'村にいるパーティ','aria-label');
 const speech=make('section',undefined,'village-speech');speech.id='village-speech';speech.hidden=true;speech.setAttribute('role','dialog');speech.setAttribute('aria-modal','false');speech.setAttribute('aria-labelledby','village-speech-name');
 const speaker=make('div',undefined,'village-speaker'),speakerFace=make('span');
 const speechName=make('strong');speechName.id='village-speech-name';const speechClose=button('village-speech-close','×',()=>closeSpeech());setWorldLabel(speechClose,'吹き出しを閉じる','aria-label');
 speaker.append(speakerFace,make('span',worldBinding('話し相手')),speechName);
 const speechWork=make('small',undefined,'resident-work-status');
 const speechRail=make('p',undefined,'village-rail-label');speechRail.hidden=true;
 const speechText=make('div');speechText.id='village-speech-text';
 const speechBody=make('div',undefined,'village-speech-body');speechBody.append(speechWork,speechRail,speechText);
 const speechSwitch=button('village-speech-switch',worldBinding('乗り移る'),()=>switchResident(speechId));
 const speechActions=make('div',undefined,'village-speech-actions');speechActions.append(button('village-speech-chat',worldBinding('村で話す'),()=>{const id=speechId,snapshot=getEncounter();closeSpeech(false,{preserveEncounter:true});if(id)onOpenChat?.(id,snapshot);},'primary'),speechSwitch,button('village-speech-detail',worldBinding('詳しく'),()=>{const id=speechId;closeSpeech(false);if(id)openResident(id);}));speech.append(speaker,speechClose,speechBody,speechActions);
 let invitationDismissed=false;
 const empty=make('aside',undefined,'village-empty');empty.id='village-empty';
 empty.append(make('strong',worldBinding('最初の村人を迎える')),make('p',worldBinding('会話をひとつ選ぶと、その仲間が島に住み始めます。')));
 const invitationActions=make('div',undefined,'village-invitation-actions');
 if(!demo)invitationActions.append(button('village-try-sample',worldBinding('サンプルの村へ →'),()=>onOpenSample?.(),'primary'));
 invitationActions.append(button('village-import',worldBinding('会話を選ぶ'),()=>onOpenHistory?.(),demo?'primary':'outline'),
  button('village-explore',worldBinding('島を歩く'),()=>{invitationDismissed=true;updateEmptyNotice();canvas.focus({preventScroll:true});}));
 empty.append(invitationActions);
 const places=make('div',undefined,'village-places');setWorldLabel(places,'道の先にある施設','aria-label');
 for(const place of VILLAGE_PLACES){const entry=button('village-enter-'+place.id,worldText("{name}に入る →", {name:place.shortName}),()=>{cancelTravel();onNavigate?.(place.id);},'village-place');entry.dataset.villagePlace=place.id;entry.hidden=true;entry.setAttribute('aria-label',worldText("{name}に入る",{name:place.name}));places.append(entry);}
 const visitMarker=make('span',undefined,'village-visit-marker');visitMarker.id='village-visit-marker';visitMarker.hidden=true;
 const visitBar=document.querySelector('#birth-visit');
 visitMarker.setAttribute('aria-hidden','true');
 frame.append(canvas,sites,questSites);if(workBoard)frame.append(workBoard.markerLayer);frame.append(places,empty,speech,visitMarker);
 const mapControls=make('div',undefined,'village-map-controls'),cameraControls=make('div',undefined,'village-camera-controls');
 const zoomOut=button('village-zoom-out','−',()=>changeZoom(zoom/1.2));setWorldLabel(zoomOut,'村を縮小','aria-label');
 const fit=button('village-fit',worldBinding('全体へ'),()=>{interruptVisit();workBoard?.clearTrace();if(travel)travel.follow=false;automaticZoom=false;fitIsland();draw();queueViewSave();});setWorldLabel(fit,'島全体を見る','aria-label');
 const zoomIn=button('village-zoom-in','＋',()=>changeZoom(zoom*1.2));setWorldLabel(zoomIn,'村を拡大','aria-label');cameraControls.append(zoomOut,fit,zoomIn);
 const follow=button('village-follow',worldBinding('歩行に追従'),()=>{if(!travel)return;interruptVisit();travel.follow=true;automaticZoom=false;zoom=Math.max(zoom,.8);camera=travelCamera(heroPoint);draw();queueViewSave();});follow.hidden=true;cameraControls.append(follow);
 const returnHome=button('village-control-home',worldBinding('自分の隊に戻る'),()=>{if(setControlledSquad('protagonist'))closeQuestPeek();},'outline');returnHome.hidden=true;cameraControls.append(returnHome);
 const districtControls=make('div',undefined,'village-district-controls');
 const previous=button('village-district-prev','←',()=>changeDistrict(district-1));setWorldLabel(previous,'前の地区','aria-label');
 const districtLabel=make('span',worldBinding('第1地区'));districtLabel.id='village-district-label';districtLabel.setAttribute('role','status');
 const next=button('village-district-next','→',()=>changeDistrict(district+1));setWorldLabel(next,'次の地区','aria-label');districtControls.append(previous,districtLabel,next);
 const pause=button('village-motion',worldBinding('動きを止める'),()=>{locallyPaused=!locallyPaused;syncAnimation();});pause.setAttribute('aria-pressed','false');
 mapControls.append(cameraControls,districtControls,pause);
 const mapHelp=make('p',worldBinding('近い会話は近くに · 強い関連の主な道を表示 · 太い道ほど強い関連'),'village-map-help');mapHelp.id='village-map-help';
 const populationNote=make('p',undefined,'village-population-note');populationNote.id='village-population-note';
 const legend=make('div',undefined,'village-legend');setWorldLabel(legend,'建物の育ち方','aria-label');for(const stage of VILLAGE_STAGES){const item=make('span',worldBinding(stage.japanese));item.dataset.stage=stage.id;legend.append(item);}
 const roadworks=createRoadworksNotice(toggleRoadworks,id=>{const chat=chatCache.get(id)?.chat;return chat?.characterName||chat?.title||'';});
 mapSection.append(frame,mapControls,mapHelp,roadworks.button,populationNote,legend);
 const inset=make('section',undefined,'world-3d-inset');inset.id='village-leader-window';inset.hidden=true;setWorldLabel(inset,'リーダー目線の小窓','aria-label');
 const insetHeader=make('header',undefined,'world-3d-inset-header'),insetTitle=make('strong',worldBinding('リーダー目線'));setWorldLabel(insetTitle,'操作中のパーティ先頭の目線','title');
 const insetClose=button('village-leader-close','×',()=>setInsetVisible(false,true),'world-3d-inset-close');setWorldLabel(insetClose,'リーダー目線の小窓を閉じる','aria-label');insetHeader.append(insetTitle,insetClose);
 const canvas3D=make('canvas',undefined,'world-3d-inset-canvas');canvas3D.id='village-map-3d';canvas3D.tabIndex=0;canvas3D.setAttribute('role','img');setWorldLabel(canvas3D,'リーダー目線。俯瞰地図と同じ隊の視界です。ドラッグ・矢印キーで見回し、WASDで歩けます。','aria-label');
 inset.append(insetHeader,canvas3D);frame.append(inset);
 const insetToggle=button('village-leader-toggle',worldBinding('リーダー目線'),()=>setInsetVisible(true,true),'world-3d-inset-toggle village-leader-toggle');insetToggle.setAttribute('aria-controls',inset.id);insetToggle.setAttribute('aria-expanded','false');
 const viewError=make('p',undefined,'world-3d-error village-inset-error');viewError.id='village-3d-error';viewError.hidden=true;viewError.setAttribute('role','status');mapSection.append(insetToggle,viewError);
 const services=make('nav',undefined,'village-services');setWorldLabel(services,'村の施設','aria-label');services.append(iconButton(button('village-shop',undefined,()=>travelTo('weapon')),'shop','武器屋へ向かう'),iconButton(button('village-tavern',undefined,()=>travelTo('tavern')),'tavern','酒場へ向かう'),iconButton(button('village-castle',undefined,()=>travelTo('castle')),'castle','お城へ向かう'),iconButton(button('village-board',undefined,()=>onOpenBoard?.()),'board','隊の掲示板'));
 const directory=make('details',undefined,'village-directory');directory.id='village-directory';
 const directorySummary=make('summary',worldBinding('村の名簿'));const directoryClose=button('village-directory-close',worldBinding('閉じる'),()=>{directory.open=false;find.focus();});directory.append(directorySummary,directoryClose);directory.ontoggle=()=>find.setAttribute('aria-expanded',String(directory.open));
 const searchLabel=make('label',worldBinding('名前や会話のタイトルで探す'));searchLabel.htmlFor='village-search';
 const search=make('input');search.id='village-search';search.type='search';setWorldLabel(search,'探したい会話の言葉','placeholder');
 let railEnabled=false;
 const rail=createVillageRail({api,demo,
  saveEnabled:value=>{railEnabled=value;saveView();},
  onChange:()=>{renderDirectory();updateRailLabel(detailRail,selected);updateRailLabel(speechRail,speechId);draw();}});
 directory.append(rail.element);
 const directoryCount=make('p',undefined,'village-directory-count');directoryCount.id='village-directory-count';directoryCount.setAttribute('role','status');
 const residentList=make('div',undefined,'village-residents');residentList.id='village-residents';residentList.setAttribute('role','list');
 let listLimit=LIST_PAGE;
 const more=button('village-more',worldBinding('さらに50人を見る'),()=>{listLimit+=LIST_PAGE;renderDirectory();});
 directory.append(searchLabel,search,directoryCount,residentList,more);
 search.oninput=()=>{listLimit=LIST_PAGE;renderDirectory();};
 const questDrawer=make('section',undefined,'village-quest-drawer');questDrawer.id='village-quest-drawer';questDrawer.hidden=true;questDrawer.setAttribute('aria-labelledby','village-quest-title');const questTitle=make('h3',worldBinding('依頼とパーティ'));questTitle.id='village-quest-title';const questClose=button('village-quest-close',worldBinding('閉じる'),()=>{questDrawer.hidden=true;questButton.setAttribute('aria-expanded','false');questButton.focus();});const questSummary=make('p');questSummary.id='village-quest-summary';const questList=make('div',undefined,'village-quest-list');questList.id='village-quest-list';questDrawer.append(questTitle,questClose,questSummary,questList);
 const questPeek=make('section',undefined,'village-quest-peek');questPeek.id='village-quest-peek';questPeek.hidden=true;questPeek.setAttribute('role','dialog');questPeek.setAttribute('aria-modal','false');questPeek.setAttribute('aria-labelledby','village-quest-peek-title');
 const peekHeading=make('header',undefined,'village-peek-heading'),questPartyName=make('p');questPartyName.id='village-quest-party-name';
 const questPeekTitle=make('h3');questPeekTitle.id='village-quest-peek-title';
 const questPeekClose=button('village-quest-peek-close','×',()=>closeQuestPeek());setWorldLabel(questPeekClose,'パーティの案内を閉じる','aria-label');peekHeading.append(questPartyName,questPeekTitle,questPeekClose);
 const questBody=make('div',undefined,'village-peek-body'),questPeekStatus=make('p');questPeekStatus.id='village-quest-peek-status';questPeekStatus.setAttribute('role','status');
 const questCurrent=make('p');questCurrent.id='village-quest-current';
 const questProgress=make('p');questProgress.id='village-quest-progress';
 const questTask=make('p');questTask.id='village-quest-task';
 const questResult=make('p');questResult.id='village-quest-result';
 const questNote=make('p');questNote.id='village-quest-note';
 const questMore=make('details',undefined,'village-peek-more');questMore.append(make('summary',worldBinding('役割と達成条件')));
 const questCriteria=make('p');questCriteria.id='village-quest-criteria';const questArtifact=make('p');questArtifact.id='village-quest-artifact';
 const questPeekMembers=make('div',undefined,'village-quest-peek-members');questPeekMembers.id='village-quest-members';setWorldLabel(questPeekMembers,'この隊の仲間と役割','aria-label');questMore.append(questCriteria,questArtifact,questPeekMembers);
 const teamChat=createTeamChat({messaging:teamMessaging,target:fresh=>{
  if(!visible||questPeek.hidden)return null;
  const chats=getChats()||[],source=fresh?projectVillageActivities(getState()||{},chats):activities;
  const squad=selectedSquadId==='protagonist'?source.protagonist:source.allSquads.find(item=>item.id===selectedSquadId);
  const chat=teamChatRecipient(squad,chats);
  return chat?{squadId:squad.id,chat,permitted:Boolean(villageControlTarget(source,squad.id))}:null;
 }});
 const ideaCard=make('section',undefined,'village-idea-offer'),ideaQuote=make('p');
 const ideaHint=make('p');ideaHint.setAttribute('role','status');
 const ideaStart=button('village-idea-start',worldBinding('この依頼を始める'),()=>startIdea(),'primary');
 const ideaDismiss=button('village-idea-dismiss',worldBinding('今は見送る'),()=>{
  if(!reviewedIdea||pendingIdea)return;
  dismissedIdeas.add(reviewedIdea.dismissal);saveView();updateProjection(true);closeQuestPeek();
 });
 ideaCard.id='village-idea-offer';ideaCard.hidden=true;
 ideaCard.append(ideaQuote,ideaStart,ideaDismiss,ideaHint);
 questBody.append(ideaCard,teamChat.element,questPeekStatus,questCurrent,questProgress,questTask,questResult,questNote,questMore);
 const questFooter=make('footer',undefined,'village-peek-footer'),questActions=make('div',undefined,'village-peek-actions');
 const questOpen=button('village-quest-open',worldBinding('依頼を開く →'),()=>{const squad=selectedSquad();closeQuestPeek(false);if(squad?.id==='protagonist')onNavigate?.('tavern');else if(squad)onOpenQuest?.(squad);});
 const questChat=button('village-quest-chat',worldBinding('担当の会話'),()=>{const id=questChat.dataset.conversationId;closeQuestPeek(false);if(id)onOpenChat?.(id);});questActions.append(questOpen,questChat);
 const questControl=button('village-quest-control',worldBinding('この隊を操作'),()=>{
  const squad=selectedSquad();if(!squad)return;
  if(setControlledSquad(squad.id)){questPeekClose.focus({preventScroll:true});return;}
  renderQuestPeek();questControlNote.hidden=false;questControlNote.textContent=worldText('この隊を動かせません。現在の編成と作業状態を確認してください。');
 });
 const questControlNote=make('small',undefined,'village-control-note');questControlNote.id='village-control-note';questControlNote.setAttribute('role','status');
 questControl.setAttribute('aria-describedby',questControlNote.id);questActions.append(questControl);
 const questCycle=make('nav',undefined,'village-peek-cycle');setWorldLabel(questCycle,'確認するパーティを切り替える','aria-label');
 const questPrevious=button('village-quest-prev',worldBinding('‹ 前の隊'),()=>cycleSquad(-1));const questNext=button('village-quest-next',worldBinding('次の隊 ›'),()=>cycleSquad(1));const questLocate=button('village-quest-locate',worldBinding('隊の場所へ'),()=>locateSquad());questCycle.append(questPrevious,questLocate,questNext);questFooter.append(questActions,questControlNote,questCycle);questPeek.append(peekHeading,questBody,questFooter);
 const note=make('p',worldBinding('建物の段階は会話や作業の記録に基づきます。'),'village-explanation');
 const wayfinding=make('nav',undefined,'village-wayfinding');setWorldLabel(wayfinding,'道の先へ','aria-label');
 for(const place of VILLAGE_PLACES){const guide=button('village-travel-'+place.id,place.shortName,()=>travelTo(place.id),'village-waypoint');guide.dataset.destination=place.id;setWorldLabel(guide,place.shortLabel);guide.setAttribute('aria-label',worldText("{name}へ向かう",{name:place.name}));wayfinding.append(guide);}
 const journey=make('p',undefined,'village-journey');journey.id='village-journey';journey.setAttribute('role','status');journey.hidden=true;
 const neighborhoodContext=createVillageContext({demo,onTalk:id=>openSpeech(id,{immediate:true}),onVisit:id=>openSpeech(id),getTransit:chat=>chatCache.get(chat?.id)?.transit});
 root.replaceChildren(mapSection,heading,services,wayfinding,journey,directory,questDrawer,questPeek,neighborhoodContext.element,note);

 const detail=make('dialog',undefined,'village-detail');detail.id='village-detail';detail.setAttribute('aria-labelledby','village-detail-title');
 const detailHeader=make('div',undefined,'village-detail-header'),detailTitle=make('h2');detailTitle.id='village-detail-title';
 const close=button('village-detail-close',worldBinding('閉じる'),()=>detail.close());detailHeader.append(detailTitle,close);
 const detailChat=make('p',undefined,'village-detail-chat');detailChat.id='village-detail-chat';
 const detailStage=make('p',undefined,'village-detail-stage');detailStage.id='village-detail-stage';
 const detailWork=make('p',undefined,'resident-work-status');
 const detailEquipment=make('p');detailEquipment.id='village-detail-equipment';
 const detailRail=make('p',undefined,'village-rail-label');detailRail.hidden=true;
 const detailContent=make('div');detailContent.id='village-detail-content';
 const openChat=button('village-open-chat',worldBinding('この会話を開く →'),()=>{const id=selected;if(!id)return;detail.close();onOpenChat?.(id);},'primary');
 const openArtifacts=button('village-open-artifacts',worldBinding('成果物を開く'),()=>{
  if(!visible||disposed||!detail.open||!selected)return;
  // Check the live chat again. Permissions can change while the building is open.
  updateDetailWork(getChats().find(chat=>chat.id===selected));
  if(!openArtifacts.hidden)onOpenArtifacts(selected);
 },'primary');
 openArtifacts.hidden=true;openArtifacts.setAttribute('aria-haspopup','dialog');
 const detailSwitch=button('village-detail-switch',worldBinding('乗り移って会話を開く'),()=>switchResident(selected));
 const detailActions=make('div',undefined,'village-detail-actions');detailActions.append(openArtifacts,openChat,detailSwitch);
 const evidence=make('details',undefined,'village-evidence');evidence.append(make('summary',worldBinding('この建物になった手がかり')));
 const evidenceList=make('ul');evidenceList.id='village-evidence';evidence.append(evidenceList);
 const form=make('form',undefined,'village-correction');form.id='village-correction';
 const formHeading=make('h3',worldBinding('村での見え方を整える')),kindLabel=make('label',worldBinding('会話の種類'));kindLabel.htmlFor='village-kind';
 const kind=make('select');kind.id='village-kind';for(const [value,label]of [['auto','会話から自動で判定'],['software','ソフトづくり · 建物にする'],['resident','住民として暮らす · 建物にしない']])kind.add(setWorldLabel(new Option('',value),label));
 const stageLabel=make('label',worldBinding('建物の進み具合'));stageLabel.htmlFor='village-stage';const stage=make('select');stage.id='village-stage';stage.add(setWorldLabel(new Option('','auto'),'会話から推定する'));for(const item of VILLAGE_STAGES)stage.add(setWorldLabel(new Option(item.label,item.id),item.japanese));
 const correctionHelp=make('p',worldBinding('会話だけでは分からない進み具合は、自分で直せます。ここで変わるのは村の表示だけです。'));
 const save=button('village-save',worldBinding('村の記録を保存'),null,'primary');save.type='submit';
 const error=make('p',undefined,'village-error');error.id='village-error';error.hidden=true;error.setAttribute('role','alert');
 const feedback=make('p',undefined,'village-feedback');feedback.id='village-feedback';feedback.hidden=true;feedback.setAttribute('role','status');
 form.append(formHeading,kindLabel,kind,stageLabel,stage,correctionHelp,save,error,feedback);detail.append(detailHeader,detailChat,detailEquipment,detailWork,detailStage,detailRail,detailActions,detailContent,evidence,form);document.body.append(detail);
 kind.onchange=()=>{if(kind.value==='resident')stage.value='auto';stage.disabled=kind.value==='resident'||busy;};
 let previousFocus=null;
 function overrides(){return demo?demoOverrides:getState()?.village?.overrides||[];}
 function openResident(id,work){
  if(!getRecordIdentity(id))return;
  closeSpeech(false);
  selected=id;previousFocus=document.activeElement;centerResident(id);error.hidden=true;feedback.hidden=true;evidence.open=false;refreshDetail(true);detail.showModal();close.focus();syncAnimation();draw();
  // Keep the building beneath its viewer so Back returns to the original record.
  if(work&&visible&&!disposed&&!openArtifacts.hidden)onOpenArtifacts(id,work);
 }
 function permitsWork(chat){
  return !demo&&typeof onOpenArtifacts==='function'&&chat?.workMode==='work'&&chat.workPermitFor===chat.id&&!chat.project;
 }
 function hasWork(chat){
  return permitsWork(chat)&&Array.isArray(chat.workRevisions)&&chat.workRevisions.length>0;
 }
 function updateDetailWork(chat){
  detailWork.textContent=twinWorkStatus(chat,getState());
  // The building's estimated stage and manual edits never grant file access.
  const available=permitsWork(chat);
  openArtifacts.hidden=!available;
  openChat.className=available?'outline':'primary';
 }
 function refreshDetail(resetFields=false){
  const resident=getRecordIdentity(selected);if(!resident){if(detail.open)detail.close();return;}
  updateSwitchButton(detailSwitch,resident);
  const project=projection.projects.find(item=>item.conversationId===selected);
  updateRailLabel(detailRail,selected);detailTitle.textContent=resident.name;detailChat.textContent=resident.title;
  const chat=getChats().find(item=>item.id===selected);
  const equipment=equipmentSlots.map(slot=>equipmentPresentation(chat?.equipment?.[slot])).filter(Boolean).map(item=>item.itemName);
  detailEquipment.textContent=[chat?.characterName?'':worldText('{title} · 村人との対応未確認',{title:resident.title}),
   worldText('装備 · {items}',{items:equipment.join(' · ')||worldText('なし')})].filter(Boolean).join(' · ');
  updateDetailWork(chat);
  renderConversationDetails(detailContent,chat);
  detailStage.textContent=project?(project.source==='workspace'?worldText('今回の作業で更新'):project.source==='manual'?worldText('自分で指定した進み具合'):worldText('会話からの推定'))+' · '+project.stageLabel:worldText('この会話は、村で暮らす住民です。');detailStage.dataset.stage=project?.stage||'resident';
  evidence.hidden=!project;evidenceList.replaceChildren(...(project?.evidence||[]).map(item=>make('li',item.text)));
  if(project&&!evidenceList.children.length)evidenceList.append(make('li',project.source==='manual'?worldText('村の見え方を自分で指定しています。'):worldText('ソフトづくりの会話として、建物の場所を用意しました。')));
  if(resetFields){const value=overrides().find(item=>item.conversationId===selected);kind.value=value?.kind||'auto';stage.value=value?.stage||'auto';}
  kind.disabled=busy;stage.disabled=busy||kind.value==='resident';save.disabled=busy;save.textContent=busy?worldText('保存しています…'):worldText('村の記録を保存');
 }
 form.onsubmit=async event=>{
  event.preventDefault();if(busy||!selected)return;
  const params={conversationId:selected,kind:kind.value,stage:kind.value==='resident'?'auto':stage.value};busy=true;error.hidden=true;feedback.hidden=true;refreshDetail();
  try{
   let result;
   if(demo){const next=demoOverrides.filter(item=>item.conversationId!==params.conversationId);if(params.kind!=='auto'||params.stage!=='auto')next.push(params);result={version:1,revision:demoRevision+1,overrides:next};mapStorage.setItem(DEMO_KEY,JSON.stringify(result));demoOverrides=next;demoRevision=result.revision;}
   else result=await api('village/configure',params);
   onState?.(result);signature='';updateProjection();feedback.textContent=demo?worldText('このデモの村に保存しました。'):worldText('村の記録を保存しました。');feedback.hidden=false;
  }catch(reason){error.textContent=reason?.message||worldText('村の記録を保存できませんでした。');error.hidden=false;}
  finally{busy=false;refreshDetail();}
 };
 detail.addEventListener('close',()=>{selected=null;draw();if(visible&&previousFocus?.isConnected&&previousFocus.getClientRects().length)previousFocus.focus({preventScroll:true});syncAnimation();});

 const layoutKey=demo?'chat-ui-demo-village-layout':'chat-ui-village-layout';
 let households=[];
 let assignments=new Map(),projectSlots=[],shownResidents=[],positions=[],frameId=0,lastFrame=0,lastPaint=0,elapsed=0,lastProjection=0,projectionTimer=0,overlaySignature='';
 let semanticLayout=null,semanticSignature='',residentCameraCell='',contextKey='';
 let roadSigns=[],openRoads=[],completedRoadIds=null,plannedLayout=null;
 let residentPatrols=new Map(),patrolLayout=null,patrolBridges=null;
 let activities={protagonist:null,squads:[],allSquads:[],stats:{}},activitySignature='',activityReferences=[],squadScenes=[],heroScene=null,selectedSquadId=null,peekSignature='';
 let invitations=new Map(),reviewedIdea=null,pendingIdea=null,ideaFeedback='';
 const dismissedIdeas=new Set();
 const homeSquadId='protagonist',soloParty={id:homeSquadId,members:[{seed:'hero',conversationId:null}]};
 let controlledSquadId=homeSquadId,controlledParty=null;
 const parkedPoses=new Map();
 root.dataset.controlledSquad=homeSquadId;
 let speechId=null,speechAnchor=null,heroPoint={x:490,y:430},heroGoal=null,heroTrail=[{x:490,y:430}],heroLastTime=0,heroRouteIndex=0;
 let encounter=null,latestScene=null;const residentPauses=new Map();
 try{const rows=JSON.parse(mapStorage.getItem(layoutKey)||'[]'),used=new Set();if(Array.isArray(rows))for(const row of rows.slice(0,20000)){if(Array.isArray(row)&&typeof row[0]==='string'&&row[0].length<=512&&Number.isSafeInteger(row[1])&&row[1]>=0&&row[1]<20000&&!used.has(row[1])){assignments.set(row[0],row[1]);used.add(row[1]);}}}catch{}
 const chatCache=new Map();
 const meetings=!demo&&encounterActions?createVillageEncounters({host:neighborhoodContext.element,frame,api,getState,getChats,actions:encounterActions}):null;
 const ambientKey=demo?'chat-ui-demo-village-ambient':'chat-ui-village-ambient';
 const updateAmbient=createAmbientNotice({frame,controls:neighborhoodContext.element,
  getChat:id=>chatCache.get(id)?.chat,
  readEnabled:()=>{try{return mapStorage.getItem(ambientKey)!=='off';}catch{return true;}},
  saveEnabled:value=>{try{mapStorage.setItem(ambientKey,value?'on':'off');}catch{}}});
 let locallyPaused=false,zoom=1,automaticZoom=true,camera={x:500,y:320},dimensions={width:0,height:0},transform={scale:1,x:0,y:0};
 const lifeHost=document.querySelector('#village-life');
 let squareOrigin=null;
 const life=lifeHost&&createVillageLife(lifeHost,toggleSquare);
 const prayerHost=document.querySelector('#village-council');
 const council=prayerHost&&(!demo||sample)&&createVillageCouncil(prayerHost,{
  api,demo,identity:id=>getResidentIdentity(id)||{name:getChats().find(c=>c.id===id)?.title},redraw:draw
 })||null;
 const viewKey=demo?'chat-ui-demo-village-view':'chat-ui-village-view';
 function readSavedView(){
  try{return JSON.parse(mapStorage.getItem(viewKey)||'null');}catch{return null;}
 }
 const villageScope=demo&&new URLSearchParams(location.search).get('village')==='sample'?'sample':'personal';
 const initialView=readSavedView();
 const construction=createVillageConstruction(initialView?.construction?.[villageScope]);
 let migrateRoads=Boolean(initialView?.camera&&!initialView?.construction?.[villageScope]&&villageScope==='personal');
 let worksite=null,constructionMs=0,checkpointMs=0,reducedConstructionTimer=0;
 let savedControl=null;
 const controlNotice=make('p',undefined,'village-control-notice');controlNotice.id='village-control-notice';
 controlNotice.hidden=true;controlNotice.setAttribute('role','status');root.append(controlNotice);
 let savedView=readVillageView(null),savedHero=null,insetVisible=false,showLeaderView=false,insetInitialized=false,insetCamera=null,world3D=null,viewSaveTimer=0,leaderHeading=0,leaderPrevious=null;
 try{const value=readSavedView();savedView=readVillageView(value);savedControl=value?.controls?.[villageScope]||null;railEnabled=value?.railEnabled===true;rail.restore(railEnabled);if(Array.isArray(value?.dismissedIdeas))for(const key of value.dismissedIdeas.slice(-200))if(typeof key==='string')dismissedIdeas.add(key);savedHero=value?.hero||null;showLeaderView=value?.showLeaderView===true;insetVisible=showLeaderView;insetCamera=value?.insetCamera||null;}catch{}
 if(savedView.camera){camera={x:savedView.camera.x,y:savedView.camera.y};zoom=savedView.camera.zoom;automaticZoom=false;}
 district=savedView.district;
 let visit=null;
 let drag=null,suppressMapClick=false,travel=null,arrivalFocus=null,travelVersion=0,arrivalMembers=null;
 let heard={};try{heard=JSON.parse(mapStorage.getItem('chat-ui-resident-heard'+(demo?'-demo':''))||'{}');}catch{}
 const media=matchMedia('(prefers-reduced-motion: reduce)'),context=canvas.getContext('2d');
 const inputFrame=createMapInputFrame(draw);
 const reducedMotion=()=>media.matches||document.body.dataset.motion==='reduced';
 const motionEnabled=()=>!locallyPaused&&!reducedMotion();
 const villageViewFree=()=>!document.querySelector('dialog[open], #workspace[inert], #workspace-menu:not([hidden])');
 const canShowSquare=()=>life&&!travel&&!visit&&!encounter&&!speechId&&!directory.open&&questDrawer.hidden&&questPeek.hidden&&
  !document.querySelector('#town-view.with-resident-chat');
 const canAnimate=()=>visible&&!document.hidden&&!detail.open&&villageViewFree()&&motionEnabled()&&(visit?.flight||travel||shownResidents.length>0||activities.protagonist||activities.squads.length>0||canShowSquare())&&frame.clientWidth>0;
 function saveView(){clearTimeout(viewSaveTimer);viewSaveTimer=0;const homeView=controlledSquadId===homeSquadId?null:parkedPoses.get(homeSquadId);try{
  const previous=readSavedView();
  const controls={...previous?.controls};
  if(!savedControl)controls[villageScope]=controlledSquadId===homeSquadId?null:{id:controlledSquadId,pose:currentPose()};
  mapStorage.setItem(viewKey,JSON.stringify({mode:'2d',controls,camera:homeView?.camera||visit?.origin||squareOrigin?.camera||worksite?.origin||{...camera,zoom},construction:plannedLayout?{...previous?.construction,[villageScope]:construction.snapshot()}:previous?.construction,district,railEnabled,showLeaderView,insetCamera:world3D?.getCameraState()||insetCamera,
  dismissedIdeas:[...dismissedIdeas].slice(-200),hero:savedHero||(controlledSquadId===homeSquadId?currentPose():parkedPoses.get(homeSquadId))}));}catch{}}
 function queueViewSave(){clearTimeout(viewSaveTimer);viewSaveTimer=setTimeout(saveView,300);}
 function fail3D(){setInsetVisible(false);viewError.textContent=worldText('目線の小窓を表示できません。俯瞰地図はそのまま使えます。');viewError.hidden=false;insetToggle.disabled=true;}
 function resizeInset(){if(insetVisible&&canvas3D.clientWidth&&canvas3D.clientHeight)world3D?.resize(canvas3D.clientWidth,canvas3D.clientHeight,Math.min(devicePixelRatio||1,2));}
 function setInsetVisible(value,focus=false){
  if(focus)showLeaderView=Boolean(value);
  insetInitialized=true;insetVisible=Boolean(value);inset.hidden=!insetVisible;root.dataset.viewMode='2d';root.dataset.leaderInset=String(insetVisible);
  insetToggle.hidden=insetVisible;insetToggle.setAttribute('aria-expanded',String(insetVisible));viewError.hidden=true;
  if(insetVisible&&!world3D){world3D=createWorld3D({canvas:canvas3D,onGround:point=>{neighborhoodContext.reset();moveHero(point.x,point.y);},onSelect:(hit,overlap=[])=>{
    if(hit.type==='person' && showConversationCluster(overlap.map(item=>latestScene?.people.find(person=>person.id===item.id)?.conversationId)))return;
    neighborhoodContext.reset();
    if(hit.id.startsWith('project:'))openResident(hit.id.slice(8));
    else if(hit.id.startsWith('resident:'))openSpeech(hit.id.slice(9));
    else if(hit.id.startsWith('place:'))travelTo(hit.id.slice(6));
    else if(hit.id.startsWith('party:')){
     const groupId=hit.id.slice(6,hit.id.lastIndexOf(':')),group=[...squadScenes,...(heroScene?[heroScene]:[])].find(item=>item.id===groupId);
     const member=group?.members[Number(hit.id.slice(hit.id.lastIndexOf(':')+1))];
     if(member?.conversationId&&!isControlledLeader(member))openSpeech(member.conversationId);else selectSquad(groupId);
    }
   },onFailure:()=>queueMicrotask(fail3D),onCameraChange:queueViewSave});
   if(!world3D.supported){fail3D();return;}
   if(insetCamera)world3D.setCameraState(insetCamera);world3D.setMode('leader');
  }
  world3D?.setVisible(visible&&insetVisible&&!document.hidden);resizeInset();draw();queueViewSave();
  if(focus)(insetVisible?canvas3D:insetToggle).focus({preventScroll:true});
 }
 for(const event of ['pointerup','wheel','keydown'])frame.addEventListener(event,queueViewSave,{passive:true});
 function getEncounter(){
  if(!encounter||!latestScene)return null;
  const person=latestScene.people.find(item=>item.conversationId===encounter.conversationId);
  if(!person)return null;
  return structuredClone({source:'village',...(controlledSquadId===homeSquadId?{}:{squadId:controlledSquadId}),conversationId:encounter.conversationId,name:encounter.name,status:encounter.status,phase:encounter.status,
   person:{...encounter.person,...person,name:encounter.name},leader:{...controlledLeader(),...latestScene.leader},scene:latestScene});
 }
 function endEncounter({redraw=true}={}){
  if(encounter){residentPauses.set(encounter.conversationId,(residentPauses.get(encounter.conversationId)||0)+Math.max(0,elapsed-encounter.heldAt));if(encounter.status==='approaching')cancelTravel();}
  encounter=null;speech.hidden=true;speechId=null;speechAnchor=null;delete root.dataset.speechResident;delete root.dataset.encounterId;delete root.dataset.encounterStatus;delete root.dataset.encounterPersonHeading;delete root.dataset.encounterLeaderHeading;delete root.dataset.encounterPose;delete root.dataset.encounterCamera;
  if(redraw)draw();
 }
 function closeSpeech(focus=true,{preserveEncounter=false}={}){if(!preserveEncounter)endEncounter({redraw:false});speech.hidden=true;speechId=null;speechAnchor=null;delete root.dataset.speechResident;if(focus&&visible)canvas.focus({preventScroll:true});draw();}
 function controlledLeader(){const group=heroScene||squadScenes.find(item=>item.isProtagonist);return group?.members.find(member=>member.isLeader||member.conversationId&&member.conversationId===group.leaderId)||group?.members[0]||heroPoint;}
 function isControlledLeader(member){const leader=controlledLeader();return member===leader||Boolean(member.conversationId&&member.conversationId===leader.conversationId);}
 function openSpeech(id,{immediate=false}={}){
  if(!retainControl())return;
  const person=projection.residents.find(r=>r.conversationId===id);if(!person)return;
  if(id===controlledLeader().conversationId){onOpenChat?.(id);return;}
  const candidates=[...positions,...[...squadScenes,...(heroScene?[heroScene]:[])].flatMap(group=>group.members.map((member,index)=>({...member,color:worldPersonColor(member,{hero:group.isProtagonist,party:true,index,squadSeed:group.seed})})))].filter(item=>item.conversationId===id);
  endEncounter({redraw:false});cancelTravel();
  const leader=controlledLeader(),target=candidates.sort((a,b)=>Math.hypot(a.x-leader.x,a.y-leader.y)-Math.hypot(b.x-leader.x,b.y-leader.y))[0]||residentPosition(person);
  encounter={conversationId:id,name:person.name,person:{...person,...target},status:'approaching',heldAt:elapsed};
  refreshNearbyResidents();
  root.dataset.encounterId=id;root.dataset.encounterStatus='approaching';
  if(immediate){
   encounter.status='talking';root.dataset.encounterStatus='talking';draw();
   onOpenChat?.(id,getEncounter());return;
  }
  const terrain=movementTerrain(),goal=villageEncounterApproach(target,leader,[...movementObstacles(),...islandWaterObstacles(terrain.water,terrain.bridges)]);
  const title=String(person.title||''),journeyTitle=title.length>48?title.slice(0,48)+'…':title;
  if(!goal||!moveHero(goal.x,goal.y,()=>showSpeech(id),{preserveEncounter:true,follow:true,label:worldText("{name}へ移動中 · {title}", {name:person.name,title:journeyTitle})}))endEncounter();else directory.open=false;
 }
 function showSpeech(id){
  const resident=projection.residents.find(item=>item.conversationId===id);if(!resident)return;
  if(!encounter||encounter.conversationId!==id)return;encounter.status='talking';root.dataset.encounterStatus='talking';
  closeSpeech(false,{preserveEncounter:true});selectedSquadId=null;delete root.dataset.selectedSquad;questPeek.hidden=true;directory.open=false;questDrawer.hidden=true;questButton.setAttribute('aria-expanded','false');centerResident(id);
  world3D?.setMode('leader');world3D?.reset();
  speechId=id;speechAnchor=residentPosition(resident);speech.dataset.conversationId=id;root.dataset.speechResident=id;renderSpeaker(resident);
  const chat=getChats().find(c=>c.id===id),report=residentReport(chat||{id,title:resident.title,messages:[]},null,heard[id]);
  speechWork.textContent=twinWorkStatus(chat,getState());
  updateRailLabel(speechRail,id);renderEncounterContext(speechText,chat || {title:resident.title},report,resident.name);
  speech.hidden=false;heard[id]=acknowledgeResidentReport(heard[id],report);try{mapStorage.setItem('chat-ui-resident-heard'+(demo?'-demo':''),JSON.stringify(heard));}catch{}speechClose.focus({preventScroll:true});draw();
 }
 function projectFor(resident){
  const home=semanticLayout?.homes.get(resident.conversationId);if(!home)return null;
  let nearest=null,distance=350;
  for(const project of projectSlots){const next=Math.hypot(project.x-home.x,project.y-home.y);if(next<distance){nearest=project;distance=next;}}
  return nearest;
 }
 function topicScore(terms,project){const words=project.topicKeywords||[];return (terms||[]).reduce((score,word)=>score+(words.includes(word)?3:word.length>=2&&words.some(other=>other.length>=2&&(other.includes(word)||word.includes(other)))?1:0),0);}
 function cachedProjection(chats){
  const settings=new Map(overrides().map(item=>[item.conversationId,item])),seen=new Set(),activeIds=new Set();
  const result={residents:[],projects:[],stats:{population:0,projects:0,working:0,stages:Object.fromEntries(VILLAGE_STAGES.map(item=>[item.id,0]))}};
  let changed=false;
  for(const chat of chats){
   if(!chat||typeof chat.id!=='string'||seen.has(chat.id))continue;
   activeIds.add(chat.id);const messages=Array.isArray(chat.messages)?chat.messages:[],last=messages.at(-1),override=settings.get(chat.id);
   const key=JSON.stringify([chat.title,chat.characterName,chat.family?.revision,chat.family?.id,chat.status,chat.error,chat.updatedAt,chat.workMode,chat.workPermitFor,chat.workRevisions,chat.activity?.id,chat.activity?.workRevisions,chat.project?.id,messages.length,last?.id,last?.text?.length,last?.text?.slice(-240),override?.kind,override?.stage,chat.threadId,delegationCacheKey(chat.delegation)]);
   let entry=chatCache.get(chat.id);
   // Bulk state snapshots can replace objects without changing their contents.
   // Compare strings cheaply, and only run transcript analysis for changed chats.
   const sameMessages=entry&&entry.key===key&&(entry.chat===chat||(entry.chat.messages||[]).length===messages.length&&messages.every((message,index)=>{const before=entry.chat.messages[index];return before?.id===message?.id&&before?.role===message?.role&&before?.text===message?.text&&before?.createdAt===message?.createdAt;}));
   if(!sameMessages){entry={key,chat,value:projectVillage([chat],override?[override]:[]),transit:conversationTransit(chat)};chatCache.set(chat.id,entry);changed=true;}else entry.chat=chat;
   const value=entry.value;if(value.residents.length)seen.add(chat.id);result.residents.push(...value.residents);result.projects.push(...value.projects);result.stats.working+=value.stats.working;
   for(const item of VILLAGE_STAGES)result.stats.stages[item.id]+=value.stats.stages[item.id];
  }
  for(const id of chatCache.keys())if(!activeIds.has(id)){chatCache.delete(id);changed=true;}
  result.stats.population=result.residents.length;result.stats.projects=result.projects.length;
  return {value:result,changed};
 }
 function updateProjection(recheckActivities=false,ensureResidentId=null,localizing=false){
  if(disposed)return;
  const chats=getChats()||[],cached=cachedProjection(chats);lastProjection=performance.now();
  const state=getState()||{},references=[state.party,state.todos,state.boardDispatch];let activityChanged=false;
  if(visible&&!document.hidden)council?.sync(state,cached.changed);
  if(recheckActivities||cached.changed||references.some((value,index)=>value!==activityReferences[index])||!activitySignature){activityReferences=references;const next=projectVillageActivities(state,chats);invitations=initiative?invitationsForVillage(state,next.allSquads,dismissedIdeas):new Map();const key=JSON.stringify([next,[...invitations.values()]]);if(key!==activitySignature){activities=next;activitySignature=key;activityChanged=true;}}
  if(visible&&workBoard)workBoard.render(state,chats,Boolean(getWorkOffline?.()),cached.changed||activityChanged,activities);
  const heldResident=chatCache.get(controlledResidentId(controlledSquadId))?.chat;let released=false;
  if((heldResident||cached.changed||activityChanged||recheckActivities)&&controlledSquadId!==homeSquadId){
   const retain=Boolean(heldResident&&!heldResident.project&&!heldResident.activity?.schedule);
   controlledParty=villageControlTarget(activities,controlledSquadId,cached.value.residents,{retain});
   if(!controlledParty){released=switchParty(homeSquadId);if(released)showControlFallback();}
  }
  if(activityChanged)for(const id of parkedPoses.keys())if(id!==homeSquadId&&!villageControlTarget(activities,id))parkedPoses.delete(id);
  const needsHome=ensureResidentId&&!semanticLayout?.homes.has(ensureResidentId)&&cached.value.residents.some(r=>r.conversationId===ensureResidentId);
  if(!needsHome&&!cached.changed&&!activityChanged&&!released&&signature&&!(savedControl&&isVillageReady())&&!(plannedLayout!==semanticLayout&&isVillageReady())){syncAnimation();return;}
  const samePlaces=localizing&&['residents','projects'].every(kind=>{
   const before=projection[kind],after=cached.value[kind];
   return before.length===after.length&&before.every((item,index)=>item.conversationId===after[index].conversationId);
  });
  signature='ready';projection=cached.value;
  households=familyHomes(chats);root.dataset.familyHomes=String(households.length);
  // A streaming delta never moves somebody's home underneath the player.
  // Recompute after settled content changes and preserve the current camera.
  if(needsHome||!semanticLayout||!chats.some(chat=>['starting','running','stopping'].includes(chat.status))){
   const affinity=buildConversationAffinity(chats),key=affinity.signature+'|'+projection.projects.map(p=>p.conversationId).sort().join('|');
   if(needsHome||!semanticLayout||key!==semanticSignature){
    // Translating example conversations changes their word similarity, but the
    // residents are still at the same homes. Future edits use the new signature.
    if(!samePlaces||!semanticLayout||needsHome){
     const base=village3DScene({population:projection.residents.length});
     semanticLayout=buildVillageSemanticLayout({residents:projection.residents,projects:projection.projects,affinity,island:villageIsland(),
      terrain:base,obstacles:sceneBuildingObstacles(base),biomes:villageBiomes()});
    }
    semanticSignature=key;
   }
  }
  if(semanticLayout!==plannedLayout&&isVillageReady()){
   construction.reconcile(semanticLayout.roads,{seedComplete:migrateRoads});
   if(worksite&&!semanticLayout.roads.some(road=>road.id===worksite.id))leaveWorksite(true);
   migrateRoads=false;plannedLayout=semanticLayout;completedRoadIds=null;
  }
  updateOpenRoads();
  const previousAssignments=JSON.stringify([...assignments]);
  const ids=new Set(projection.projects.map(item=>item.conversationId));for(const id of assignments.keys())if(!ids.has(id))assignments.delete(id);
  const used=new Set(assignments.values());for(const project of [...projection.projects].sort((a,b)=>a.seed-b.seed||a.conversationId.localeCompare(b.conversationId))){if(assignments.has(project.conversationId))continue;let index=0;while(used.has(index))index++;assignments.set(project.conversationId,index);used.add(index);}
  const nextAssignments=JSON.stringify([...assignments]);if(nextAssignments!==previousAssignments)try{mapStorage.setItem(layoutKey,nextAssignments);}catch{}
  population.textContent=String(projection.stats.population);projectCount.textContent=String(projection.stats.projects);finished.textContent=String(projection.stats.stages.complete||0);
  root.dataset.population=String(projection.stats.population);root.dataset.projectCount=String(projection.stats.projects);
  directorySummary.textContent=worldText("村の名簿 · {count}人", {count:projection.residents.length});updateEmptyNotice();
  district=clamp(district,0,districtCount()-1);syncDistrict();renderDirectory();renderActivities();if(detail.open)refreshDetail();if(!speech.hidden){const person=projection.residents.find(person=>person.conversationId===speechId);if(person)renderSpeaker(person);}const heldId=encounter?.conversationId||speechId;if(heldId&&!projection.residents.some(item=>item.conversationId===heldId))closeSpeech(false);
 }
 function updateEmptyNotice(){
  const hasPeople=projection.residents.length>0||activities.allSquads.some(squad=>squad.members.length>0);
  empty.hidden=Boolean(squareOrigin)||invitationDismissed||hasPeople||camera.x<0||camera.x>1000||camera.y<0||camera.y>640;
 }
 function districtCount(){return Math.max(1,semanticLayout?.neighborhoods.length||1);}
 function syncDistrict(){
  rail.setContext(railContext());
  projectSlots=(semanticLayout?.projects||[]).map(item=>({...item,...projection.projects.find(p=>p.conversationId===item.conversationId),x:item.x,y:item.y}));
  refreshResidentPatrols();
  contextKey='';
  restoreHeroView();
  if(savedControl&&isVillageReady()){
   const {id,pose}=savedControl;savedControl=null;
   const target=villageControlTarget(activities,id,projection.residents,{retain:true});
   if(target&&pose?.point&&Number.isFinite(pose.point.x)&&Number.isFinite(pose.point.y)&&Array.isArray(pose.members)&&pose.members.length&&pose.members.length<=8&&pose.members.every(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y))){
    parkedPoses.set(id,{point:pose.point,members:pose.members,heading:Number.isFinite(pose.heading)?pose.heading:0});
   }
   if(!target||!switchParty(id,target))showControlFallback();
   else{
    const restoredCamera=readVillageView({camera:pose?.camera}).camera;
    if(restoredCamera){camera={x:restoredCamera.x,y:restoredCamera.y};zoom=restoredCamera.zoom;}
   }
  }
  refreshNearbyResidents();
  root.dataset.district=String(district+1);root.dataset.renderedResidents=String(shownResidents.length);canvas.dataset.renderedResidents=String(shownResidents.length);
  districtLabel.textContent=worldText("集落 {current} / {total}", {current:district+1,total:districtCount()});previous.disabled=district===0;next.disabled=district>=districtCount()-1;
  populationNote.textContent=projection.residents.length>RESIDENT_LIMIT?worldText("この景色には{count}人。全{total}人の会話は、村の名簿で探せます。", {count:shownResidents.length,total:projection.residents.length}):projection.projects.length?worldText('ソフトづくりの会話ごとに1棟。建物を選ぶと、元の会話と進み具合が分かります。'):worldText('ソフトづくりの会話が増えると、この村に建設現場が生まれます。');
  populationNote.classList.toggle('village-cap-note',projection.residents.length>RESIDENT_LIMIT);
  const focused=sites.contains(document.activeElement)?document.activeElement.dataset.villageProject:null;
  sites.replaceChildren(...projectSlots.map(project=>{
   const owner=chatCache.get(project.conversationId)?.chat;
   const work=hasWork(owner)?{activityId:owner.activity?.id}:null;
   const control=button('',undefined,event=>{
    if(event.detail && document.elementsFromPoint){
     const atPoint=document.elementsFromPoint(event.clientX,event.clientY).filter(node=>node.classList.contains('village-building'));
     if(showConversationCluster(atPoint.map(node=>node.dataset.villageProject)))return;
    }
    openResident(project.conversationId,work);
   },'village-building');control.dataset.villageProject=project.conversationId;control.dataset.stage=project.stage;control.setAttribute('aria-label',project.title+' · '+project.stageLabel+worldText(' · 会話と建物を確認'));control.title=project.title;control.onfocus=()=>{if(control.matches(':focus-visible'))centerResident(project.conversationId);};const tag=make('span',shortLabels[project.stage],'village-building-tag');
    if(work){
     control.dataset.hasWork='true';
     tag.textContent=worldText('成果物を開く');
     control.title=[owner.characterName||project.title,project.stageLabel,tag.textContent].join(' · ');
     control.setAttribute('aria-label',control.title);
     control.setAttribute('aria-haspopup','dialog');
    }tag.setAttribute('aria-hidden','true');control.append(tag);return control;}));overlaySignature='';
  if(focused)Array.from(sites.children).find(item=>item.dataset.villageProject===focused)?.focus({preventScroll:true});
  syncVisitedSite();syncQuestSites();draw();syncAnimation();
 }
 function refreshNearbyResidents(){
  const partyIds=new Set([...(activities.protagonist?.members||[]),...visibleSquads().flatMap(squad=>squad.members)].map(member=>member.conversationId));
  if(controlledResidentId(controlledSquadId))partyIds.add(controlledParty.leaderId);
  const held=(visit?.phase!=='interrupted'&&visit?.id)||encounter?.conversationId||speechId||selected;
  shownResidents=projection.residents.filter(item=>!partyIds.has(item.conversationId)&&semanticLayout?.homes.has(item.conversationId)).sort((a,b)=>{
   if(a.conversationId===held)return -1;if(b.conversationId===held)return 1;
   const left=semanticLayout.homes.get(a.conversationId),right=semanticLayout.homes.get(b.conversationId);
   return Math.hypot(left.x-camera.x,left.y-camera.y)-Math.hypot(right.x-camera.x,right.y-camera.y)||a.seed-b.seed;
  }).slice(0,RESIDENT_LIMIT);
  residentCameraCell=Math.floor(camera.x/320)+':'+Math.floor(camera.y/320);
 }
 function changeDistrict(value){cancelTravel();closeSpeech(false);district=clamp(value,0,districtCount()-1);const place=semanticLayout?.neighborhoods[district];if(place){camera={x:place.x,y:place.y};zoom=Math.max(zoom,1);automaticZoom=false;}syncDistrict();queueViewSave();}
 function focusHandoff(a,b){
  interruptVisit();
  const {width,height}=dimensions,baseScale=Math.min(width/WORLD.width,height/WORLD.height);
  const scale=Math.min(width*.6/Math.max(100,Math.abs(b.x-a.x)),height*.5/Math.max(100,Math.abs(b.y-a.y)));
  zoom=clamp(scale/baseScale,villageOverviewCamera(width,height).zoom,2.5);
  camera={x:(a.x+b.x)/2,y:(a.y+b.y)/2};automaticZoom=false;
  if(travel)travel.follow=false;
  draw();queueViewSave();
 }
 function centerResident(id){
  if(visit?.id===id&&visit.phase==='arrived'&&landingSite(id))return;
  cancelTravel();
  const resident=projection.residents.find(item=>item.conversationId===id);if(!resident)return;
  if(id!==controlledParty?.leaderId&&!shownResidents.some(item=>item.conversationId===id)){shownResidents=shownResidents.slice(0,RESIDENT_LIMIT-1).concat(resident);}
  const project=projectSlots.find(item=>item.conversationId===id),point=encounter?.conversationId===id?encounter.person:project?{x:project.x,y:project.y-35}:residentPosition(resident);
  const focused=villageResidentCamera(dimensions.width,dimensions.height,point,zoom);
  camera={x:focused.x,y:focused.y};zoom=focused.zoom;automaticZoom=false;draw();queueViewSave();
 }
 // During a visit the map hides unrelated controls. Keep the destination's
 // building reachable and frame the actual door for a completed work order.
 function landingSite(id){
  const chat=chatCache.get(id)?.chat;
  return hasWork(chat)
   ?projectSlots.find(project=>project.conversationId===id):null;
 }
 function syncVisitedSite(){
  for(const control of Array.from(sites.children)){
   if(visit&&control.dataset.villageProject===visit.id)control.dataset.visitSite='true';
   else delete control.dataset.visitSite;
  }
 }
 function visitPosition(id){
  if(!chatCache.has(id))return null;
  const member=heroScene?.members.find(person=>person.conversationId===id)
   ||squadScenes.flatMap(squad=>squad.members).find(person=>person.conversationId===id);
  if(member)return member;
  const resident=chatCache.get(id)?.value.residents[0];
  return resident&&residentPatrols.has(id)?residentPosition(resident):null;
 }
 function restoreVisit(reason){
  if(!visit)return;
  const {origin,auto}=visit;visit=null;camera={x:origin.x,y:origin.y};zoom=origin.zoom;automaticZoom=auto;
  visitMarker.hidden=true;delete root.dataset.visitResident;delete root.dataset.visitPhase;delete root.dataset.visitDirection;
  onResidentVisitChange?.(null,reason);
 }
 function updateOpenRoads(){
  const ids=construction.view().completedRoadIds;
  if(!semanticLayout||ids===completedRoadIds)return;
  completedRoadIds=ids;
  openRoads=semanticLayout.roads.filter(road=>ids.has(road.id));
  roadSigns=conversationRoadSigns(openRoads,id=>chatCache.get(id)?.transit);
  contextKey='';
 }
 function leaveWorksite(restore=false){
  if(!worksite)return;
  if(restore){camera={x:worksite.origin.x,y:worksite.origin.y};zoom=worksite.origin.zoom;automaticZoom=worksite.automatic;}
  worksite=null;delete root.dataset.worksiteFocused;
 }
 function toggleRoadworks(){
  if(worksite)leaveWorksite(true);
  else{
   const view=construction.view(),target=view.active||view.lastCompleted;
   if(!target)return;
   leaveSquare(true);
   worksite={id:target.roadId,target,origin:{...camera,zoom},automatic:automaticZoom};
   automaticZoom=false;root.dataset.worksiteFocused='true';
   const pose=villageResidentCamera(dimensions.width,dimensions.height,target.position,1.5);
   camera={x:pose.x,y:pose.y};zoom=pose.zoom;
  }
  draw();
 }
 function advanceConstruction(delta){
  if(!construction.view().active)return;
  constructionMs+=delta;
  if(constructionMs<200)return;
  const step=constructionMs;constructionMs=0;
  if(!construction.advance(step))return;
  checkpointMs+=step;
  if(checkpointMs>=4000||!construction.view().active){checkpointMs=0;saveView();}
 }
 function leaveSquare(restore=false){
  if(!squareOrigin)return;
  if(restore){camera={x:squareOrigin.camera.x,y:squareOrigin.camera.y};zoom=squareOrigin.camera.zoom;automaticZoom=squareOrigin.automatic;}
  squareOrigin=null;delete root.dataset.squareFocused;
 }
 function toggleSquare(){
  leaveWorksite(true);
  if(squareOrigin)leaveSquare(true);
  else{
   squareOrigin={camera:{...camera,zoom},automatic:automaticZoom};automaticZoom=false;
   const pose=villageResidentCamera(dimensions.width,dimensions.height,square,1.5);
   camera={x:pose.x,y:pose.y};zoom=pose.zoom;root.dataset.squareFocused='true';
  }
  draw();
 }
 function interruptVisit(){
  leaveWorksite();leaveSquare();
  if(!visit||visit.phase==='interrupted')return;
  visit.flight=null;visit.phase='interrupted';visitMarker.hidden=true;root.dataset.visitPhase='interrupted';
  onResidentVisitChange?.({id:visit.id,phase:'interrupted'});
 }
 function startVisitFlight(returning){
  visit.phase=returning?'returning':'visiting';
  visit.flight={from:{...camera,zoom},ms:0};
  root.dataset.visitResident=visit.id;root.dataset.visitDirection=returning?'return':'outbound';
  root.dataset.visitPhase='ascent';visitMarker.hidden=true;
  automaticZoom=false;if(travel)travel.follow=false;
  onResidentVisitChange?.({id:visit.id,phase:visit.phase});
  draw();syncAnimation();
 }
 function visitResident(id){
  if(!id||!visible||disposed)return false;
  updateProjection(false,id);
  if(!visitPosition(id)||!dimensions.width||!dimensions.height)return false;
  leaveWorksite(true);leaveSquare(true);
  const origin=visit?.origin||{...camera,zoom},auto=visit?.auto??automaticZoom;
  visit={id,origin,auto,phase:'visiting',flight:null};
  refreshNearbyResidents();startVisitFlight(false);return true;
 }
 function returnFromResidentVisit(){
  if(!visit||!visible||disposed)return false;
  if(visit.phase!=='returning')startVisitFlight(true);
  return true;
 }
 function updateVisitCamera(){
  if(!visit)return;
  if(visit.phase==='interrupted'){if(!chatCache.has(visit.id))restoreVisit('missing');return;}
  const returning=visit.phase==='returning',point=returning?visit.origin:visitPosition(visit.id);
  if(!point){restoreVisit('missing');return;}
  const {width,height}=dimensions,baseScale=Math.min(width/WORLD.width,height/WORLD.height);
  const site=!returning&&landingSite(visit.id);
  const focus=site?{x:site.x,y:site.y-24}:point;
  const to=returning?visit.origin:villageResidentCamera(width,height,focus,Math.max(visit.origin.zoom,1.5));
  const flight=visit.flight;
  if(flight&&motionEnabled()&&flight.ms<1050){
   const pose=mapFlightPose(flight.from,to,flight.ms/1050,{width,height,baseScale});
   camera={x:pose.x,y:pose.y};zoom=pose.zoom;root.dataset.visitPhase=pose.phase;return;
  }
  if(returning){restoreVisit('return');queueViewSave();return;}
  camera={x:to.x,y:to.y};zoom=to.zoom;
  if(flight){
   syncVisitedSite();
   visit.flight=null;visit.phase='arrived';root.dataset.visitPhase='arrived';
   onResidentVisitChange?.({id:visit.id,phase:'arrived'});
  }
 }
 function positionVisitMarker(){
  const phase=root.dataset.visitPhase,show=visit&&root.dataset.visitDirection==='outbound'&&(phase==='descent'||phase==='arrived');
  const target=show&&!landingSite(visit.id)&&latestScene.people.find(person=>person.conversationId===visit.id);
  visitMarker.hidden=!target;
  if(!target)return;
  const name=target.name||chatCache.get(visit.id)?.chat?.characterName;
  if(visitMarker.textContent!==name)visitMarker.textContent=name;
  const targetY=transform.y+target.y*transform.scale;
  // Large type and wrapped names can reach the return bar even on a tall map.
  const barBottom=(visitBar?.offsetTop||0)+(visitBar?.offsetHeight||0);
  const spaceAbove=targetY-32-barBottom; // 32px gap above the resident sprite.
  visitMarker.dataset.placement=dimensions.height<320||visitMarker.offsetHeight>spaceAbove?'below':'above';
  visitMarker.style.left=(transform.x+target.x*transform.scale)+'px';
  visitMarker.style.top=targetY+'px';
  visitMarker.dataset.worldX=String(target.x);visitMarker.dataset.worldY=String(target.y);
 }
 function inspectionSquads(){return [...(activities.protagonist&&!activities.protagonist.activityId?[activities.protagonist]:[]),...activities.allSquads];}
 function selectedSquad(){return activities.allSquads.find(item=>item.id===selectedSquadId)||(selectedSquadId==='protagonist'?activities.protagonist:null);}
 function visibleSquads(){
  const pinned=activities.allSquads.filter(squad=>squad.id===selectedSquadId||squad.id===controlledSquadId);
  if(pinned.every(squad=>activities.squads.includes(squad)))return activities.squads;
  const others=activities.squads.filter(squad=>!pinned.includes(squad));
  return [...others.slice(0,Math.max(0,activities.squads.length-pinned.length)),...pinned];
 }
 function homeParty(source=activities){return source.protagonist?.leaderId&&!source.protagonist.activityId?source.protagonist:soloParty;}
 function getControlledSquadId(){return visible?controlledSquadId:chatViewParty()?.id||homeSquadId;}
 function getControlledParty(){
  if(!visible)return chatViewParty()||soloParty;
  return controlledSquadId===homeSquadId?homeParty():controlledParty;
 }
 function getRecordIdentity(id){
  const resident=projection.residents.find(item=>item.conversationId===id);
  if(resident)return resident;
  if(!id||![activities.protagonist,...activities.allSquads].some(squad=>squad?.members.some(person=>person.conversationId===id)))return null;
  return villageChatIdentity(getChats().find(chat=>chat.id===id));
 }
 function getEquipmentOwners(){
  const party=getState()?.party?.party,partyIds=new Set((party?.members||[]).map(member=>member.conversationId));
  const settings=new Map(overrides().map(value=>[value.conversationId,value]));
  const owners=new Map();
  for(const chat of getChats()){
   if(typeof chat.characterName!=='string'||!chat.characterName.trim())continue;
   const resident=villageResidentIdentity(chat,settings.get(chat.id))||(partyIds.has(chat.id)&&villageChatIdentity(chat));
   if(resident)owners.set(chat.id,resident);
  }
  return owners;
 }
 function getResidentIdentity(id){
  if(!id)return null;
  const chat=getChats().find(item=>item.id===id);
  if(!chat)return null;
  const override=overrides().findLast(item=>item?.conversationId===id);
  return villageResidentIdentity(chat,override);
 }
 // The village is not rendered while a full-screen conversation is active.
 // Read the current formation there, even if this session never opened the map.
 let chatActivityInputs=[],chatActivities=null;
 function chatViewParty(){
  if(!isVillageReady())return null;
  const state=getState()||{},chats=getChats();
  // A chat can boot before the map has laid out the saved party. Its identity
  // must come from the current roster; leave its saved position for the map.
  const squadId=savedControl?.id||controlledSquadId;
  if(squadId===homeSquadId&&!state.party?.party?.leaderId)return null;
  const inputs=[chats,chats.length,state.party?.party,state.party?.quest,state.boardDispatch,...(state.todos?.items||[])];
  if(!chatActivities||inputs.length!==chatActivityInputs.length||inputs.some((value,i)=>value!==chatActivityInputs[i])){
   chatActivityInputs=inputs;chatActivities=projectVillageActivities(state,chats);
  }
  if(squadId===homeSquadId)return homeParty(chatActivities);
  const id=controlledResidentId(squadId),resident=getResidentIdentity(id);
  const chat=resident&&chats.find(item=>item.id===id);
  const retain=chat&&!chat.project&&!chat.activity?.schedule;
  const held=resident?[{...resident,activity:['starting','running','stopping'].includes(chat.status)?'working':'resting'}]:[];
  const party=villageControlTarget(chatActivities,squadId,held,{retain});
  return party||homeParty(chatActivities);
 }
 function getControlledResident({forChat=false}={}){
  const party=visible&&!forChat?getControlledParty():chatViewParty();
  if(!party?.leaderId)return null;
  return villageChatIdentity(getChats().find(chat=>chat.id===party.leaderId));
 }
 function renderControlledResident(){
  const resident=getControlledResident(),id=resident?.conversationId||'';
  if(controller.dataset.conversationId!==id){
   controller.dataset.conversationId=id;
   controllerFace.replaceChildren(id?characterPortrait(id,'village-identity-portrait'):characterIcon('hero','village-identity-portrait'));
  }
  controllerName.textContent=resident?.name||worldText('あなた');
  controllerName.title=controllerName.textContent;
  controller.disabled=!getRecordIdentity(id);
  controller.setAttribute('aria-label',worldText('{name}の住民の記録を開く',{name:controllerName.textContent}));
 }
 function squadSceneFor(id){return heroScene?.id===id?heroScene:squadScenes.find(squad=>squad.id===id);}
 function orderedMembers(squad){return [...squad.members].sort((a,b)=>Number(Boolean(b.isLeader))-Number(Boolean(a.isLeader)));}
 function currentPose(){
  const members=travel?.engine.members||arrivalMembers||heroScene?.members||[heroPoint];
  return {point:{...heroPoint},camera:visit?.origin||{...camera,zoom},heading:leaderHeading,members:members.slice(0,8).map(({x,y})=>({x,y}))};
 }
 function nearestOpenGround(origin,walkable){
  if(walkable(origin))return origin;
  for(let radius=12;radius<=144;radius+=12){
   for(let turn=0;turn<8;turn++){
    const angle=turn*Math.PI/4,point={x:origin.x+Math.cos(angle)*radius,y:origin.y+Math.sin(angle)*radius};
    if(walkable(point))return point;
   }
  }
  return null;
 }
 function switchParty(id,target){
  let pose=parkedPoses.get(id);
  if(!pose&&controlledResidentId(id)){
   const resident=projection.residents.find(person=>person.conversationId===target?.leaderId);
   if(!resident)return false;
   const member=[heroScene,...squadScenes].filter(Boolean).flatMap(squad=>squad.members).find(person=>person.conversationId===resident.conversationId);
   const point=encounter?.conversationId===resident.conversationId?encounter.person:member||residentPosition(resident);
   pose={point,heading:point.heading||0,members:[point]};
  }else if(!pose){
   const scene=squadSceneFor(id)||(target?campScenes([target])[0]:null),leader=scene?.members.find(member=>member.isLeader)||scene?.members[0];
   if(leader)pose={point:leader,heading:leader.heading||0,members:orderedMembers(scene)};
  }
  if(!pose)return false;
  const terrain=movementTerrain(),obstacles=movementObstacles();
  const walkable=point=>islandRouteWalkable([point,point],terrain.island,{...terrain,obstacles});
  // Quest markers can sit on a workshop footprint. Start the party at the nearest open ground.
  let start=nearestOpenGround(pose.point,walkable);
  if(!start){if(id!==homeSquadId)return false;start={x:490,y:430};}
  if(!controlledResidentId(controlledSquadId))parkedPoses.set(controlledSquadId,currentPose());
  endEncounter({redraw:false});cancelTravel();
  controlledParty=target;controlledSquadId=id;root.dataset.controlledSquad=id;parkedPoses.delete(id);
  heroPoint={x:start.x,y:start.y};heroGoal={...heroPoint};leaderHeading=pose.heading;leaderPrevious={...heroPoint};
  arrivalMembers=pose.members.map(point=>walkable(point)?{x:point.x,y:point.y}:{...heroPoint});arrivalMembers[0]={...heroPoint};
  heroTrail=arrivalMembers.slice().reverse();heroLastTime=elapsed;heroScene=null;
  delete root.dataset.heroGoalX;delete root.dataset.heroGoalY;
  automaticZoom=false;zoom=Math.max(.8,zoom);camera=travelCamera(heroPoint);world3D?.setMode('leader');
  peekSignature='';queueViewSave();return true;
 }
 function showControlFallback(){
  setWorldLabel(controlNotice,'前回の隊は今は操作できないため、自分の隊に戻りました。');
  controlNotice.hidden=false;saveView();
 }
 function retainControl(){
  if(controlledSquadId===homeSquadId)return true;
  const id=controlledSquadId;
  // A click can arrive before the next scheduled state refresh.
  updateProjection(true);
  return id===controlledSquadId;
 }
 function setControlledSquad(id){
  if(disposed||!visible)return false;
  updateProjection(true);
  return takeControl(id,villageControlTarget(activities,id,projection.residents));
 }
 function takeControl(id,target){
  if(id!==homeSquadId&&!target)return false;
  if(id===controlledSquadId)return true;
  if(!switchParty(id,target))return false;
  controlNotice.hidden=true;saveView();syncDistrict();renderQuestPeek();renderDirectory();return true;
 }
 function renderSpeaker(resident){
  if(speaker.dataset.conversationId!==resident.conversationId){
   speaker.dataset.conversationId=resident.conversationId;
   speakerFace.replaceChildren(characterPortrait(resident.conversationId,'village-identity-portrait'));
  }
  speechName.textContent=resident.name;
  updateSwitchButton(speechSwitch,resident);
 }
 function updateSwitchButton(control,resident){
  if(!resident){control.disabled=true;return;}
  const active=getControlledParty()?.leaderId===resident.conversationId;
  const unavailable=!active&&!residentControlTarget(activities,resident.conversationId,projection.residents);
  control.disabled=active||unavailable;
  let label='乗り移って会話を開く',description='{name}に乗り移って会話を開く';
  if(active){label='操作中';description='{name}を操作中';}
  if(unavailable){label='作業中';description='{name}は作業中です。住民の記録は確認できます。';}
  control.textContent=worldText(label);control.title=worldText(description,{name:resident.name});control.setAttribute('aria-label',control.title);
 }
 function switchResident(id){
  if(!id||!visible||disposed)return;
  updateProjection(true);
  const target=residentControlTarget(activities,id,projection.residents);
  if(!target||!takeControl(target.id,target)){
   const resident=projection.residents.find(person=>person.conversationId===id);
   const message=resident&&!target?worldText('{name}は作業中です。住民の記録は確認できます。',{name:resident.name}):worldText('この村人には今は乗り移れません。');
   if(detail.open){feedback.hidden=false;feedback.textContent=message;}
   else if(directory.open)directoryCount.textContent=message;
   else if(!speech.hidden)speechWork.textContent=message;
   return;
  }
  closeSpeech(false);
  if(!questPeek.hidden)closeQuestPeek(false);
  directory.open=false;questDrawer.hidden=true;questButton.setAttribute('aria-expanded','false');
  if(detail.open)detail.close();
  onOpenChat?.(id);
 }
 function closeQuestPeek(focus=true){reviewedIdea=null;ideaFeedback='';questPeek.hidden=true;selectedSquadId=null;peekSignature='';delete root.dataset.selectedSquad;syncDistrict();if(focus&&visible)canvas.focus({preventScroll:true});}
 function locateSquad(){
  cancelTravel();const squad=selectedSquad();if(!squad)return;
  updateSquadScenes();const scene=squadSceneFor(selectedSquadId);if(!scene)return;
  const scale=transform.scale||1,small=dimensions.width<600;
  const desiredX=small?dimensions.width/2:Math.max(120,(dimensions.width-questPeek.offsetWidth-36)/2),desiredY=small?Math.max(155,Math.min(200,dimensions.height*.3)):dimensions.height*.47;
  camera={x:scene.x+(dimensions.width/2-desiredX)/scale,y:scene.y+(dimensions.height/2-desiredY)/scale};draw();
 }
 function selectSquad(id,{focus=true,idea=null}={}){
  if(id===controlledSquadId&&controlledResidentId(id)){if(retainControl())openResident(controlledParty.leaderId);return;}
  reviewedIdea=idea;ideaFeedback='';
  cancelTravel();if(id==='protagonist'&&activities.protagonist?.activityId)id=activities.protagonist.activityId;
  const squad=activities.allSquads.find(item=>item.id===id)||(id==='protagonist'?activities.protagonist:null);if(!squad)return;
  closeSpeech(false);directory.open=false;questDrawer.hidden=true;questButton.setAttribute('aria-expanded','false');selectedSquadId=id;root.dataset.selectedSquad=id;peekSignature='';questMore.open=false;questPeek.hidden=false;
  syncDistrict();renderQuestPeek();locateSquad();if(focus)questPeekClose.focus({preventScroll:true});
 }
 function openSquadRecord(id){
  if(!visible||disposed)return;
  updateProjection(true);
  if(activities.allSquads.some(squad=>squad.id===id)){selectSquad(id);return;}
  if(questDrawer.hidden)questButton.click();
  else questClose.focus();
 }
 function cycleSquad(direction){const groups=inspectionSquads(),index=groups.findIndex(item=>item.id===selectedSquadId);if(groups.length)selectSquad(groups[(Math.max(0,index)+direction+groups.length)%groups.length].id,{focus:false});}
 function renderIdea(){
  const invite=reviewedIdea;
  ideaCard.hidden=!invite||questPeek.hidden||selectedSquadId!=='todo:'+invite.id;
  if(ideaCard.hidden)return;
  const current=invitations.get(selectedSquadId);
  const stale=current?.version!==invite.version;
  const blocked=stale?worldText('依頼の状態が変わりました。'):initiative?.blocked?.()||'';
  const accepted=dismissedIdeas.has(invite.dismissal);
  ideaQuote.hidden=ideaStart.hidden=ideaDismiss.hidden=accepted;
  ideaQuote.textContent=worldText("{name}「この依頼、一緒にやってみない？」", {name:invite.speaker});
  ideaStart.disabled=Boolean(pendingIdea||blocked||accepted);
  ideaDismiss.disabled=Boolean(pendingIdea);
  ideaHint.textContent=ideaFeedback||(pendingIdea?worldText('依頼を渡しています…'):blocked);
  ideaHint.hidden=!ideaHint.textContent;
 }
 async function startIdea(){
  if(!visible||!initiative||!reviewedIdea||pendingIdea||ideaCard.hidden)return;
  const invite=reviewedIdea;
  updateProjection(true);renderIdea();
  if(ideaStart.disabled)return;
  pendingIdea=invite.version;ideaFeedback='';renderIdea();
  try{
   await initiative.start(invite);
   dismissedIdeas.add(invite.dismissal);saveView();
   if(reviewedIdea===invite){
    ideaFeedback=worldText("{name}に依頼を渡しました。", {name:invite.speaker});
    if(document.activeElement===ideaStart)questPeekClose.focus({preventScroll:true});
   }
  }catch(error){if(reviewedIdea===invite)ideaFeedback=error.message;}
  finally{pendingIdea=null;updateProjection(true);syncQuestSites();renderIdea();draw();}
 }
 function renderQuestPeek(){
  if(questPeek.hidden)return;
  teamChat.render();renderIdea();
  if(selectedSquadId==='protagonist'&&activities.protagonist?.activityId){selectedSquadId=activities.protagonist.activityId;root.dataset.selectedSquad=selectedSquadId;draw();}
  const squad=selectedSquad();if(!squad){closeQuestPeek();return;}
  questPrevious.disabled=questNext.disabled=inspectionSquads().length<2;
  const controlled=squad.id===getControlledSquadId(),movable=squad.id===homeSquadId||Boolean(villageControlTarget(activities,squad.id));
  questControl.disabled=controlled||!movable;
  questControl.textContent=controlled?worldText('操作中'):squad.id==='protagonist'?worldText('自分の隊に戻る'):worldText('この隊を操作');
  questControlNote.hidden=controlled||movable;
  if(!questControlNote.hidden)questControlNote.textContent=squad.members?.some(member=>member.conversationId===squad.leaderId)?worldText('この隊は現在の作業状態では移動できません。'):worldText('移動できるリーダーがいません。');
  const key=JSON.stringify(squad);if(key===peekSignature)return;peekSignature=key;
  const info=squad.details||{},current=info.current,steps=info.steps||[],progress=info.progress,idle=squad.id==='protagonist';
  questPeek.dataset.questId=squad.id;questPeek.dataset.live=String(Boolean(info.live));questPartyName.textContent=squad.partyName||squad.name||worldText('依頼のパーティ');questPartyName.title=questPartyName.textContent;
  questPeekTitle.textContent=idle?worldText('次の冒険へ'):squad.title;questPeekTitle.title=questPeekTitle.textContent;questPeekStatus.textContent=squad.statusLabel+(squad.provisional?worldText(' · 保存した編成で待機'):'');questPeekStatus.dataset.status=squad.status;
  questCurrent.textContent=current?worldText("{name} · {role}を担当中", {name:current.name,role:current.role}):idle?worldText('仲間と村を歩いています'):squad.status==='completed'?worldText('作業を終えて帰還しました'):squad.status==='paused'?worldText('作業を中断しています'):squad.status==='waiting'?worldText('この依頼の開始を待っています'):squad.status==='uncertain'?worldText('保存された記録を確認できます'):squad.status==='gathering'?worldText('依頼に向けて仲間が集合しています'):squad.status==='cancelled'?worldText('この依頼は終了しています'):squad.status==='running'?worldText('依頼を進めています'):worldText('作業の状態を確認できます');
  questProgress.hidden=!progress;questProgress.textContent=progress?worldText("工程 {done} / {total} 完了", {done:progress.completed,total:progress.total}):'';
  questTask.textContent=info.description|| (idle?worldText('酒場で仲間を編成し、お城や依頼ノートから仕事を受けられます。'):'');questTask.hidden=!questTask.textContent;
  questResult.textContent=info.error?worldText('確認が必要です: ')+info.error:info.summary?worldText('成果: ')+info.summary:'';questResult.hidden=!questResult.textContent;questResult.dataset.error=String(Boolean(info.error));
  questNote.textContent=info.note||'';questNote.hidden=!questNote.textContent;
  questCriteria.textContent=info.criteria?worldText('達成条件: ')+info.criteria:'';questCriteria.hidden=!questCriteria.textContent;questArtifact.textContent=info.artifact?worldText('残す成果: ')+info.artifact:'';questArtifact.hidden=!questArtifact.textContent;
  const focused=questPeekMembers.contains(document.activeElement)?document.activeElement.dataset.villageMember:null;
  const stepLabels={pending:worldText('これから'),running:worldText('担当中'),completed:worldText('完了'),interrupted:worldText('中断'),failed:worldText('失敗'),blocked:worldText('確認待ち'),uncertain:worldText('記録の確認待ち'),paused:worldText('中断')};
  questPeekMembers.replaceChildren(...squad.members.map(member=>{const step=steps.find(item=>item.conversationId===member.conversationId),status=step?.status||'unknown';const row=button('',undefined,()=>{closeQuestPeek(false);onOpenChat?.(member.conversationId);},'village-quest-member');row.dataset.villageMember=member.conversationId;row.dataset.status=status;row.setAttribute('aria-label',worldText("{name}の会話を開く", {name:member.name}));row.append(make('strong',member.name),make('span',step?.role||member.roleLabel||member.role),make('small',stepLabels[status]||worldText('会話を見る →')));return row;}));
  if(focused)Array.from(questPeekMembers.children).find(item=>item.dataset.villageMember===focused)?.focus({preventScroll:true});
  const conversationId=current?.conversationId||squad.targetConversationId;questChat.dataset.conversationId=conversationId||'';questChat.hidden=!conversationId;questChat.textContent=current?worldText('担当の会話'):worldText('関連する会話');
  questOpen.textContent=idle?worldText('酒場で編成を見る'):worldText('依頼の詳細');
 }
 function renderActivities(){
  const stats=activities.stats;questSummary.textContent=stats.total?worldText("{total}件の依頼 · 進行中 {active}隊 · 待機 {waiting}隊 · 帰還 {returned}隊", {total:stats.total,active:stats.running,waiting:stats.waiting,returned:stats.returned}):worldText('まだ依頼の記録はありません。酒場で仲間を編成できます。');
  questButton.setAttribute('aria-label',worldText("依頼とパーティを見る · {total}件", {total:stats.total||0}));root.dataset.questCount=String(stats.total||0);
  questList.replaceChildren(...inspectionSquads().map(squad=>{const row=button('',undefined,()=>selectSquad(squad.id),'village-quest-row');row.dataset.villageQuestRow=squad.id;row.dataset.status=squad.status;row.append(make('strong',squad.partyName||squad.name||worldText('依頼のパーティ')),make('span',squad.title||worldText('次の冒険を待っています')),make('small',squad.statusLabel+(squad.details?.current?worldText(" · {role}を担当中", {role:squad.details.current.role}):'')));return row;}));renderQuestPeek();
 }
 const partyChooser=make('dialog',undefined,'village-detail village-party-chooser');partyChooser.id='village-party-chooser';
 const chooserTitle=make('h2',worldBinding('ここにいる隊を選ぶ'));chooserTitle.id='village-party-chooser-title';
 partyChooser.setAttribute('aria-labelledby',chooserTitle.id);
 const chooserList=make('div',undefined,'village-chooser-list');
 const chooserClose=button('',worldBinding('閉じる'),()=>partyChooser.close());
 partyChooser.append(chooserTitle,chooserList,chooserClose);document.body.append(partyChooser);
 function pickSquadMarker(event,id){
  // Keyboard activation identifies a specific named control.
  if(!event?.detail){selectSquad(id);return;}
  const underPointer=node=>{
   const rect=node.getBoundingClientRect();
   return event.clientX>=rect.left&&event.clientX<=rect.right&&event.clientY>=rect.top&&event.clientY<=rect.bottom;
  };
  const flags=Array.from(questSites.children).filter(node=>node.dataset.villageQuest&&!node.hidden);
  const labels=flags.filter(flag=>{const label=flag.firstElementChild;return label&&getComputedStyle(label).opacity!=='0'&&underPointer(label);});
  const targets=labels.length?labels:flags.filter(underPointer);
  if(targets.length<2){selectSquad(targets[0]?.dataset.villageQuest||id);return;}
  chooserList.replaceChildren(...targets.map(flag=>button('',flag.title,()=>{
   partyChooser.close();selectSquad(flag.dataset.villageQuest);
  })));
  partyChooser.showModal();chooserList.firstElementChild?.focus();
 }
 function syncQuestSites(){
  const groups=[...visibleSquads(),...(activities.protagonist&&!activities.protagonist.activityId?[activities.protagonist]:[])];
  if(controlledResidentId(controlledSquadId)&&controlledParty)groups.push(controlledParty);
  renderControlledResident();
  returnHome.hidden=getControlledSquadId()==='protagonist';
  questSites.replaceChildren(...groups.flatMap(squad=>{
   const control=button('',undefined,event=>pickSquadMarker(event,squad.id),'village-quest-flag');
   const controlled=squad.id===getControlledSquadId(),home=squad.id==='protagonist';
   const status=home?worldText('自分の隊'):squad.statusLabel||worldText('村人');
   const label=controlled?(home?worldText('操作中'):worldText('操作中 · ')+status):status;
   control.dataset.villageQuest=squad.id;control.dataset.status=squad.status;control.dataset.motion=squad.motion;control.dataset.controlled=String(controlled);
   control.title=[squad.partyName||squad.name,squad.title,label].filter(Boolean).join(' · ');
   control.setAttribute('aria-label',control.title);control.append(make('span',label));
   control.onfocus=()=>{if(control.matches(':focus-visible')){const scene=squadSceneFor(squad.id);if(scene){camera={x:scene.x,y:scene.y};draw();}}};
   const invite=invitations.get(squad.id);
   if(!invite||dismissedIdeas.has(invite.dismissal))return [control];
   const idea=button('',undefined,()=>{selectSquad(squad.id,{focus:false,idea:invite});(ideaStart.disabled?ideaDismiss:ideaStart).focus({preventScroll:true});},'village-resident-idea');
   idea.dataset.villageIdea=squad.id;idea.dataset.speaker=invite.leaderId;
   idea.title=worldText("{name}の提案「{title}」", {name:invite.speaker,title:invite.title});idea.setAttribute('aria-label',idea.title);
   const mark=make('b','!');mark.setAttribute('aria-hidden','true');
   idea.append(mark,make('small',worldBinding('ちょっと、相談していい？')));
   idea.onfocus=control.onfocus;
   return [control,idea];
  }));
 }
 function openDirectory(){
  closeQuestPeek(false);directory.open=true;questDrawer.hidden=true;search.focus();
 }
 function renderDirectory(){
  const query=normalized(search.value),matches=projection.residents.filter(item=>!query||normalized(item.name+' '+item.title).includes(query));
  const focused=residentList.contains(document.activeElement)?document.activeElement.dataset:null;
  directoryCount.textContent=query?worldText("{count}人が見つかりました", {count:matches.length}):worldText("過去の会話がある {count}人の村人", {count:matches.length});
  const projectById=new Map(projection.projects.map(item=>[item.conversationId,item]));
  residentList.replaceChildren(...matches.slice(0,listLimit).map(resident=>{
   const row=make('div',undefined,'village-resident-row');row.setAttribute('role','listitem');const control=button('',undefined,()=>openSpeech(resident.conversationId),'village-resident');control.dataset.villageResident=resident.conversationId;control.dataset.villageTalk=resident.conversationId;control.setAttribute('aria-label',worldText("{name}に話しかける", {name:resident.name}));const nearby=projectFor(resident);control.dataset.gatheringProject=nearby?.conversationId||'';
   const portrait=characterPortrait(resident.conversationId,'village-resident-portrait');
   const copy=make('span',undefined,'village-resident-copy');copy.append(make('strong',resident.name),make('span',resident.title));const project=projectById.get(resident.conversationId);copy.append(make('small',project?project.stageLabel+' · '+(project.source==='workspace'?worldText('今回の作業で更新'):project.source==='manual'?worldText('自分で指定'):worldText('会話から推定')):nearby?worldText("「{title}」のそば", {title:nearby.title}):worldText("{count}件のメッセージ", {count:resident.messageCount})));
   for(const home of households.filter(item=>item.members.includes(resident.conversationId))){
    copy.append(make('small',worldText(home.independent?'独立した家 · {name}':'二人の家 · {name}',{name:home.label})));
   }
   const railActivity=rail.get(resident.conversationId);if(railActivity){const railLabel=make('small',undefined,'village-rail-label');updateRailLabel(railLabel,resident.conversationId);copy.append(railLabel);}
   const delegates=delegationSummary(resident.delegation);if(delegates){copy.append(make('small',delegates,'village-native-delegates'));control.setAttribute('aria-label',worldText("{name}に話しかける · {details}", {name:resident.name,details:delegates}));row.dataset.nativeSubagents=String(resident.delegation.total);}
   control.append(portrait,copy);const records=button('',worldBinding('住民の記録'),()=>openResident(resident.conversationId),'village-resident-talk');records.dataset.villageRecord=resident.conversationId;records.setAttribute('aria-label',worldText("{name}の住民の記録を開く", {name:resident.name}));
   const swap=button('',worldBinding('乗り移る'),()=>switchResident(resident.conversationId),'village-resident-switch');swap.dataset.villageSwitch=resident.conversationId;updateSwitchButton(swap,resident);
   const actions=make('div',undefined,'village-resident-actions');actions.append(swap,records);row.append(control,actions);return row;
  }));
  if(!matches.length)residentList.append(make('p',query?worldText('見つかりませんでした。別の言葉で探してみてください。'):worldText('履歴を読み込むと、村人がここに並びます。'),'village-list-empty'));
  more.hidden=matches.length<=listLimit;more.textContent=worldText("さらに{count}人を見る", {count:Math.min(LIST_PAGE,Math.max(0,matches.length-listLimit))});
  if(focused){
   const property=['villageSwitch','villageTalk','villageRecord'].find(key=>focused[key]);
   const match=property&&Array.from(residentList.querySelectorAll('button')).find(item=>item.dataset[property]===focused[property]&&!item.disabled);
   (match||search).focus({preventScroll:true});
  }
 }
 function railContext(){
  const unavailable=new Set([...(activities.protagonist?.members||[]),...visibleSquads().flatMap(squad=>squad.members),
   ...activities.allSquads.filter(squad=>['working','gathering'].includes(squad.motion)).flatMap(squad=>squad.members)].map(member=>member.conversationId));
  if(controlledResidentId(controlledSquadId))unavailable.add(controlledParty.leaderId);
  const availableChats=[];
  let hasToyama=false;
  for(const resident of projection.residents){
   const entry=chatCache.get(resident.conversationId);
   if(!entry?.transit?.toyamaTimetable)continue;
   hasToyama=true;
   if(resident.activity!=='working'&&!unavailable.has(resident.conversationId))availableChats.push(entry.chat);
  }
  return {hasToyama,availableChats};
 }
 function updateRailLabel(node,id){
  const activity=rail.get(id);node.hidden=!activity;
  node.textContent=activity?worldText('時刻表上 · {activity}（日本時間）',{activity:railActivityLabel(activity)}):'';
 }
 function residentPosition(resident){
  if(encounter?.conversationId===resident.conversationId)return {...resident,...encounter.person,...villageFacing(encounter.person,controlledLeader()),walking:false,conversing:true,railPhase:null};
  const project=projectSlots.find(item=>item.conversationId===resident.conversationId);
  const activity=rail.get(resident.conversationId);
  if(activity){
   const pose=railResidentPose(residentPatrols.get(resident.conversationId),activity,Date.now(),motionEnabled());
   if(pose)return {...resident,...pose,worker:Boolean(project),railPhase:activity.phase,motionLabel:worldText({approaching:'停留場へ歩く',waiting:'電車を待つ',riding:'電車で移動中'}[activity.phase])};
  }
  return {...resident,...residentPatrolPosition(residentPatrols.get(resident.conversationId),elapsed-(residentPauses.get(resident.conversationId)||0),{motion:motionEnabled()}),worker:Boolean(project)};
 }
 function holdTravelPosition(engine){
  heroPoint={...engine.position};heroGoal={...heroPoint};arrivalMembers=engine.members.map(({x,y})=>({x,y}));
  heroTrail=arrivalMembers.slice().reverse();if(!heroTrail.length)heroTrail=[{...heroPoint}];
 }
 function cancelTravel(){interruptVisit();travelVersion++;arrivalFocus=null;if(travel?.walking){holdTravelPosition(travel.engine);travel.engine.cancel();}travel=null;root.dataset.travelling='';root.dataset.arrivedPlace='';delete root.dataset.travelRemainingSeconds;root.dataset.cameraFollowing='false';follow.hidden=true;journey.hidden=true;}
 function travelTo(id){
  if(!retainControl())return false;
  const place=VILLAGE_PLACES.find(item=>item.id===id);if(!place)return;
  const points=walkingPath(heroPoint,place.entrance,true);
  if(!points.length)return false;
  cancelTravel();closeSpeech(false);questPeek.hidden=true;directory.open=false;questDrawer.hidden=true;questButton.setAttribute('aria-expanded','false');
  const engine=new PartyTravel({...heroPoint},getControlledParty()?.members.length||1),version=travelVersion;
  travel={place,walking:true,engine,follow:true,last:elapsed,label:worldText("{name}へ向かっています", {name:place.shortName})};arrivalMembers=null;
  root.dataset.travelling=id;journey.textContent=worldText("{name}へ向かっています", {name:place.shortName});journey.hidden=false;automaticZoom=false;
  engine.go(points,()=>{
   if(version!==travelVersion)return;
   holdTravelPosition(engine);queueViewSave();
   if(travel?.follow)camera=travelCamera(place.entrance);
   root.dataset.travelling='';root.dataset.arrivedPlace=place.id;journey.textContent=worldText("{name}に着きました", {name:place.shortName});travel=null;
   queueMicrotask(()=>{if(version===travelVersion&&visible)onNavigate?.(place.id);});
  });
  if(reducedMotion())engine.advance(Infinity);
  draw();syncAnimation();
 }
 function entranceBottomSpace(){return dimensions.width<600?132:76;}
 function travelCamera(point){
  const {width,height}=dimensions,scale=Math.min(width/WORLD.width,height/WORLD.height)*zoom;
  if(!scale)return {x:point.x,y:point.y};
  // Keep the entrance and its action above the floating controls, including
  // short windows where centering the world point alone would hide the door.
  const entranceY=Math.min(height/2+80*scale,height-entranceBottomSpace()-62);
  return {x:point.x,y:point.y-(entranceY-height/2)/scale};
 }
 function updateTravel(){
  follow.hidden=!travel||travel.follow;root.dataset.cameraFollowing=String(Boolean(travel?.follow));
  if(!travel)return;
  const trip=travel,dt=motionEnabled()?Math.max(0,elapsed-trip.last)/1000:0;trip.last=elapsed;
  trip.engine.advance(dt);heroPoint={...trip.engine.position};heroGoal={...heroPoint};
  if(travel!==trip){follow.hidden=true;root.dataset.cameraFollowing='false';delete root.dataset.travelRemainingSeconds;return;}
  if(trip.follow)camera=travelCamera(heroPoint);
  const remaining=Math.max(0,Math.ceil((trip.engine.length+(trip.engine.count-1)*18-trip.engine.progress)/90));root.dataset.travelRemainingSeconds=String(remaining);
  if(trip.label){journey.textContent=trip.label+' · '+(locallyPaused?worldText('一時停止中'):worldText("残り約{seconds}秒", {seconds:remaining}));journey.hidden=false;}
 }
 function movementObstacles(){
  return [...sceneBuildingObstacles(village3DScene({projects:projectSlots,population:projection.residents.length})),...(semanticLayout?.mountains||[])];
 }
 let baseTerrainCache,usableTerrainCache,usableBridges;
 function baseMovementTerrain(){
  const island=villageIsland();
  if(!baseTerrainCache||baseTerrainCache.island!==island)baseTerrainCache={island,
   water:[...villageRiverWater(island.bounds.top,VILLAGE_WORLD.top,{x:0,y:0},20),
    ...villageRiverWater(VILLAGE_WORLD.top,VILLAGE_WORLD.bottom),
    ...villageRiverWater(VILLAGE_WORLD.bottom,island.bounds.bottom,{x:0,y:0},20)],bridges:[villageBridge]};
  return baseTerrainCache;
 }
 function movementTerrain(){
  const base=baseMovementTerrain(),completed=construction.view().completedBridges;
  if(usableTerrainCache?.island!==base.island||usableBridges!==completed){
   usableBridges=completed;
   usableTerrainCache=completed.length?{...base,bridges:[...base.bridges,...completed]}:base;
  }
  return usableTerrainCache;
 }
 function refreshResidentPatrols(){
  if(!semanticLayout)return;
  const terrain=movementTerrain();
  if(patrolLayout===semanticLayout&&patrolBridges===terrain.bridges)return;
  const obstacles=movementObstacles();
  const removed=(patrolBridges||[]).filter(bridge=>!terrain.bridges.some(b=>b.x===bridge.x&&b.y===bridge.y&&b.w===bridge.w&&b.h===bridge.h));
  if(removed.length)stopAtClosedBridge(terrain,obstacles,removed);
  residentPatrols=buildResidentPatrols({...terrain,obstacles,residents:projection.residents,homes:semanticLayout.homes});
  patrolLayout=semanticLayout;patrolBridges=terrain.bridges;
 }
 function stopAtClosedBridge(terrain,obstacles,removed){
  const wet=islandWaterObstacles(terrain.water,terrain.bridges);
  const dry=point=>islandRouteWalkable([point,point],terrain.island,{water:wet,obstacles});
  const onRetiredDeck=point=>point&&removed.some(d=>point.x>=d.x&&point.x<=d.x+d.w&&point.y>=d.y&&point.y<=d.y+d.h)&&
   !islandRouteWalkable([point,point],terrain.island,{water:wet});
  const route=travel?.engine.remainingRoute();
  if(route?.length&&!islandRouteWalkable(route,terrain.island,{water:wet})){
   if(encounter?.status==='approaching')endEncounter({redraw:false});
   else cancelTravel();
   delete root.dataset.heroGoalX;delete root.dataset.heroGoalY;
  }
  if(onRetiredDeck(encounter?.person))endEncounter({redraw:false});
  // A switched-away party can still be visible on the retired deck.
  function recover(point,members){
   if(!onRetiredDeck(point)&&!members?.some(onRetiredDeck))return null;
   const bank=nearestOpenGround(point,dry)||{x:490,y:430};
   const group=(members||[point]).map(member=>onRetiredDeck(member)?{...bank}:member);
   group[0]={...bank};return {point:bank,members:group};
  }
  for(const [id,pose] of parkedPoses){
   const safe=recover(pose.point,pose.members);
   if(safe)parkedPoses.set(id,{...pose,...safe});
  }
  const safe=recover(heroPoint,arrivalMembers);
  if(safe){heroPoint=safe.point;heroGoal={...heroPoint};arrivalMembers=safe.members;
   heroTrail=arrivalMembers.slice().reverse();leaderPrevious={...heroPoint};}
  queueViewSave();
 }
 function restoreHeroView(){
  if(!savedHero)return;const saved=savedHero;savedHero=null;
  const terrain=movementTerrain(),obstacles=movementObstacles(),walkable=point=>islandRouteWalkable([point,point],terrain.island,{...terrain,obstacles});
  // Old camera-only records still work. Changed terrain or damaged storage
  // must never place the restored party in the sea, river or a new building.
  if(!walkable(saved.point))return;
  heroPoint={x:saved.point.x,y:saved.point.y};heroGoal={...heroPoint};heroTrail=[{...heroPoint}];
  if(Number.isFinite(saved.heading))leaderHeading=Math.atan2(Math.sin(saved.heading),Math.cos(saved.heading));
  leaderPrevious={...heroPoint};
  const members=Array.isArray(saved.members)?saved.members.slice(0,8):[];
  arrivalMembers=members.length&&members.every(point=>walkable(point)&&Math.hypot(point.x-heroPoint.x,point.y-heroPoint.y)<=144)
   ?members.map(({x,y})=>({x,y})):[{...heroPoint}];
  arrivalMembers[0]={...heroPoint};
 }
 function walkingPath(from,goal,preferStreet=false){
  const terrain=movementTerrain(),options={obstacles:movementObstacles(),...terrain};
  // Short steering steps (including WASD) must not pull someone sideways.
  const near=Math.hypot(goal.x-from.x,goal.y-from.y)>65&&closestRoadPoint(goal,villageFootways);
  if(preferStreet||(near&&near.distance<=villageFootways[near.roadIndex].width/2)){
   const street=roadWalkingRoute(from,goal,villageFootways);
   if(street.length&&islandRouteWalkable(street,terrain.island,options))return street;
   // A player starting behind a building first needs a safe way to the lane.
   if(street.length>2){
    const join=islandLandRoute(from,street[1],terrain.island,options);
    const joined=[...join,...street.slice(2)];
    if(join.length&&islandRouteWalkable(joined,terrain.island,options))return joined;
   }
  }
  return islandLandRoute(from,goal,terrain.island,options);
 }
 function moveHero(x,y,onArrival,{preserveEncounter=false,follow=false,label='',guide=false}={}){
  if(!retainControl())return false;
  if(!pointInIsland({x,y},villageIsland()))return false;
  const goal={x,y};
  const route=walkingPath(heroPoint,goal,guide);if(!route.length)return false;
  cancelTravel();closeSpeech(false,{preserveEncounter});arrivalMembers=null;
  const engine=new PartyTravel({...heroPoint},getControlledParty()?.members.length||1),version=travelVersion;
  travel={engine,walking:true,place:{entrance:goal},follow,last:elapsed,label};
  if(follow){automaticZoom=false;zoom=Math.max(zoom,.8);camera=travelCamera(heroPoint);}
  engine.go(route,()=>{if(version!==travelVersion)return;holdTravelPosition(engine);travel=null;journey.hidden=true;queueViewSave();onArrival?.();});
  if(reducedMotion())engine.advance(Infinity);
  root.dataset.heroGoalX=goal.x.toFixed(1);root.dataset.heroGoalY=goal.y.toFixed(1);draw();syncAnimation();return true;
 }
 function followingPoint(distance){let rest=distance;for(let index=heroTrail.length-1;index>0;index--){const a=heroTrail[index],b=heroTrail[index-1],length=Math.hypot(a.x-b.x,a.y-b.y);if(rest<=length)return {x:a.x+(b.x-a.x)*rest/(length||1),y:a.y+(b.y-a.y)*rest/(length||1)};rest-=length;}return heroTrail[0]||heroPoint;}
 function updateSquadScenes(){
  const hero=getControlledParty(),route=promenade;
  if(hero){
   const target=travel?heroPoint:heroGoal||route[heroRouteIndex%route.length],distance=Math.hypot(target.x-heroPoint.x,target.y-heroPoint.y),dt=Math.min(80,Math.max(0,elapsed-heroLastTime))/1000,step=motionEnabled()?Math.min(distance,dt*46):0;
   if(step>0){heroPoint={x:heroPoint.x+(target.x-heroPoint.x)*step/distance,y:heroPoint.y+(target.y-heroPoint.y)*step/distance};const last=heroTrail.at(-1);if(Math.hypot(heroPoint.x-last.x,heroPoint.y-last.y)>2){heroTrail.push({...heroPoint});if(heroTrail.length>200)heroTrail.shift();}}else if(distance<1&&!heroGoal)heroRouteIndex++;
   const ordered=orderedMembers(hero);
   heroScene={...hero,isProtagonist:true,x:heroPoint.x,y:heroPoint.y,members:ordered.map((member,index)=>({...member,...(travel?.engine.members[index]||arrivalMembers?.[index]||followingPoint(index*15)),walking:(distance>1||Boolean(travel))&&motionEnabled(),direction:travel?(travel.place.entrance.x>=heroPoint.x?'right':'left'):target.x>=heroPoint.x?'right':'left'}))};
  }else heroScene=null;
  heroLastTime=elapsed;
  squadScenes=campScenes(visibleSquads()).filter(squad=>squad.id!==controlledSquadId).map(squad=>parkedScene(squad));
  if(controlledSquadId!==homeSquadId)squadScenes.push(parkedScene(homeParty()));
  if(controlledResidentId(controlledSquadId))squadScenes=squadScenes.map(squad=>({...squad,members:squad.members.filter(person=>person.conversationId!==controlledParty.leaderId)})).filter(squad=>squad.members.length);
  const shownHero=heroScene||squadScenes.find(squad=>squad.isProtagonist);if(shownHero){root.dataset.heroX=shownHero.x.toFixed(1);root.dataset.heroY=shownHero.y.toFixed(1);const leader=shownHero.members.find(member=>member.isLeader)||shownHero.members[0]||shownHero;if(leaderPrevious){const dx=leader.x-leaderPrevious.x,dy=leader.y-leaderPrevious.y;if(Math.hypot(dx,dy)>.01)leaderHeading=Math.atan2(dx,-dy);}leaderPrevious={x:leader.x,y:leader.y};leader.heading=leaderHeading;leader.direction=['up','right','down','left'][((Math.round(leaderHeading/(Math.PI/2))%4)+4)%4];}else{delete root.dataset.heroX;delete root.dataset.heroY;}
 }
 function parkedScene(squad){
  const pose=parkedPoses.get(squad.id);if(!pose)return squad;
  return {...squad,...pose.point,isProtagonist:false,members:orderedMembers(squad).map((member,index)=>({...member,...(pose.members[index]||pose.point),walking:false,direction:'down'}))};
 }
 function campScenes(squads){
  const occupied=[];return squads.map((squad,index)=>{
   const exact=projectSlots.find(project=>project.conversationId===squad.targetConversationId),related=exact||[...projectSlots].sort((a,b)=>topicScore(squad.targetKeywords,b)-topicScore(squad.targetKeywords,a)||a.seed-b.seed).find(project=>topicScore(squad.targetKeywords,project)>0);
   const camps=Array.from({length:12},(_,camp)=>({x:175+(camp%4)*200,y:235+Math.floor(camp/4)*170})),start=squad.seed%12,ordered=[...camps.slice(start),...camps.slice(0,start)];
   const base=squad.motion==='working'&&related?{x:related.x+49,y:related.y+47}:ordered.find(point=>occupied.every(other=>Math.hypot(point.x-other.x,point.y-other.y)>105))||ordered[index%12];occupied.push(base);
   const working=squad.motion==='working';
   return {...squad,...base,isProtagonist:false,members:squad.members.map((member,memberIndex)=>({...member,x:base.x-15+(memberIndex%4)*10+(working?Math.sin(elapsed/900+memberIndex)*4:0),y:base.y+14+Math.floor(memberIndex/4)*12+(working?Math.cos(elapsed/1100+memberIndex)*3:0),walking:working&&motionEnabled(),direction:'down'}))};
  });
 }
 function resize(){
  const width=frame.clientWidth,height=frame.clientHeight;if(!width||!height)return;
  // Leave the lower left camera controls free when a work report shortens the map.
  root.dataset.shallow=String(!demo && width>=770 && height<316);
  dimensions={width,height};const dpr=Math.min(devicePixelRatio||1,2),pixelWidth=Math.round(width*dpr),pixelHeight=Math.round(height*dpr);
  if(canvas.width!==pixelWidth)canvas.width=pixelWidth;if(canvas.height!==pixelHeight)canvas.height=pixelHeight;context?.setTransform(dpr,0,0,dpr,0,0);
  resizeInset();if(automaticZoom)centerVillage();draw();
 }
 function centerVillage(){
  camera={x:476,y:333};
  zoom=Math.min(2.5,Math.max(1.13,Math.min(dimensions.width/620,dimensions.height/476)/Math.min(dimensions.width/WORLD.width,dimensions.height/WORLD.height)));
 }
 function fitIsland(){const fitted=villageOverviewCamera(dimensions.width,dimensions.height);camera={x:fitted.x,y:fitted.y};zoom=fitted.zoom;}
 function draw(){
  inputFrame.cancel();
  if(!context||!visible||!dimensions.width||!dimensions.height)return;
  lastPaint=performance.now();
  updateTravel();updateVisitCamera();
  const works=construction.view();
  updateOpenRoads();
  refreshResidentPatrols();
  if(worksite){
   if(works.active?.roadId===worksite.id){
    worksite.target=works.active;
    if(motionEnabled())camera={...works.active.position};
   }else if(works.lastCompleted?.roadId===worksite.id)worksite.target=works.lastCompleted;
  }
  roadworks.show(works,worksite?.target,Boolean(travel||visit||encounter||speechId||!questPeek.hidden||!questDrawer.hidden));
  root.dataset.openBridges=String(works.completedBridges.length);
  const {width,height}=dimensions,scale=Math.min(width/WORLD.width,height/WORLD.height)*zoom;
  const island=villageIsland(),halfWidth=width/(2*scale),halfHeight=height/(2*scale),bounds=island.seaBounds;
  camera.x=halfWidth*2>=bounds.right-bounds.left?(bounds.left+bounds.right)/2:clamp(camera.x,bounds.left+halfWidth,bounds.right-halfWidth);
  camera.y=halfHeight*2>=bounds.bottom-bounds.top?(bounds.top+bounds.bottom)/2:clamp(camera.y,bounds.top+halfHeight,bounds.bottom-halfHeight);
  updateEmptyNotice();
  root.dataset.cameraX=camera.x.toFixed(1);root.dataset.cameraY=camera.y.toFixed(1);root.dataset.zoom=zoom.toFixed(2);
  const nextContextKey=[Math.floor(camera.x/160),Math.floor(camera.y/160),scale.toFixed(2),encounter?.status||'',signature].join(':');
  if(contextKey!==nextContextKey){contextKey=nextContextKey;neighborhoodContext.update({residents:projection.residents,homes:semanticLayout?.homes,roads:openRoads,point:camera,overlap:20/scale,chats:getChats(),hidden:Boolean(encounter)});}
  transform={scale,x:width/2-camera.x*scale,y:height/2-camera.y*scale};
  context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.fillStyle=island.seaColor;context.fillRect(0,0,width,height);context.save();context.translate(transform.x,transform.y);context.scale(scale,scale);
  const viewport={left:-transform.x/scale,right:(width-transform.x)/scale,top:-transform.y/scale,bottom:(height-transform.y)/scale,zoom:scale};
  drawIslandWater(context,island,viewport);context.save();clipIslandLand(context,island);
  const distant=zoom<.35;
  const squareScene=!document.hidden&&villageViewFree()&&canShowSquare()
   ? life.show(elapsed,motionEnabled(),Boolean(squareOrigin),council?.view()) : null;
  if(!squareScene)life?.hide();

  drawVillageIslandBackground(context,island,{population:projection.residents.length,biomes:villageBiomes(),viewport,clearings:semanticLayout?.clearings||[]});
  if(projection.residents.length>RESIDENT_LIMIT&&residentCameraCell!==Math.floor(camera.x/320)+':'+Math.floor(camera.y/320))refreshNearbyResidents();
  positions=shownResidents.map(residentPosition);updateSquadScenes();
  const actors=villageEncounterActors({residents:positions,hero:heroScene,squads:squadScenes,heading:leaderHeading,encounter});positions=actors.residents.map(person=>({...person,kind:'agent',identityFocused:person.conversationId===(speechId||selected)}));heroScene=actors.hero;squadScenes=actors.squads;leaderHeading=actors.heading;
  if(!document.hidden&&!encounter)meetings?.observe(performance.now(),()=>[...positions.filter(person=>!person.railPhase),...(heroScene?.members||[]),...squadScenes.flatMap(squad=>squad.members)],viewport);
  else meetings?.reset();
  updateAmbient({time:elapsed,party:heroScene,residents:positions,viewport,
   blocked:Boolean(travel||encounter||speechId||document.hidden||!motionEnabled()||detail.open||directory.open||!questDrawer.hidden||!questPeek.hidden)});
  workBoard?.positionMarkers({people:[...positions,...(heroScene?.members||[]),...squadScenes.flatMap(squad=>squad.members)],projects:projectSlots,transform,width,height,semanticLayout,distant});
  const delegateOwners=new Map(projection.residents.map(resident=>[resident.conversationId,resident]));
  const delegateParents=[...positions.map(person=>({...person,delegation:delegateOwners.get(person.conversationId)?.delegation,color:worldPersonColor(person)})),
   ...[...squadScenes,...(heroScene?[heroScene]:[])].flatMap(group=>group.members.map((person,index)=>({...person,
    delegation:delegateOwners.get(person.conversationId)?.delegation,color:worldPersonColor(person,{hero:group.isProtagonist,party:true,index,squadSeed:group.seed})})))];
  const delegates=villageDelegateActors(delegateParents);
  root.dataset.nativeSubagents=String(delegates.badges.reduce((count,badge)=>count+badge.count,0));root.dataset.renderedSubagents=String(delegates.helpers.length);
  latestScene=village3DScene({projects:projectSlots,residents:positions,population:projection.residents.length,hero:heroScene,squads:squadScenes,heading:leaderHeading,delegates,construction:works,clearings:semanticLayout?.clearings||[],time:elapsed,motion:motionEnabled()});
  if(squareScene)latestScene.people.push(...squareScene.actors);
  root.dataset.controlledLeader=latestScene.leader.conversationId||'';
  if(encounter?.status==='talking')latestScene=villageEncounterSightline(latestScene,encounter.conversationId);
  if(encounter&&actors.person){root.dataset.encounterPersonHeading=String(actors.person.heading);root.dataset.encounterLeaderHeading=String(latestScene.leader.heading);root.dataset.encounterPose=JSON.stringify({person:{id:'resident:'+encounter.conversationId,x:actors.person.x,y:actors.person.y,heading:actors.person.heading},leader:latestScene.leader});root.dataset.encounterCamera=JSON.stringify(world3D?.getCameraState()||null);}
  positionVisitMarker();
  if(insetVisible&&world3D)world3D.update(latestScene);drawVillageWorld(context,{time:elapsed,residents:positions,projects:projectSlots,population:projection.residents.length,selectedId:speechId||selected,squads:squadScenes,protagonist:heroScene,selectedSquadId,motion:canAnimate(),terrainVisible:!distant,backgroundPainted:true,viewport,delegates,construction:works,roads:latestScene.roads});
  if(squareScene)paintVillageLife(context,squareScene);
  drawConversationRoadSigns(context,roadSigns,scale,viewport);
  drawRailMarkers(context,positions,scale);
  drawFamilyHomes(context,households,semanticLayout?.homes,scale,viewport);
  if(heroGoal&&Math.hypot(heroGoal.x-heroPoint.x,heroGoal.y-heroPoint.y)>3){context.strokeStyle='#ffe8a0';context.lineWidth=2;context.beginPath();context.ellipse(heroGoal.x,heroGoal.y,10,5,0,0,Math.PI*2);context.stroke();}context.restore();drawIslandCoast(context,island);context.restore();
  const nextOverlay=[scale,transform.x,transform.y].join(':');if(overlaySignature!==nextOverlay){overlaySignature=nextOverlay;for(const [index,control]of Array.from(sites.children).entries()){const bounds=mapBuildingBounds(projectModel(projectSlots[index])),w=Math.max(48,(bounds.right-bounds.left)*scale),h=Math.max(52,(bounds.bottom-bounds.top)*scale);control.style.left=transform.x+(bounds.left+bounds.right)/2*scale-w/2+'px';control.style.top=transform.y+(bounds.top+bounds.bottom)/2*scale-h/2+'px';control.style.width=w+'px';control.style.height=h+'px';}}
  const guides=[];
  for(const [index,entry]of Array.from(places.children).entries()){
   const place=VILLAGE_PLACES[index],x=transform.x+place.entrance.x*scale,y=transform.y+place.entrance.y*scale;
   entry.hidden=scale<.3||x<76||x>width-76||y<110||y>height-entranceBottomSpace()-56;entry.style.left=x+'px';entry.style.top=y+12+'px';
   const guide=wayfinding.children[index],vertical=(y<110||y>height-entranceBottomSpace()-56)&&Math.abs((y-height/2)/height)>Math.abs((x-width/2)/width),direction=vertical?(y<height/2?'up':'down'):(x<width/2?'left':'right');
   guide.hidden=scale<.3||!entry.hidden;guide.dataset.direction=direction;guide.textContent=({left:'← ',right:'',up:'↑ ',down:'↓ '}[direction])+place.shortName+(direction==='right'?' →':'');
   if(!guide.hidden)guides.push({guide,direction});
  }
  const compact=height<500;root.dataset.compactMap=String(compact);
  for(const {guide,direction}of guides){
   const peers=guides.filter(item=>item.direction===direction),index=peers.findIndex(item=>item.guide===guide);
   guide.style.right='auto';guide.style.left='auto';guide.style.transform='';guide.style.maxWidth='';
   if(compact){const index=guides.findIndex(item=>item.guide===guide);guide.style.left=(index+.5)*width/guides.length+'px';guide.style.top=(width<327?162:width<600?128:Math.max(145,height*.43))+'px';guide.style.transform='translateX(-50%)';guide.style.maxWidth=(width-24)/guides.length+'px';}
   else if(direction==='left'||direction==='right'){const spread=(peers.length-1)*56,top=clamp(height*.46-24,170+spread/2,height-190-spread/2);guide.style[direction]='8px';guide.style.top=top+(index-(peers.length-1)/2)*56+'px';}
   else{guide.style.left=width/2+(index-(peers.length-1)/2)*112+'px';guide.style.transform='translateX(-50%)';guide.style.top=(direction==='up'?(width<600?175:88):height-192)+'px';}
  }
  if(arrivalFocus){const entry=document.querySelector('#village-enter-'+arrivalFocus);if(entry&&!entry.hidden){entry.focus({preventScroll:true});arrivalFocus=null;}}
  zoomOut.disabled=zoom<=villageOverviewCamera(width,height).zoom+1e-8;zoomIn.disabled=zoom>=2.5;canvas.dataset.zoom=zoom.toFixed(2);
  for(const control of questSites.children){
   if(control.dataset.villageIdea){
    const scene=squadSceneFor(control.dataset.villageIdea),speaker=scene?.members.find(member=>member.conversationId===control.dataset.speaker);
    control.hidden=!speaker||!questPeek.hidden||Boolean(encounter);
    if(!control.hidden){control.style.left=(transform.x+speaker.x*scale)+'px';control.style.top=(transform.y+(speaker.y-16)*scale-8)+'px';}
    continue;
   }
   const scene=squadSceneFor(control.dataset.villageQuest);control.hidden=!scene;control.dataset.selected=String(control.dataset.villageQuest===selectedSquadId);if(scene){control.style.left=transform.x+scene.x*scale-22+'px';control.style.top=transform.y+(scene.y-18)*scale-22+'px';}}
  if(encounter?.status==='talking'&&(!visit||visit.phase==='interrupted')){
  const avoid=[],parent=frame.getBoundingClientRect();
  if(insetVisible){const box=inset.getBoundingClientRect();avoid.push({left:box.left-parent.left,right:box.right-parent.left,top:box.top-parent.top,bottom:box.bottom-parent.top});}
  const labelAreas=[...questSites.querySelectorAll('span')].map(node=>node.getBoundingClientRect()).filter(box=>box.width&&box.height)
   .map(box=>({left:box.left-parent.left,right:box.right-parent.left,top:box.top-parent.top,bottom:box.bottom-parent.top}));
  const focus=drawVillageConversationFocus(context,{person:actors.person,leader:latestScene.leader,
   name:encounter.name,transform,width,height,avoid:[...avoid,...labelAreas]});
  if(focus.length)root.dataset.encounterMarkers=JSON.stringify(focus.map(({actor,role,name,x,y,body,label})=>({id:actor.id||actor.conversationId,role,name,x,y,body,label})));
  else delete root.dataset.encounterMarkers;
  if(speechId&&!speech.hidden&&speechAnchor){const people=focus.length?focus:[speechAnchor,latestScene.leader].map(point=>({x:transform.x+point.x*scale,y:transform.y+point.y*scale}));
   const chromeHeight=speech.offsetHeight-speechBody.offsetHeight;
   const place=villageSpeechPlacement({width,height,bubbleWidth:speech.offsetWidth,bubbleHeight:chromeHeight+speechBody.scrollHeight,minHeight:chromeHeight+32,people,avoid,
    protectedAreas:focus.flatMap(marker=>[marker.body,marker.label])});speech.style.left=place.left+'px';speech.style.top=place.top+'px';speech.style.maxHeight=place.maxHeight+'px';}
  }else delete root.dataset.encounterMarkers;
 }
 function changeZoom(value){
  interruptVisit();if(travel)travel.follow=false;automaticZoom=false;
  const overview=villageOverviewCamera(dimensions.width,dimensions.height),next=clamp(value,overview.zoom,2.5);
  if(next<zoom&&next<=overview.zoom)camera={x:overview.x,y:overview.y};
  zoom=next;draw();queueViewSave();
 }
 // Visible slow frames must advance real walking time. The previous 80 ms cap
 // made a 1 fps window walk 12.5 times slower. Hidden/paused intervals reset
 // lastFrame below; the 1 s ceiling only prevents jumps after system sleep.
 function tick(now){frameId=0;if(!canAnimate()){syncAnimation();return;}const delta=lastFrame?Math.min(1000,Math.max(0,now-lastFrame)):0;lastFrame=now;elapsed+=delta;advanceConstruction(delta);if(visit?.flight)visit.flight.ms+=Math.min(delta,120);if(now-lastPaint>=32){lastPaint=now;draw();}frameId=requestAnimationFrame(tick);}
 function syncAnimation(){
  const reduced=media.matches||document.body.dataset.motion==='reduced';pause.disabled=reduced;pause.textContent=reduced?worldText('静かな表示'):locallyPaused?worldText('動きを再開'):worldText('動きを止める');pause.setAttribute('aria-pressed',String(locallyPaused||reduced));
  // Reduced motion keeps the same construction clock, with discrete updates and a stationary camera.
  const quiet=visible&&!document.hidden&&!locallyPaused&&reducedMotion()&&villageViewFree()&&construction.view().active;
  if(quiet&&!reducedConstructionTimer)reducedConstructionTimer=setInterval(()=>{advanceConstruction(1000);draw();if(!construction.view().active)syncAnimation();},1000);
  if(!quiet&&reducedConstructionTimer){clearInterval(reducedConstructionTimer);reducedConstructionTimer=0;}
  const active=canAnimate();root.dataset.animated=String(active);if(active&&!frameId){lastFrame=0;frameId=requestAnimationFrame(tick);}else if(!active&&frameId){cancelAnimationFrame(frameId);frameId=0;lastFrame=0;}if(!active)draw();
 }
 const mapTarget=target=>target===canvas||Boolean(target.closest?.('.village-building,.village-quest-flag,.village-place'));
 frame.addEventListener('pointerdown',event=>{if(event.button!==0||!mapTarget(event.target))return;world3D?.setMode('leader');suppressMapClick=false;drag={id:event.pointerId,x:event.clientX,y:event.clientY,camera:{...camera},moved:false,ground:event.target===canvas};});
 frame.addEventListener('pointermove',event=>{if(!drag||drag.id!==event.pointerId)return;const dx=event.clientX-drag.x,dy=event.clientY-drag.y;if(Math.hypot(dx,dy)>6&&!drag.moved){interruptVisit();drag.moved=true;if(travel)travel.follow=false;frame.setPointerCapture(event.pointerId);}if(drag.moved){event.preventDefault();automaticZoom=false;camera={x:drag.camera.x-dx/transform.scale,y:drag.camera.y-dy/transform.scale};draw();}});
 function showConversationCluster(ids){
  if(!neighborhoodContext.select(ids))return false;
  interruptVisit();
  if(encounter)endEncounter();
  return true;
 }
 frame.addEventListener('pointerup',event=>{
  if(!drag||drag.id!==event.pointerId)return;
  const {moved,ground}=drag;drag=null;
  if(frame.hasPointerCapture(event.pointerId))frame.releasePointerCapture(event.pointerId);
  if(moved){suppressMapClick=true;return;}
  if(!ground)return;
  const rect=canvas.getBoundingClientRect();
  const x=(event.clientX-rect.left-transform.x)/transform.scale,y=(event.clientY-rect.top-transform.y)/transform.scale;
  const hits=villagePeopleAtPoint({residents:positions,groups:[...squadScenes,...(heroScene?[heroScene]:[])],x,y,scale:transform.scale});
  if(showConversationCluster(hits.map(hit=>hit.person.conversationId)))return;
  neighborhoodContext.reset();
  const first=hits[0];
  if(!first){moveHero(x,y);return;}
  if(first.group&&(!first.person.conversationId||isControlledLeader(first.person)))selectSquad(first.group.id);
  else openSpeech(first.person.conversationId);
 });
 frame.addEventListener('click',event=>{if(suppressMapClick){event.preventDefault();event.stopImmediatePropagation();suppressMapClick=false;}},true);
 frame.addEventListener('pointercancel',()=>{drag=null;});
 frame.addEventListener('wheel',event=>{
  if(!mapTarget(event.target))return;interruptVisit();event.preventDefault();if(travel)travel.follow=false;automaticZoom=false;
  const rect=canvas.getBoundingClientRect(),baseScale=Math.min(dimensions.width/WORLD.width,dimensions.height/WORLD.height);
  const next=mapWheelCamera({...camera,zoom},event,{...dimensions,baseScale,minZoom:villageOverviewCamera(dimensions.width,dimensions.height).zoom,maxZoom:2.5,
   anchor:{x:event.clientX-rect.left,y:event.clientY-rect.top}});
  camera={x:next.x,y:next.y};zoom=next.zoom;inputFrame.request();
 },{passive:false});
 canvas.addEventListener('keydown',event=>{if(event.key==='Escape'&&visit){event.preventDefault();returnFromResidentVisit();return;}if(event.key==='Enter'||event.key===' '){event.preventDefault();find.click();}else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();interruptVisit();automaticZoom=false;if(travel)travel.follow=false;camera.x+=event.key==='ArrowLeft'?-60:event.key==='ArrowRight'?60:0;camera.y+=event.key==='ArrowUp'?-60:event.key==='ArrowDown'?60:0;draw();}else if(['w','a','s','d'].includes(event.key.toLowerCase())){event.preventDefault();const key=event.key.toLowerCase();world3D?.setMode('leader');moveHero(heroPoint.x+(key==='a'?-60:key==='d'?60:0),heroPoint.y+(key==='w'?-60:key==='s'?60:0));}});
 questPeek.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeQuestPeek();}});
 speech.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeSpeech();}});
 const observer=new ResizeObserver(resize);observer.observe(frame);const insetObserver=new ResizeObserver(resizeInset);insetObserver.observe(canvas3D);
 const sampleHeadingObserver=sampleNavigation?new ResizeObserver(([entry])=>{
  root.style.setProperty('--village-sample-heading-height',entry.contentRect.height+'px');
 }):null;
 sampleHeadingObserver?.observe(heading);
 const modalObserver=new MutationObserver(syncAnimation);modalObserver.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open','inert']});
 const navigationMenu=document.querySelector('#workspace-menu');
 if(navigationMenu)modalObserver.observe(navigationMenu,{attributes:true,attributeFilter:['hidden']});
 function syncVisibleActivities(){
  const active=visible&&!document.hidden;
  workBoard?.setExchangeActive(active);
  if(active)updateProjection();
  rail.setActive(active);meetings?.setActive(active);world3D?.setVisible(active&&insetVisible);
 }
 const motionChanged=()=>{syncVisibleActivities();if(visible&&!document.hidden&&reducedMotion()&&!locallyPaused)travel?.engine.advance(Infinity);syncAnimation();};media.addEventListener('change',motionChanged);addEventListener('chat-ui-motion',motionChanged);document.addEventListener('visibilitychange',motionChanged);
 function render(){
  if(!visible||disposed)return;
  meetings?.render();
  if(!speech.hidden)speechWork.textContent=twinWorkStatus(getChats().find(chat=>chat.id===speechId),getState());
  if(detail.open)updateDetailWork(getChats().find(chat=>chat.id===selected));
  if(!questPeek.hidden){teamChat.render();renderIdea();}
  if(performance.now()-lastProjection>220){clearTimeout(projectionTimer);projectionTimer=0;updateProjection();}
  else if(!projectionTimer)projectionTimer=setTimeout(()=>{projectionTimer=0;if(visible)updateProjection();},230);
 }
 function setVisible(value,{preserveEncounter=false}={}){const next=Boolean(value);root.hidden=!next;if(workHost){if(next)workHost.hidden=false;else workBoard.hide();}if(next===visible){if(next)render();else if(!preserveEncounter)endEncounter({redraw:false});return;}visible=next;council?.setVisible(next);syncVisibleActivities();if(!visible){life?.hide();leaveWorksite(true);leaveSquare(true);restoreVisit('leave');saveView();cancelTravel();clearTimeout(projectionTimer);projectionTimer=0;if(detail.open)detail.close();closeSpeech(false,{preserveEncounter});syncAnimation();return;}if(!insetInitialized)setInsetVisible(insetVisible);resize();syncAnimation();}
 function focus(){title.focus({preventScroll:true});(workHost||root).scrollIntoView({block:'nearest'});}
 // Optional sample itinerary. Each leg uses the same travel controller and
 // encounter as selecting ground or a resident on the map.
 function walkToSampleResident(){
  if(!demo||!visible||new URLSearchParams(location.search).get('village')!=='sample')return;
  const streetAt=person=>closestRoadPoint(person,[highStreet]);
  const locals=[...squadScenes.flatMap(squad=>squad.members),...positions].filter(person=>
   /^village-demo-\d+$/.test(person.conversationId)&&person.x>20&&person.x<highStreet.points.at(-1).x-20);
  // A resident near the main lane with enough room to see the party approach.
  const score=person=>streetAt(person).distance+Math.abs(Math.abs(person.x-heroPoint.x)-210)*.45;
  const person=locals.sort((a,b)=>score(a)-score(b))[0];
  if(!person)return;
  const label=worldText("{name}へ移動中", {name:person.name});
  neighborhoodContext.element.open=false;
  setInsetVisible(true);
  const walk=(x,atY,arrived)=>moveHero(x,atY,()=>queueMicrotask(arrived),{follow:true,label,guide:true});
  const b=streetAt(person).point;
  const a=Math.hypot(heroPoint.x-490,heroPoint.y-430)<12?{x:b.x<490?461:521,y:398}:streetAt(heroPoint).point;
  walk(a.x,a.y,()=>{
   if(!visible)return;
   walk(b.x,b.y,()=>{if(visible)openSpeech(person.conversationId);});
  });
 }
 if(demo&&new URLSearchParams(location.search).get('walk')==='resident'){
  const watch=button('village-walk-sample',worldBinding('小道を歩く'),walkToSampleResident);
  previewNote.append(watch);
 }
 const unsubscribeLanguage=onLocaleChange(()=>{
  council?.localize();
  rail.update();updateRailLabel(detailRail,selected);updateRailLabel(speechRail,speechId);
  // Refresh derived labels without interrupting a walk or clearing a chat draft.
  chatCache.clear();signature='';meetings?.render(true);
  for(const place of VILLAGE_PLACES){
   const entry=places.querySelector('#village-enter-'+place.id),guide=wayfinding.querySelector('#village-travel-'+place.id);
   entry.textContent=worldText('{name}に入る →',{name:place.shortName});
   entry.setAttribute('aria-label',worldText('{name}に入る',{name:place.name}));
   guide.setAttribute('aria-label',worldText('{name}へ向かう',{name:place.name}));
  }
  if(visible||semanticLayout){updateProjection(true,null,demo);syncAnimation();}
 });
 function dispose(){council?.setVisible(false);clearInterval(reducedConstructionTimer);life?.hide();workBoard?.hide();rail.dispose();meetings?.setActive(false);unsubscribeLanguage();saveView();disposed=true;visible=false;inputFrame.cancel();endEncounter({redraw:false});clearTimeout(projectionTimer);if(frameId)cancelAnimationFrame(frameId);world3D?.destroy();observer.disconnect();insetObserver.disconnect();sampleHeadingObserver?.disconnect();modalObserver.disconnect();media.removeEventListener('change',motionChanged);removeEventListener('chat-ui-motion',motionChanged);document.removeEventListener('visibilitychange',motionChanged);detail.remove();partyChooser.remove();}
 addEventListener('pagehide',dispose,{once:true});
 return {render,setVisible,focus,visitResident,returnFromResidentVisit,openDirectory,openSquadRecord,dispose,getEncounter,endEncounter,saveView,setControlledSquad,getControlledSquadId,getControlledParty,getControlledResident,getResidentIdentity,getEquipmentOwners};
}
