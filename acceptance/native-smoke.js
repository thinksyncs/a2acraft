(() => {
  if (window.top !== window || !window.desktop?.isTauri) return;
  const report = value => window.__TAURI__.core.invoke('desktop_request', {action:'qaReport',value,bridgeKey:'__A2A_BRIDGE_KEY__'});
  const sleep = t => new Promise(resolve=>setTimeout(resolve,t));
  const find = s => document.querySelector(s);
  let stage='bootstrap';
  const click = async s => {
    stage=s;
    for(let i=0;i<120;i++){
      const node=find(s);
      if (node?.getClientRects().length && !node.disabled && getComputedStyle(node).visibility==='visible') {
        node.click();await sleep(610);return;
      }
      await sleep(100);
    }
    throw Error(stage);
  };
  async function run(){
    await window.desktop.getUiState();
    await sleep(1900);
    await click('#workspace-map-tab');
    await click('[data-village-project="nina"]');
    await click('#village-open-artifacts');
    let result;
    addEventListener('message',e=>{
      if(e.origin==='null'&&e.source===find('#resident-work iframe')?.contentWindow&&e.data?.test==='readbook')result=e.data;
    });
    await click('#resident-work [data-open-work]');
    stage='WebKit iframe';
    for(let i=0;!result&&i<120;i++)await sleep(100);
    if(!result?.ok)throw Error('No valid result');
    await click('#resident-work-back');
    await click('#resident-work-close');
    if (find('#resident-work iframe'))throw Error('Still active');
    await report({ok:true,book:result.book,locker:result.locker,bridge:result.bridge,returned:result.returned});
    await window.desktop.close();
  }
  const start=()=>run().catch(async()=>{await report({ok:false,stage,detail:find('#resident-work')?.innerText?.slice(0,180)});await window.desktop.close()});
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded', start, {once:true});
  else start();
})();
