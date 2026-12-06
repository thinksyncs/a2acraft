import {worldText,setWorldLabel} from './i18n-world.js';
import {mapTranscriptText} from './world-dialogue.js';

const string = value => typeof value === 'string' ? value.trim() : '';
const interrupted = new Set(['interrupted','failed','blocked','paused']);
export const documentKinds = {verification:'検証記録',releaseGuide:'公開手順'};

function visibleMessage(chat, id, role) {
  if (!id || !chat || chat.sourceAccess === 'denied') return null;
  return chat.messages?.find(message => message?.id === id && message.role === role &&
    (!message.channel || message.channel === 'final') && (!message.recipient || ['all','user'].includes(message.recipient)) &&
    mapTranscriptText(message.text));
}

function deliveryDocument(doc) {
  const version = string(doc.version), title = string(doc.title), source = string(doc.source);
  const kind = doc.kind;
  if (doc.status === 'unavailable' || doc.sourceAccess === 'denied') return {kind,title,version,source,unavailable:true};
  const body = string(doc.body);
  let url = '';
  if (doc.url) {
    try {
      const location = new URL(doc.url);
      if (location.protocol === 'https:' && !location.username && !location.password) url = location.href;
    } catch {}
  }
  return {kind,title,version,source,body,url,unavailable:!body && !url};
}

export function questHandoff(squad, chats) {
  const {details} = squad, leader = chats.get(squad.leaderId);
  const record = {progress:details.progress};
  const requestChat = chats.get(details.requestConversationId);
  const requestMessage = visibleMessage(requestChat, details.requestMessageId, 'user');
  if (requestMessage && !requestMessage.partyQuestId && !requestMessage.partyStepId) {
    record.originalRequest = {conversationId:requestChat.id,messageId:details.requestMessageId,
      name:squad.members.find(person => person.conversationId === requestChat.id)?.name || requestChat.title};
  }
  if (!record.originalRequest && leader && squad.questId) {
    const step = details.steps.find(item => item.conversationId === leader.id);
    const request = step?.id && leader.messages?.find(message=>message?.role==='user' &&
      message.partyQuestId===squad.questId && message.partyStepId===step.id);
    if (visibleMessage(leader,request?.id,'user')) record.executionInstruction={
      conversationId:leader.id,messageId:request.id,name:squad.members.find(person=>person.isLeader)?.name || leader.title,
    };
  }
  if (['paused','blocked','stopping'].includes(squad.status)) {
    record.interruptions = details.steps.filter(step => interrupted.has(step.status)).map(step => {
      const chat = chats.get(step.conversationId);
      const accessible = Boolean(chat && chat.sourceAccess !== 'denied' && step.sourceAccess !== 'unavailable');
      const message = accessible && step.id && visibleMessage(chat,step.sourceMessageId,'assistant');
      return {stepId:step.id, conversationId:accessible ? chat.id : null, name:step.name, role:step.role,at:step.at,
        messageId:message?.id || null, accessible};
    });
  }
  if (squad.status === 'completed') {
    const receipt = details.handoff || {};
    const last = details.steps.find(step=>step.conversationId===squad.leaderId);
    const accessible = leader && leader.sourceAccess !== 'denied' && last?.sourceAccess !== 'unavailable';
    const report = accessible && visibleMessage(leader,receipt.reportMessageId || last?.sourceMessageId,'assistant');
    record.delivery = {
      reporter:squad.members.find(person=>person.conversationId===squad.leaderId)?.name || '',
      version:string(receipt.version),report:report ? mapTranscriptText(report.text) : accessible ? details.summary : '',
      conversationId:report ? leader.id : null,messageId:report?.id,
      documents:(Array.isArray(receipt.documents)?receipt.documents:[]).filter(doc=>doc && Object.hasOwn(documentKinds,doc.kind)).map(deliveryDocument),
    };
  }
  return record;
}

