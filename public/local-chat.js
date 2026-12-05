import {chatText} from './i18n-chat.js';

export function createLocalChatControls({root=document,api,onChange}){
  const panel=root.getElementById('local-chat-controls'), select=root.getElementById('local-chat-model');
  const retry=root.getElementById('local-chat-reload'), status=root.getElementById('local-chat-status');
  const settings=root.getElementById('local-chat-settings'), current=root.getElementById('local-chat-current');
  const install=root.getElementById('local-chat-setup'), choices=new Map();
  let models=[], labels=new Map(), preferred='', discovered=false, busy=false, failed=false, currentId=null;

  async function discover(){
    if(busy)return;
    discovered=true;busy=true;failed=false;
    retry.disabled=true;onChange();
    try{
      const result=await api('local/models');
      if(!Array.isArray(result.models))throw Error();
      labels=new Map(result.models.filter(item=>typeof item?.name==='string'&&item.name).map(item=>[item.name,item.label||item.name]));
      models=[...labels.keys()];
      preferred=result.selectedModel;
    }catch{models=[];failed=true;}
    finally{
      busy=false;
      if(!models.length)settings.open=true;
      onChange();
    }
  }
  retry.onclick=()=>void discover();
  select.onchange=()=>{if(currentId)choices.set(currentId,select.value);onChange();};
  let optionsKey='';
  return {
    get model(){return !busy&&models.includes(select.value)?select.value:'';},
    labelFor(model){return chatText(labels.get(model)||model);},
    render({visible,chat,locked=false}){
      panel.hidden=!visible;
      if(!visible)return;
      currentId=chat?.id;
      const key=JSON.stringify(models.map(name=>[name,chatText(labels.get(name))]));
      if(key!==optionsKey){
        select.replaceChildren();
        for(const name of models){
          const option=root.createElement('option');
          option.value=name;option.textContent=chatText(labels.get(name));select.append(option);
        }
        optionsKey=key;
      }
      select.hidden=!models.length;
      root.getElementById('local-chat-model-label').hidden=select.hidden;
      if(models.length)select.value=[choices.get(currentId),chat?.localModel,preferred,models[0]].find(name=>models.includes(name));
      current.textContent=models.length?chatText(labels.get(select.value)):'';
      select.disabled=busy||locked;retry.disabled=busy||locked;
      const hint=busy?'端末のモデルを確認しています…':failed?'端末のモデルを読み込めません。下の設定を確認して再読み込みしてください。':
        !models.length?'端末に会話用のモデルがありません。':'';
      status.textContent=hint?chatText(hint):'';install.hidden=busy;
      if(!discovered)void discover();
    }
  };
}
