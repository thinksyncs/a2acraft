import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {githubHelpMessage,normalizedRepositoryRemote,projectCommandEnvironment,projectGithubExecutable,projectPullRequestBody,ProjectWorkspaces} from '../project-workspaces.mjs';

test('Project commands discard inherited Git/SSH overrides and disable external SSH transport',()=>{
 const source={PATH:'/usr/bin:/bin',GH_TOKEN:'fixture-only',GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.sshCommand',GIT_CONFIG_VALUE_0:'unexpected-command',GIT_CONFIG_PARAMETERS:'unexpected',GIT_CONFIG:'/tmp/untrusted-config',GIT_DIR:'/tmp/other-repo',GIT_WORK_TREE:'/tmp/other-worktree',GIT_SSH_COMMAND:'unexpected-command',SSH_AUTH_SOCK:'/tmp/agent',GCM_INTERACTIVE:'always',NODE_OPTIONS:'--require untrusted',BASH_ENV:'/tmp/startup'};
 const env=projectCommandEnvironment(source);
 assert.equal(env.PATH,source.PATH);assert.equal(env.GH_TOKEN,source.GH_TOKEN);
 for(const key of ['GIT_CONFIG_COUNT','GIT_CONFIG_KEY_0','GIT_CONFIG_VALUE_0','GIT_CONFIG_PARAMETERS','GIT_CONFIG','GIT_DIR','GIT_WORK_TREE','SSH_AUTH_SOCK','NODE_OPTIONS','BASH_ENV'])assert.equal(env[key],undefined,key);
 for(const [key,value] of Object.entries({GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_SYSTEM:'/dev/null',GIT_CONFIG_GLOBAL:'/dev/null',GIT_SSH:'/usr/bin/false',GIT_SSH_COMMAND:'/usr/bin/false',GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'}))assert.equal(env[key],value,key);
 assert.equal(source.GIT_SSH_COMMAND,'unexpected-command','the caller environment stays unchanged');
});

test('Known GitHub remotes become HTTPS; other SSH transports and credentials are rejected',()=>{
 for(const remote of ['git@github.com:sample/project.git','ssh://git@github.com/sample/project.git','https://github.com/sample/project','https://github.com/sample/project.git'])assert.equal(normalizedRepositoryRemote(remote),'https://github.com/sample/project.git');
 for(const remote of ['git@example.com:sample/project.git','ssh://git@example.com/sample/project.git','git+ssh://github.com/sample/project.git','https://token@github.com/sample/project.git','ext::unexpected-command','ssh://git@github.com:2222/sample/project.git'])assert.throws(()=>normalizedRepositoryRemote(remote),remote);
 assert.equal(normalizedRepositoryRemote('/tmp/local-repository'),'/tmp/local-repository');
});

test('Finder-launched projects resolve the current PATH before standard Apple Silicon and Intel installations',()=>{
 const available=new Set(['/custom/gh','/opt/homebrew/bin/gh','/usr/local/bin/gh']);
 const resolve=(searchPath,platform='darwin')=>projectGithubExecutable(undefined,platform,searchPath,file=>available.has(file));
 assert.equal(resolve('/usr/bin:/custom:/bin'),'/custom/gh');
 assert.equal(resolve('/usr/bin:/bin'),'/opt/homebrew/bin/gh');
 available.delete('/opt/homebrew/bin/gh');available.add('local/gh');
 assert.equal(resolve('local::/usr/bin:/bin'),'/usr/local/bin/gh');
 assert.equal(resolve('/usr/bin:/bin','linux'),'gh');
 assert.equal(projectGithubExecutable('/custom configured path/gh','darwin'),'/custom configured path/gh');
});

test('private GitHub HTTPS clones and pushes use the same explicitly configured CLI as API requests',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'village-helper-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const gh=path.join(dir,"gh fixture 'with spaces'"),ws=new ProjectWorkspaces(dir,{gh});
 await writeFile(gh,"#!/bin/sh\nprintf '%s\\n' \"$@\" > called\ncat > credential-request\nprintf 'username=fixture\\npassword=fixture-only\\n'\n",{mode:0o700});
 // Feed the Git credential protocol locally. Neither Git nor the fixture contacts a host.
 assert.match(await ws.git(dir,['-c',"alias.readcredential=!printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill",'readcredential']),/username=fixture/);
 assert.equal(await readFile(path.join(dir,'called'),'utf8'),'auth\ngit-credential\nget\n');
 assert.match(await readFile(path.join(dir,'credential-request'),'utf8'),/host=github\.com/);
 assert.equal(ws.gh,gh);
 await rm(path.join(dir,'called'));
 await assert.rejects(ws.git(dir,['-c',"alias.readcredential=!printf 'protocol=https\\nhost=example.invalid\\n\\n' | git credential fill",'readcredential']));
 await assert.rejects(readFile(path.join(dir,'called')),{code:'ENOENT'});
});

test('missing CLI and expired sign-in give a retry path without exposing provider diagnostics',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'village-cli-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const gh=path.join(dir,'gh'),ws=new ProjectWorkspaces(dir,{gh});
 await assert.rejects(ws.command(ws.gh,['api','user'],dir),error=>githubHelpMessage(error)===error.message&&error.message.includes('https://cli.github.com/'));
 await assert.rejects(ws.git(dir,['-c',"alias.readcredential=!printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill",'readcredential']),{code:'github-cli-missing'});
 await writeFile(gh,"#!/bin/sh\nprintf 'HTTP 401: Bad credentials (fixture diagnostic)\\n' >&2\nexit 1\n",{mode:0o700});
 await assert.rejects(ws.command(ws.gh,['api','user'],dir),error=>error.code==='github-login-required'&&error.message.includes('gh auth login')&&!error.message.includes('fixture diagnostic'));
});

test('PR bodies accept only fixed verified publication metadata',()=>{
 const secret='agent-output-must-not-be-published';
 const body=projectPullRequestBody({commit:'a'.repeat(40),digest:'b'.repeat(64),summary:secret});
 assert.match(body,/Commit: `a{40}`/);assert.match(body,/Patch SHA-256: `b{64}`/);assert.doesNotMatch(body,new RegExp(secret));
 assert.throws(()=>projectPullRequestBody({commit:secret}),/コミット/);
 assert.throws(()=>projectPullRequestBody({digest:secret}),/ダイジェスト/);
 assert.throws(()=>projectPullRequestBody({commit:{toString:()=> 'a'.repeat(40)}}),/コミット/);
});

test('local PR publication excludes agent reports and check commands from its fixed body',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'village-pr-body-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const ws=new ProjectWorkspaces(dir),project={id:'project-1',name:'Publish verified change',goal:'User-authored goal'};
 const repo={id:'r1',github:'sample/project',remote:'https://github.com/sample/project.git',base:'main'};
 const cwd=path.join(dir,'work');await mkdir(ws.directory(project.id),{recursive:true});await mkdir(cwd);
 const secret='agent-output-must-not-be-published';let createArgs;
 ws.git=async(_cwd,args)=>{assert.equal(args[0],'push');return '';};
 ws.command=async(_file,args)=>{
  if(args[0]==='pr'&&args[1]==='list')return '[]';
  if(args[0]==='pr'&&args[1]==='create'){createArgs=args;return 'https://github.com/sample/project/pull/7';}
  throw Error('Unexpected command');
 };
 const url=await ws.publish(project,repo,{workspace:cwd,branch:'village/project-1/verify-r1',output:secret,checks:[{command:'printf '+secret,exitCode:0}]});
 const bodyFile=createArgs[createArgs.indexOf('--body-file')+1],body=await readFile(bodyFile,'utf8');
 assert.equal(url,'https://github.com/sample/project/pull/7');assert.equal(body,projectPullRequestBody());
 assert.doesNotMatch(body,new RegExp(secret));assert.doesNotMatch(body,/User-authored goal/);
 assert.deepEqual(createArgs.slice(createArgs.indexOf('--base'),createArgs.indexOf('--body-file')),['--base','main','--head','village/project-1/verify-r1','--title','Publish verified change']);
});