export function renderQuestHandoff(record, {element,button,openMessage,openLink,dateText}) {
  const section = element('section');
  if (record.progress) section.append(element('strong',worldText('工程 {done} / {total} 完了',{
    done:record.progress.completed,total:record.progress.total})));
  for (const item of record.interruptions || []) {
    section.append(element('h3', [worldText('中断工程'),item.role,item.name].filter(Boolean).join(' · ')));
    if (item.at) section.append(element('p',worldText('最終確認 {time}',{time:dateText(item.at)})));
    if (item.messageId) section.append(button(worldText('{name}の中断記録を開く',{name:item.name}),
      ()=>openMessage(item.conversationId,item.messageId)));
    else if (item.accessible) {
      section.append(element('p',worldText('中断時の発言は未登録')),
        button(worldText('{name}の会話を開く',{name:item.name}),()=>openMessage(item.conversationId)));
    } else section.append(element('p',worldText('担当者の会話を閲覧できません。現在の村で参照できる記録がありません。')));
  }
  const delivery = record.delivery;
  if (!delivery) return section;
  section.append(element('h3',worldText('担当者の報告')));
  section.append(element('strong',[delivery.reporter,delivery.version || worldText('版未記録')].filter(Boolean).join(' · ')));
  if (delivery.report) section.append(element('p',delivery.report));
  if (delivery.messageId) section.append(button(worldText('{name}の報告を開く',{name:delivery.reporter}),
    ()=>openMessage(delivery.conversationId,delivery.messageId)));
  for (const [kind,label] of Object.entries(documentKinds)) {
    const docs = delivery.documents.filter(doc=>doc.kind===kind);
    if (!docs.length) {
      section.append(element('p',[worldText(label),worldText('未添付')].join(' ')));
      continue;
    }
    section.append(element('h3',worldText(label)));
    for (const [index,doc] of docs.entries()) {
      const version = doc.version || worldText('版未記録');
      section.append(element('p',[doc.version && delivery.version && doc.version!==delivery.version ? worldText('別の版 {version}',{version}) : version,
        doc.source || worldText('出典未記録')].join(' · ')));
      const title = doc.title || worldText(label);
      if (doc.unavailable) section.append(element('p',title+' · '+worldText('取得不能')));
      else if (doc.body) {
        const detail = element('details');
        detail.dataset.documentKey = JSON.stringify([doc.kind,doc.version,doc.title,doc.source,index]);
        detail.append(element('summary',title), element('p',doc.body,'work-document-body'));
        section.append(detail);
      } else section.append(openLink(title,doc.url));
    }
  }
  return section;
}

export function documentRegistration(record, {element,saveDocument}) {
  const panel = element('details'), form = element('form');
  const summary=element('summary');setWorldLabel(summary,'成果物を登録');panel.append(summary,form);
  const fields = {};
  function field(key,label,tag,required=false) {
    const control = element(tag), wrapper = element('label'), caption=element('span');
    setWorldLabel(caption,label);wrapper.append(caption,control); form.append(wrapper); fields[key]=control;
    control.required=required;
    return control;
  }
  const type = field('kind','資料の種類','select',true);
  for (const [kind,label] of Object.entries(documentKinds)) {
    const opt = element('option');setWorldLabel(opt,label);opt.value=kind;type.append(opt);
  }
  field('title','資料名','input',true);
  field('version','資料の対象版','input',true);
  field('reportVersion','担当者が報告した版（任意）','input');
  field('source','出典','input',true);
  field('body','資料の本文','textarea');
  field('url','保管先（HTTPS）','input').type='url';
  const submit = element('button'),notice=element('p');setWorldLabel(submit,'登録');
  submit.type='submit';notice.setAttribute('role','status');form.append(submit,notice);
  form.onsubmit=async event=>{
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled=true;
    const input=Object.fromEntries(Object.entries(fields).filter(([,control])=>!control.disabled).map(([key,control])=>[key,control.value]));
    try {
      await saveDocument({...input,id:record.activity.todoId,runId:record.activity.runId});
      for (const [key,value] of Object.entries(input)) {
        if (fields[key].value===value) fields[key].value=key==='kind'?type.options[0].value:'';
      }
      notice.textContent=worldText('成果物を登録しました。');
    } catch(error) {notice.textContent=error.message;}
    finally {submit.disabled=false;}
  };
  return {
    panel,
    update(current) {
      const knownVersion=Boolean(current.delivery.version);
      fields.reportVersion.disabled=knownVersion;
      fields.reportVersion.parentElement.hidden=knownVersion;
    },
  };
}
