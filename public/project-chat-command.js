import {conversationProjectId} from './conversation-history.js';

// Project job transcripts have their own question/answer controls. Commands
// belong to personal conversations, including ones placed in a district later.
export function commandProjectId(chat, links) {
  return chat && !chat.project ? conversationProjectId(chat, links) : '';
}

export function projectChatInstruction(text) {
  const raw = typeof text === 'string' ? text.trim() : '';
  const status = raw.replace(/[。.!！?？]+$/u, '').trim();
  if (/^(?:状況(?:は|を確認(?:して)?)?|進捗(?:は|を確認(?:して)?)?|status|project status)$/iu.test(status)) return {action:'status'};
  // A trailing question mark changes intent. Do not strip it from a write.
  const line = raw.replace(/[。.!！]+$/u, '').trim();
  const prefix = /^(?:PR\s*#?\s*|#)([1-9]\d{0,8})\s*(?:を|の)?\s*/iu.exec(line);
  const request = prefix ? line.slice(prefix[0].length) : line;
  const numberedEnglish = !prefix && /^(merge|fix ci)(?:\s+for)?\s+(?:PR\s*#?\s*|#)([1-9]\d{0,8})$/iu.exec(request);
  const actionText = numberedEnglish ? numberedEnglish[1] : request;
  const number = prefix ? Number(prefix[1]) : numberedEnglish ? Number(numberedEnglish[2]) : null;
  if (/^(?:マージして(?:ください)?|merge(?:\s+(?:it|this(?:\s+pr)?))?)$/iu.test(actionText)) return {action:'merge', number};
  if (/^(?:CI(?:エラー)?(?:を|の)?修正(?:して(?:ください)?)?|fix ci)$/iu.test(actionText)) return {action:'repair', number};
  return null;
}

export function projectChatTarget(project, instruction) {
  if (!instruction || instruction.action === 'status') return null;
  const candidates = [];
  for (const pr of project.pullRequests || []) {
    const repo = project.repositories.find(item => item.id === pr.repoId);
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/iu.exec(pr.url || '');
    if (!match || repo?.github?.toLowerCase() !== match[1].toLowerCase()) return null;
    const number = Number(match[2]), snapshot = pr.github;
    if (instruction.number !== null && instruction.number !== number) continue;
    // An unobserved PR is a possible destination. Silently filtering it out
    // could direct an unnumbered instruction to a different repository.
    const observedAt = snapshot?.fetchedAt && new Date(snapshot.fetchedAt).getTime();
    const recent = Number.isFinite(observedAt) && Date.now() - observedAt <= 300000;
    if (instruction.number === null && !snapshot?.stale && recent && ['closed','merged'].includes(snapshot?.state)) continue;
    candidates.push({repo,number,snapshot});
  }
  if (candidates.length !== 1) return null;
  const {repo, number, snapshot} = candidates[0];
  if (snapshot?.state !== 'open' || snapshot.stale || snapshot.number !== number || !/^[a-f\d]{40}$/i.test(snapshot.headSha)) return null;
  return {projectId:project.id, repoId:repo.id, number, headSha:snapshot.headSha, repository:repo.github, base:snapshot.baseRef};
}
