import {execFileSync} from 'node:child_process';

const models = ['encounters', 'team', 'growth', 'sharing', 'permissions',
  'village', 'drafts', 'history', 'parallel', 'twins', 'handoff', 'family', 'voice', 'parent', 'bundled', 'upbringing', 'beliefs', 'petitions', 'workVillage', 'workshop'];
for (const model of models) {
  const file = model + '.qnt';
  execFileSync('quint', ['typecheck', file], {stdio: 'inherit'});
  // The composition imports all five component suites. Run those only once.
  const filter = model === 'village' ? ['--match', '^village.*Test$'] : [];
  execFileSync('quint', ['test', file, '--backend=typescript', ...filter], {stdio: 'inherit'});
  // Bundle file and process checks require OS fixtures and run in test/local-bundled.test.mjs.
  if (model === 'bundled') continue;
  const test = model === 'encounters' ? 'conformance.mjs' : model + '.mjs';
  execFileSync(process.execPath, [test], {stdio: 'inherit', timeout: 60000});
}
