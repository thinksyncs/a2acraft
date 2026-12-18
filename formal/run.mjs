import {execFileSync} from 'node:child_process';

const models = ['encounters', 'team', 'growth', 'sharing', 'permissions'];
for (const model of models) {
  const file = model + '.qnt';
  execFileSync('quint', ['typecheck', file], {stdio: 'inherit'});
  execFileSync('quint', ['test', file, '--backend=typescript'], {stdio: 'inherit'});
  const test = model === 'encounters' ? 'conformance.mjs' : model + '.mjs';
  execFileSync(process.execPath, [test], {stdio: 'inherit', timeout: 60000});
}
