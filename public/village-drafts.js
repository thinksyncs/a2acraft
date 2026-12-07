export function draftPreview(text) {
  const limit = 80;
  const characters = Array.from(text.trim().replace(/\s+/gu, ' ').slice(0, (limit + 1) * 2));
  return characters.length > limit ? characters.slice(0, limit).join('') + '…' : characters.join('');
}

// The normal composer still works with one {conversationId: text} dictionary.
// Keep that dictionary alive across role switches so pending sends can finish
// against the author who submitted them.
export function createVillageDrafts(rows = []) {
  const roles = new Map();
  function group({owner, actorId, squadId}) {
    const key = JSON.stringify([owner, actorId]);
    if (!roles.has(key)) roles.set(key, {owner, actorId, squadId, texts: Object.create(null), requests: Object.create(null)});
    const role = roles.get(key);
    role.squadId = squadId;
    return role;
  }
  const forRole = role => group(role).texts;
  const requestsForRole = role => group(role).requests;
  function mergeRequests(rows) {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (typeof row?.owner !== 'string' || typeof row.actorId !== 'string' || typeof row.squadId !== 'string' ||
          typeof row.conversationId !== 'string' || !row.request?.requestId || typeof row.request.fingerprint !== 'string') continue;
      requestsForRole(row)[row.conversationId] = row.request;
    }
  }
  function pendingEntries(owner) {
    const rows = [];
    for (const role of roles.values()) {
      if (owner !== undefined && role.owner !== owner) continue;
      for (const [conversationId,request] of Object.entries(role.requests)) {
        rows.push({owner:role.owner,actorId:role.actorId,squadId:role.squadId,conversationId,request});
      }
    }
    return rows;
  }
  function merge(rows) {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || typeof row.owner !== 'string' || typeof row.actorId !== 'string' ||
          typeof row.squadId !== 'string' || typeof row.conversationId !== 'string' ||
          typeof row.text !== 'string' || !row.text) continue;
      const texts = forRole(row), current = texts[row.conversationId];
      if (!current) texts[row.conversationId] = row.text;
      else if (current !== row.text && !current.startsWith(row.text + '\n\n')) texts[row.conversationId] = row.text + '\n\n' + current;
    }
  }
  function entries(owner) {
    const result = [];
    for (const {owner: author, actorId, squadId, texts} of roles.values()) {
      if (owner !== undefined && author !== owner) continue;
      for (const [conversationId, text] of Object.entries(texts)) {
        if (typeof text === 'string' && text) result.push({owner: author, actorId, squadId, conversationId, text});
      }
    }
    return result;
  }
  merge(rows);
  return {forRole, entries, merge, requestsForRole, pendingEntries, mergeRequests};
}
