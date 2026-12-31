import assert from 'node:assert/strict';
import {createTeamChat, teamChatRecipient} from '../public/village-team-chat.js';
import {villageControlTarget} from '../public/village-party-control.js';

// Minimal controls for the real form's render and submit handlers.
globalThis.document = {
  createElement: () => ({append() {}, replaceChildren() {}, setAttribute() {}}),
};
const chats = [{id: 'A'}, {id: 'B'}];
const members = chats.map(chat => ({conversationId: chat.id}));

export function teamForm() {
  let route = 'redA', blocked = false;
  const drafts = new Map([['A', 'alpha'], ['B', 'beta']]);
  const deliveries = [];
  const {render, element} = createTeamChat({
    target() {
      const squad = {
        id: route === 'blueA' ? 'blue' : 'red',
        leaderId: 'A', members, status: route === 'busy' ? 'running' : 'paused',
        details: {current: {conversationId: route === 'redB' ? 'B' : 'A'}},
      };
      const chat = teamChatRecipient(squad, route === 'missing' ? [] : chats);
      const permitted = Boolean(villageControlTarget({allSquads: [squad]}, squad.id));
      return chat && {squadId: squad.id, chat, permitted};
    },
    messaging: {
      read: id => ({draft: drafts.get(id) || '', reason: blocked ? 'Unavailable' : ''}),
      send(id, squad) {
        assert.ok(drafts.has(id), 'no duplicate delivery');
        deliveries.push(squad + id);
        drafts.delete(id);
      },
    },
  });
  render();
  return {
    async act(event) {
      if (event === 'render') render();
      else if (event === 'submit' || event === 'blocked') {
        blocked = event === 'blocked';
        await element.onsubmit({preventDefault() {}});
        blocked = false;
      } else route = event;
    },
    snapshot: () => [drafts.has('A'), drafts.has('B'), deliveries.at(-1) || ''],
  };
}
