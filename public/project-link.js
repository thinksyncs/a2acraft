import {projectText} from './i18n-projects.js';

export function projectLink(label, url, className, onError = () => {}) {
  const link = document.createElement("a");
  link.textContent = label;
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  if (className) link.className = className;
  if (window.desktop)
    link.onclick = async (event) => {
      event.preventDefault();
      try {
        await window.desktop.openExternal(link.href);
      } catch (error) {
        onError(error.message);
      }
    };
  return link;
}

export function writeProjectIssue(element,message){
  const login=message?.startsWith('GitHub CLIでログインが必要です。')&&message.includes('https://cli.github.com/manual/gh_auth_login');
  const install=message?.startsWith('GitHub CLIが見つかりません。')&&message.includes('https://cli.github.com/');
  if(!login&&!install){element.textContent=message;return element;}
  const url=login?'https://cli.github.com/manual/gh_auth_login':'https://cli.github.com/';
  element.textContent=projectText(login?'ターミナルで gh auth login --hostname github.com --web を実行して、同じ作業を再試行してください。':'GitHub CLIをインストールして、この作業を再試行してください。')+' ';
  element.append(projectLink(projectText(login?'ログイン手順':'GitHub CLIをインストール'),url,'project-pr',error=>{element.append(' '+error+' '+url);}));
  return element;
}
