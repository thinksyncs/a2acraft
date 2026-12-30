import {readableNote} from './village-workshop.js';
import {readingDesk} from './village-readers.js';
import {getLocale} from './i18n.js';

const label = (ja, en) => getLocale() === 'en' ? en : ja;
function make(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function action(text, click, primary = false) {
  const button = make('button', text, primary ? 'primary' : 'outline');
  button.type = 'button';
  button.addEventListener('click', click);
  return button;
}
const allow = chat => chat?.workMode === 'work' && chat.workPermitFor === chat.id && !chat.project;

// Only the building's explicit “Open work” action may skip the chooser.
// Revisions in chat.workRevisions can belong to much older tasks.
function currentApp(chat, files, activityId) {
  if (!activityId || chat.status !== 'completed' || chat.error ||
      chat.activity?.id !== activityId || files.length !== 1) return;
  const [file] = files;
  if (file.kind !== 'app' || file.fromWork !== true || !/\.html?$/i.test(file.name) ||
      !/^[a-f0-9]{64}$/.test(file.version)) return;
  const matches = versions => Array.isArray(versions) && versions.length === 1 && versions[0] === file.version;
  if (matches(chat.workRevisions) && matches(chat.activity.workRevisions)) return file;
}

// This dialog belongs to the selected building. Destroy the previous document
// on every transition, including Escape, permission changes and late replies.
export function createResidentWork({api, getChat}) {
  const dialog = make('dialog');
  dialog.id = 'resident-work';
  dialog.setAttribute('aria-labelledby', 'resident-work-heading');
  const header = make('header'), heading = make('h2');
  heading.id = 'resident-work-heading';
  const owner = make('div'), title = make('div');
  title.append(owner, heading);
  const close = action('', () => dismiss());
  close.id = 'resident-work-close';
  header.append(title, close);
  const panel = make('div', undefined, 'rw-panel');
  const tools = make('footer');
  dialog.append(header, panel, tools);
  document.body.append(dialog);
  const interactive = window.desktop?.isElectron === true || window.desktop?.isTauri === true;
  let id = null, request, pinned, fromResults = false;
  const abort = () => { request?.abort(); request = null; };
  function clear() {
    abort();
    id = pinned = null;
    panel.replaceChildren();
    tools.replaceChildren();
  }
  function dismiss() {
    clear();
    if (dialog.open) dialog.close();
  }
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });
  function refreshAccess() {
    if (id && (!allow(getChat(id)) ||
      (pinned && (!getChat(id)?.workRevisions?.includes(pinned) ||
        ['starting','running','stopping'].includes(getChat(id)?.status))) || !(fromResults
      ? document.querySelector('#work-results[open], #work-horizon:not([hidden])')
      : document.querySelector('#village-detail[open]')))) dismiss();
  }
  document.addEventListener('close', event => {
    if (event.target.id === 'village-detail') refreshAccess();
  }, true);
  function note(text) {
    const p = make('p', text);
    p.setAttribute('role', 'status');
    return p;
  }
  async function show(file, source = false, activityId, noteVersion) {
    pinned=noteVersion || (file?.fromWork && readableNote(file) ? file.version : null);
    refreshAccess();
    if (!id || !dialog.open) return;
    abort();
    const current = request = new AbortController();
    const chat = getChat(id);
    owner.textContent = chat.characterName || chat.title;
    heading.textContent = file?.name || label('この建物の成果物', 'Work in this building');
    panel.replaceChildren(note(label('読み込み中…', 'Loading…')));
    tools.replaceChildren();
    const back = action(label('一覧に戻る', 'Back to files'), () => show());
    const reload = action(label('更新', 'Refresh'), () => show());
    reload.id = 'resident-work-refresh';
    back.id = 'resident-work-back';
    try {
      const reply = file
        ? await api('resident-work/open', {id, version:file.version, source}, current.signal)
        : await api('resident-work/list', {id}, current.signal);
      if (current.signal.aborted) return;
      refreshAccess();
      if (!id || !dialog.open) return;
      if (noteVersion) {
        const note=reply.files.find(f=>f.version===noteVersion && f.fromWork && readableNote(f));
        if (!note) throw Error();
        return show(note);
      }
      if (activityId && interactive) {
        const app = currentApp(getChat(id), file ? [file] : reply.files, activityId);
        if (!file && app) return show(app, false, activityId);
        if (file && !app) return show(); // A newer turn arrived while opening.
      }
      panel.replaceChildren();
      if (!file) {
        const list = make('ul');
        for (const item of reply.files) {
          const row = make('li'), meta = make('div');
          const when = new Date(item.modified).toLocaleString(getLocale(), {dateStyle:'short', timeStyle:'short'});
          const badge = item.fromWork ? label('作業で更新', 'Updated during work') : label('フォルダ内', 'In workspace');
          const kind = item.name.split('.').pop().toUpperCase();
          meta.append(make('strong', item.name), make('small', [badge, when, Math.ceil(item.size/1024)+' KB'].join(' · ')));
          row.append(make('span', kind, 'rw-kind'), meta);
          const app = item.kind === 'app';
          if (app && interactive) row.append(action(label('ソース', 'Source'), () => show(item, true)));
          const caption = app ? (interactive ? label('アプリを開く', 'Open app') : label('ソースを見る', 'View source')) : label('開く', 'Open');
          const open = action(caption, () => show(item, app && !interactive), true);
          open.dataset.openWork = item.version;
          open.setAttribute('aria-label', caption + ' · ' + item.name);
          row.append(open);
          list.append(row);
        }
        if (list.childElementCount) panel.append(list);
        else panel.append(note(label('まだ開ける成果物がありません。作業チャットで、単体で動く index.html の作成を依頼してみましょう。', 'No files to open yet. Ask this resident for a self-contained index.html in work chat.')));
        tools.append(note(interactive
          ? label('この会話の作業フォルダから表示します。単体のHTML、文章、画像に対応（各2 MBまで）。', 'From this chat’s workspace. Single-file HTML, text and images up to 2 MB each.')
          : label('ここでは文章、画像、HTMLのソースを表示します。HTMLの操作にはデスクトップ版を使います。', 'View text, images and HTML source here. Use the desktop edition to run an HTML app.')), reload);
      } else if (file.kind === 'app' && !source) {
        if (!interactive || !/^\/api\/resident-work\/view\/[0-9a-f-]{36}$/.test(reply.preview)) throw Error();
        const frame = make('iframe');
        frame.title = file.name;
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.referrerPolicy = 'no-referrer';
        frame.src = reply.preview;
        panel.append(frame);
        tools.append(note(label('外部通信を制限しています。閉じるとアプリ内の操作はリセットされます。', 'Network access is restricted. Closing resets the app.')), back);
      } else if (file.kind.startsWith('image/')) {
        if (!reply.content?.startsWith('data:'+file.kind+';base64,')) throw Error();
        const image = make('img');
        image.alt = file.name;
        image.src = reply.content;
        panel.append(image);
        tools.append(back);
      } else {
        if (!(file.fromWork && readableNote(file) && readingDesk(panel,reply.content,id,file.version)))
          panel.append(make('pre', reply.content));
        tools.append(back);
      }
      panel.scrollTop = 0;
    } catch (error) {
      if (current.signal.aborted) return;
      panel.replaceChildren(note(error.displayReason === 'work_busy'
        ? label('作業中です。終わったら更新してください。', 'Work in progress. Refresh when finished.')
        : label('開けませんでした。ファイルの変更や作業の許可を確認して、一覧を更新してください。', 'Unable to open. Check the file and work permission, then refresh.')));
      tools.replaceChildren(reload);
    }
  }
  return {
    refreshAccess,
    open(chatId, {activityId,noteVersion,fromResults:direct=false} = {}) {
      if (!allow(getChat(chatId))) return;
      id = chatId;
      fromResults = direct;
      close.textContent = direct ? label('閉じる','Close') : label('建物に戻る', 'Back to building');
      if (!dialog.open) dialog.showModal();
      void show(null, false, activityId,noteVersion);
    },
  };
}
