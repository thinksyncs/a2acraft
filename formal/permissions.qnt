// One due, read-only scheduled chat, with one explicit rearm available.
// A claim records intent. Only a successful preflight may start a turn.
// Refusals group equivalent outcomes of the actual quota and scope checks.
module permissions {
  type State = { phase: str, enabled: bool, generation: int, starts: int, launched: bool }
  pure val initial = { phase: "pending", enabled: false, generation: 1, starts: 0, launched: false }
  pure val denied = Set("quota", "unknown", "expired", "apiKey", "broader", "otherRoot",
                        "otherProfile", "network", "approval", "stopped")
  pure val events = denied.union(Set("on", "off", "claim", "valid", "oldReceipt",
                                     "restart", "unconfirmed", "rearm"))
  pure def advance(s: State, e: str): State =
    if (e == "on" or e == "off") { ...s, enabled: e == "on" }
    else if (e == "claim" and s.enabled and s.phase == "pending") { ...s, phase: "starting" }
    else if (e == "restart" and (s.phase == "starting" or s.phase == "running"))
      { ...s, phase: "uncertain" }
    else if (e == "rearm" and s.generation == 1 and
             (s.phase == "blocked" or s.phase == "uncertain"))
      { ...s, phase: "pending", generation: 2, launched: false }
    else if (s.phase == "starting" and (denied.contains(e) or (e == "valid" and not(s.enabled))))
      { ...s, phase: "blocked" }
    else if (e == "valid" and s.phase == "starting" and s.enabled)
      { ...s, phase: "running", starts: s.starts + 1, launched: true }
    else s

  pure def safe(s: State): bool = and {
    s.starts <= s.generation,
    s.launched implies (s.phase == "running" or s.phase == "uncertain"),
    s.phase == "running" implies s.launched,
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    t.starts >= s.starts,
    t.starts > s.starts implies (e == "valid" and s.enabled and s.phase == "starting" and
      not(s.launched) and t.generation == s.generation and t.starts == s.starts + 1),
    t.generation != s.generation implies (e == "rearm" and t.phase == "pending"),
    (s.phase == "uncertain" or s.phase == "blocked") and e != "rearm" implies t.phase == s.phase,
    (e == "oldReceipt" or e == "unconfirmed") implies t == s,
    (denied.contains(e) and s.phase == "starting") implies t.phase == "blocked",
    (e == "restart" and Set("starting", "running").contains(s.phase)) implies t.phase == "uncertain",
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(11).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run confirmedTest = assert(reachable.exists(s => s.starts == 2 and s.generation == 2))
  run noReplayTest = assert(after(["on", "claim", "restart", "claim", "valid"]).starts == 0)
  run revokedTest = assert(after(["on", "claim", "off", "valid"]).phase == "blocked")
}
