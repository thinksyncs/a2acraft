import test from "node:test";
import assert from "node:assert/strict";
import { residentAppearance, residentSeed } from "../public/character-appearance.js";
import { projectVillage } from "../public/village-model.js";
import { projectVillageActivities } from "../public/village-activity.js";
import { residentControlTarget, villageControlTarget } from "../public/village-party-control.js";

const chats = [{ id: "leader" }, { id: "member" }];
const party = {
  leaderId: "leader",
  members: chats.map(chat => ({ conversationId: chat.id, role: "担当" })),
};
const selection = "todo:map-request";

function project(status, localChats = chats) {
  const todo = { id: "map-request", status: "todo", assignee: { type: "party" } };
  const state = { party: { party }, todos: { items: [todo] } };
  if (status !== "waiting") {
    todo.status = "doing";
    state.party.quest = { id: "map-run", status, party, link: { todoId: todo.id } };
    todo.runs = [{ id: "run", questId: "map-run", status, party }];
  }
  return projectVillageActivities(state, localChats);
}

test("map control resolves the current waiting, paused or returned formation by its exact ID", () => {
  for (const status of ["waiting", "paused", "completed", "cancelled"]) {
    const activities = project(status);
    assert.equal(villageControlTarget(activities, selection), activities.allSquads[0], status);
    assert.equal(villageControlTarget(activities, "protagonist"), activities.protagonist);
    assert.equal(villageControlTarget(activities, "leader"), null);
    assert.equal(villageControlTarget(activities, "todo:elsewhere"), null);
  }
});

test("another team's active work and unavailable work records cannot be taken over", () => {
  for (const status of ["running", "stopping", "starting", "gathering", "blocked", "uncertain"]) {
    assert.equal(villageControlTarget(project(status), selection), null, status);
  }
});

test("rechecking a stale selection cannot substitute another member for a missing local leader", () => {
  const full = project("paused");
  assert.ok(villageControlTarget(full, selection));
  const withoutLeader = project("paused", [{ id: "member" }]);
  assert.equal(withoutLeader.allSquads[0].members.length, 1);
  assert.equal(villageControlTarget(withoutLeader, selection), null);
  assert.equal(villageControlTarget(withoutLeader, "protagonist"), null);
  assert.equal(villageControlTarget(projectVillageActivities({}, chats), selection), null);
});

test("a resident can take the lead alone without changing the saved party or inheriting its history", () => {
  const locals = chats.map(chat => ({...chat, messages: [{role: "user", text: "private conversation"}]}));
  const {residents} = projectVillage(locals);
  const activities = project("waiting", locals);
  const actor = residentControlTarget(activities, "member", residents);
  assert.equal(actor.id, "resident:member");
  assert.deepEqual(actor.members.map(member => [member.conversationId, member.isLeader, member.appearance]),
    [["member", true, residents[1].appearance]]);
  assert.equal(actor.leaderId, "member");
  assert.doesNotMatch(JSON.stringify(actor), /private conversation/);
  assert.deepEqual(villageControlTarget(activities, actor.id, residents), actor);
  assert.equal(residentControlTarget(activities, "leader", residents), activities.protagonist);
  assert.equal(activities.protagonist.leaderId, "leader");
  assert.equal(villageControlTarget(activities, "resident:leader", residents), null);
  assert.equal(villageControlTarget(activities, actor.id, residents.slice(0, 1)), null);
  for (const status of ["running", "stopping"]) {
    assert.equal(residentControlTarget(project(status, locals), "member", residents), null, status);
    assert.equal(villageControlTarget(project(status, locals), actor.id, residents, {retain:true}), null, status);
  }
  for (const status of ["starting", "gathering"]) {
    const boardDispatch = {active: {id: "board-job", status, selection: {party}}};
    const assembling = projectVillageActivities({boardDispatch}, locals);
    assert.equal(residentControlTarget(assembling, "member", residents), null, status);
  }
  locals[1].status = "running";
  const replying = projectVillage(locals).residents;
  assert.equal(villageControlTarget(activities, actor.id, replying), null);
  assert.deepEqual(villageControlTarget(activities, actor.id, replying, {retain:true}), actor);
  assert.equal(villageControlTarget(activities, actor.id, [], {retain:true}), null);
});

test("a resident reuses a single available led formation but does not assume an ambiguous quest", () => {
  const locals = [{id: "leader", messages: [{role: "user", text: "First message"}]}];
  const {residents} = projectVillage(locals);
  const todos = {items: [{id: "one", status: "todo", assignee: {type: "chat", conversationId: "leader"}}]};
  const resolve = () => residentControlTarget(projectVillageActivities({todos}, locals), "leader", residents);
  assert.equal(resolve().id, "todo:one");
  todos.items.push({...todos.items[0], id: "two"});
  assert.equal(resolve().id, "resident:leader");
});

test("a resident keeps the same portrait in a formation after changing roles", () => {
  const localChats = chats.map(chat => ({
    ...chat, title: chat.id, messages: [{ role: "user", text: "Plan an island walk." }],
  }));
  const appearances = people => Object.fromEntries(
    people.map(person => [person.conversationId, person.appearance]),
  );
  const expected = Object.fromEntries(localChats.map(chat => [
    chat.id, residentAppearance(residentSeed(chat.id)),
  ]));
  assert.notEqual(expected.leader, expected.member);
  assert.deepEqual(appearances(projectVillage(localChats).residents), expected);

  for (const roles of [["mage", "priest"], ["priest", "mage"]]) {
    const members = localChats.map((chat, i) => ({ conversationId: chat.id, role: roles[i] }));
    const activities = projectVillageActivities({ party: { party: { ...party, members } } }, localChats);
    assert.deepEqual(appearances(activities.protagonist.members), expected);
  }
});
