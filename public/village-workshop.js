// One receipt per ordinary chat. Only counts and opaque IDs cross the
// persistence boundary. Line labels belong to the open document.
const versionId = value => typeof value==='string' && /^[0-9a-f]{64}$/.test(value);
export const readableNote = file => file?.kind==='text' && /\.(md|txt)$/i.test(file.name) &&
  file.size>0 && file.size<=128*1024;
export function canReadNotes(chat) {
  return !!chat?.id && !chat.project && chat.workMode==='work' &&
    chat.workPermitFor===chat.id && chat.workReadersFor===chat.id;
}

function owned(chat) {
  const r=chat.workshop;
  return r?.owner===chat.id && typeof r.turn==='string' && r.turn &&
    Number.isSafeInteger(r.total) && r.total>0 ? r : undefined;
}
export function delivery(chat, versions, note, report) {
  const turn=chat.activity?.id, old=owned(chat);
  if (!turn || typeof turn!=='string' || turn===old?.turn || !versions.length ||
      chat.status!=='completed' || chat.error || chat.project || chat.workMode!=='work' ||
      !chat.id || chat.workPermitFor!==chat.id || !versions.every(versionId)) return old;
  const receipt={owner:chat.id,turn,total:Math.min(Number.MAX_SAFE_INTEGER,(old?.total||0)+1)};
  if (versions.includes(note)) {
    receipt.note=note;
    if (report && canReadNotes(chat)) receipt.report=report;
  }
  return receipt;
}

// Call only for visible, authorized workshops. Do not attach an old report
// to a replacement document, even when its filename is identical.
export function workshopView(chat) {
  const r=owned(chat);
  if (!r || chat.project || chat.workMode!=='work' || chat.workPermitFor!==chat.id ||
      !Array.isArray(chat.workRevisions) || !chat.workRevisions.some(versionId)) return {};
  const result={deliveries:r.total};
  if (versionId(r.note) && chat.workRevisions.includes(r.note)) {
    result.note=r.note;
    if (canReadNotes(chat) && r.report) result.report=r.report;
  }
  return result;
}

export function organizeNote(source) {
  const sections=[], pending=[], groups=new Set();
  let lines=0, heading=0, fence='';
  const rows=source.split(/\r\n?|\n/);
  for (const [i,line] of rows.entries()) {
    const match=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (match && match[1][0]===fence[0] && match[1].length>=fence.length && !match[2].trim()) fence='';
      continue;
    }
    if (match) { fence=match[1]; continue; }
    if (!line.trim()) continue;
    const title=/^ {0,3}#{1,6}[ \t]+(.+)$/.exec(line)?.[1].trim();
    if (title) {
      heading=i+1;
      sections.push({line:heading,label:title.slice(0,120)});
      continue;
    }
    lines++;
    const item=/^\s*[-*+]\s+\[ \]\s+(.+)$/.exec(line)?.[1].trim();
    if (item) {
      if (heading) groups.add(heading);
      pending.push({line:i+1,label:item.slice(0,120)});
    }
  }
  return {sections,pending,report:{lines,heads:sections.length,left:pending.length,groups:groups.size}};
}

export function proposals(report) {
  const chapter=report.lines>=12;
  const queue=report.left>0;
  return {chapter,queue,conflict:chapter && queue && report.groups>=2 && report.heads>=2};
}
export function readingChoice(report,version,prior) {
  if (!versionId(version) || prior?.version!==version) return 'none';
  if (prior.mode==='sections' && report.heads>0) return 'sections';
  if (prior.mode==='pending' && report.left>0) return 'pending';
  return 'none';
}
