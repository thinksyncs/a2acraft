import test from 'node:test';
import assert from 'node:assert/strict';
import {successfulChecks,verificationReceipt} from '../projects.mjs';

const cwd='/trusted/project';
const check=(command,exitCode=0,location=cwd)=>({command,exitCode,verification:verificationReceipt(command,location)});

test('verification receipts reject keyword-bearing no-ops and shell composition',()=>{
 for(const command of ['/bin/true test','npm --version build','npm run test --if-present','printf test','node --test --help','node --test; /bin/true']){
  assert.equal(verificationReceipt(command,cwd),null);
  assert.equal(successfulChecks([check(command)],cwd),false);
 }
});

test('verification receipts bind exact test runners to their working directory',()=>{
 for(const command of ['node --test addition.test.mjs','npm test',"bash -lc 'npm run lint'"]){
  const receipt=verificationReceipt(command,cwd);
  assert.ok(receipt);assert.equal(receipt.cwd,cwd);assert.equal(successfulChecks([check(command)],cwd),true);
 }
 assert.equal(successfulChecks([check('node --test addition.test.mjs',0,'/other/project')],cwd),false);
 assert.equal(successfulChecks([{...check('npm test'),verification:{version:1,executable:'npm',args:['test'],action:'test',cwd:'/forged'}}],cwd),false);
 assert.equal(successfulChecks([check('npm test',1)],cwd),false);
});
