// Map movement uses the current profile's projected formations. A landmark,
// a saved selection, or a conversation ID alone cannot identify a movable team.
const availableStatuses = new Set(["waiting", "paused", "completed", "cancelled"]);
const busyStatuses = new Set(["running", "stopping", "starting", "gathering"]);

export function controlledResidentId(squadId) {
  return typeof squadId === "string" && squadId.startsWith("resident:") ? squadId.slice(9) : null;
}

// The map and the server both resolve this projection from the current profile.
export function residentControlTarget(activities, conversationId, residents, {retain = false} = {}) {
  const resident = residents?.find(person => person.conversationId === conversationId);
  // While replying in their own chat the selected resident keeps their seat.
  // A new takeover must wait for the turn to finish.
  if (!resident || (resident.activity === "working" && !retain)) return null;
  const squads = activities?.allSquads || [];
  if (squads.some(squad => busyStatuses.has(squad.status) &&
    squad.members.some(member => member.conversationId === conversationId))) return null;

  const home = activities?.protagonist;
  if (home?.leaderId === conversationId && !home.activityId) return home;
  const led = squads.filter(squad => squad.leaderId === conversationId && availableStatuses.has(squad.status));
  if (led.length === 1) return led[0];

  // A resident can lead several saved quest records. Selecting the person
  // should not select an arbitrary quest or bring its companions along.
  const {name, title, seed, appearance} = resident;
  return {id: "resident:" + conversationId, leaderId: conversationId, name, seed,
    status: "exploring", motion: "exploring",
    members: [{conversationId, name, title, seed, appearance, isLeader: true, role: "村人"}]};
}

export function villageControlTarget(activities, squadId, residents, options) {
  if (typeof squadId !== "string" || !squadId) return null;
  const residentId = controlledResidentId(squadId);
  if (residentId !== null) {
    const target = residentControlTarget(activities, residentId, residents, options);
    return target?.id === squadId ? target : null;
  }

  const ownParty = squadId === "protagonist";
  const squad = ownParty
    ? activities?.protagonist
    : activities?.allSquads?.find(candidate => candidate.id === squadId);
  if (squad?.id !== squadId || (!ownParty && !availableStatuses.has(squad.status))) return null;

  // The projector resolves the roster against this profile's current chats.
  // Never use a substitute leader when a chat disappears during a refresh.
  if (!squad.leaderId || !squad.members?.some(member => member.conversationId === squad.leaderId)) return null;
  return squad;
}
