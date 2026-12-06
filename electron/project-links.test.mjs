import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {TodoStore} from "../todos.mjs";
import {isRegisteredProjectLink,isRegisteredHandoffLink,registeredProjectLink} from "./project-links.mjs";

test("Desktop opens exact saved artifacts and project PRs without widening the login allowlist", () => {
  const artifacts = {
    items: [
      { kind: "preview", target: "http://127.0.0.1:5132/" },
      { kind: "tool", target: "https://example.com/my-tool" },
    ],
  };
  const projects = {
    items: [
      { pullRequests: [{ url: "https://github.com/owner/repo/pull/1" }] },
    ],
  };
  for (const url of [
    "http://127.0.0.1:5132/",
    "https://example.com/my-tool",
    "https://github.com/owner/repo/pull/1",
  ])
    assert(isRegisteredProjectLink(url, artifacts, projects));
  for (const url of [
    "http://127.0.0.1:5132/admin",
    "https://example.com/",
    "https://github.com/owner/repo/pull/2",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://169.254.169.254/",
  ])
    assert(!isRegisteredProjectLink(url, artifacts, projects));
  for (const target of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://user:secret@example.com/",
  ])
    assert(
      !isRegisteredProjectLink(
        target,
        { items: [{ kind: "preview", target }] },
        projects,
      ),
    );
});

test("saved check and release evidence open only for the matching repository", () => {
  const pr = "https://github.com/example/app/pull/9", run = "https://github.com/example/app/actions/runs/3";
  const sha = "a".repeat(40), other = "https://github.com/unrelated/repository/actions/runs/3";
  const project = {items:[{pullRequests:[{url:pr, github:{headSha:sha, ci:{checks:[{url:run},{url:other}]},
    delivery:{evidence:[{url:run+"/artifacts/4"}]}}}]}]};
  for (const url of [pr+"/files",pr+"/commits/"+sha,run,run+"/artifacts/4"])
    assert(isRegisteredProjectLink(url, {}, project));
  for (const url of [other,run+"/artifacts/5",pr+"/commits/"+"b".repeat(40),run.replace("github.com","github.com:8443")])
    assert(!isRegisteredProjectLink(url, {}, project));
});

test("the desktop opens only the specific document registered on the current completed TODO run", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "a2acraft-handoff-links-"));
  t.after(() => rm(directory,{recursive:true,force:true}));
  const store = await new TodoStore(directory).load();
  const task = {id:"task",title:"Release",status:"done",runs:[{id:"run",status:"completed"}]};
  await store.mutate(state => state.items.push(task));
  const stored = "HTTPS://DOCS.Example.test:443/手順?version=2#公開", href = new URL(stored).href;
  const proof = {id:"task",runId:"run",kind:"releaseGuide",version:"v2",source:"Operator",title:"Guide",url:stored};
  await store.registerHandoffDocument(proof);
  await writeFile(path.join(directory,"world-artifacts.json"),'{"items":{}}');
  await writeFile(path.join(directory,"projects.json"),'{');
  assert.equal(await registeredProjectLink(directory,href),true);
  for (const other of [href.split("#")[0],href.replace("version=2","version=1"),"https://docs.example.test/","https://elsewhere.test/"]) {
    assert.equal(await registeredProjectLink(directory,other),false,other);
  }
  await store.mutate(state => state.items[0].runs.push({id:"retry",status:"running"}));
  assert.equal(await registeredProjectLink(directory,href),false);
});

test("incomplete, inaccessible, or malformed TODO receipts never authorize a desktop link", () => {
  const url="https://docs.example.test/proof", doc={kind:"verification",source:"QA",version:"1",title:"Result",url};
  const record=(document,taskStatus="done",runStatus="completed")=>({version:1,items:[null,{status:taskStatus,runs:[{status:runStatus,handoff:{documents:[null,document]}}]}]});
  assert.equal(isRegisteredHandoffLink(url,record(doc)),true);
  for (const changed of [{kind:"other"},{source:""},{version:null},{title:null},{status:"unavailable"},{sourceAccess:"denied"}]) {
    assert.equal(isRegisteredHandoffLink(url,record({...doc,...changed})),false);
  }
  for (const invalid of ["file:///tmp/guide","http://127.0.0.1/doc","https://name:secret@docs.example.test/proof"]) {
    assert.equal(isRegisteredHandoffLink(invalid,record({...doc,url:invalid})),false);
  }
  assert.equal(isRegisteredHandoffLink(url,record({...doc,url:"https://docs.example.test/\nproof"})),false);
  assert.equal(isRegisteredHandoffLink(url,record(doc,"todo")),false);
  assert.equal(isRegisteredHandoffLink(url,record(doc,"done","paused")),false);
});
