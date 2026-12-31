import {compare} from './check.mjs';
import {teamForm} from './team-form.mjs';

async function observe(_, trace) {
  const form = teamForm();
  for (const event of trace) await form.act(event);
  return form.snapshot();
}

await compare('team', ['draftA', 'draftB', 'sent'], {
  same: ['submit', 'submit'],
  workerChanged: ['redB', 'submit'],
  sameWorkerDifferentSquad: ['blueA', 'submit'],
  secondClick: ['redB', 'submit', 'submit'],
  switched: ['blueA', 'render', 'submit'],
  busy: ['busy', 'submit'],
  disappeared: ['missing', 'submit'],
  offline: ['blocked'],
  independent: ['submit', 'redB', 'render', 'submit'],
}, observe);
