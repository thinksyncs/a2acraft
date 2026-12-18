// One encounter ID for an unordered pair within its cooldown window.
// The journal and the TODO store are separate. An admitted write can finish
// after opt-out. Starting work and receiving its receipt are separate too.
module encounters {
  type State = {
    phase: str, enabled: bool, agreed: bool, writing: bool, saves: int, starts: int
  }
  pure val initial = {
    phase: "idle", enabled: true, agreed: false, writing: false, saves: 0, starts: 0
  }
  pure val events = Set(
    "contact", "reverseContact", "propose", "noTask", "agree", "decline", "fail",
    "write", "commit", "launch", "blocked", "receipt", "off", "on", "restart"
  )
  pure def active(s: State): bool =
    Set("talking", "proposed", "pending", "saving", "created", "running").contains(s.phase)

  // Try every event at every point, including duplicate and late deliveries.
  pure def advance(s: State, e: str): State =
    if (e == "on") { ...s, enabled: true }
    else if (e == "off" or e == "restart") {
      ...s,
      enabled: s.enabled and e != "off",
      phase: if (active(s)) "interrupted" else s.phase,
      writing: s.writing and e != "restart"
    }
    else if (e == "commit" and s.writing) {
      ...s, writing: false, saves: s.saves + 1,
      phase: if (s.phase == "saving") "created" else s.phase
    }
    else if (not(s.enabled)) s
    else if ((e == "contact" or e == "reverseContact") and s.phase == "idle")
      { ...s, phase: "talking" }
    else if (e == "propose" and s.phase == "talking") { ...s, phase: "proposed" }
    else if ((e == "noTask" and s.phase == "talking") or
             (e == "decline" and s.phase == "proposed")) { ...s, phase: "closed" }
    else if (e == "agree" and s.phase == "proposed")
      { ...s, phase: "pending", agreed: true }
    else if (e == "write" and s.phase == "pending")
      { ...s, phase: "saving", writing: true }
    else if (e == "launch" and s.phase == "created")
      { ...s, phase: "running", starts: s.starts + 1 }
    else if (e == "receipt" and s.phase == "running") { ...s, phase: "done" }
    else if ((e == "blocked" and s.phase == "created") or (e == "fail" and active(s)))
      { ...s, phase: "failed", writing: false }
    else s

  pure def safe(s: State): bool = and {
    s.starts <= s.saves, s.saves <= 1,
    (s.writing or s.saves > 0) implies s.agreed,
    not(s.enabled) implies not(active(s)),
    s.phase == "closed" implies (not(s.agreed) and s.saves == 0),
  }

  pure def legal(s: State, e: str, t: State): bool = and {
    t.enabled == (e == "on" or (s.enabled and e != "off")),
    (not(s.enabled) and e != "on" and e != "commit" and e != "restart") implies s == t,
    t.agreed != s.agreed implies (e == "agree" and s.phase == "proposed" and s.enabled),
    (t.writing and not(s.writing)) implies (s.enabled and s.phase == "pending" and e == "write"),
    t.saves > s.saves implies (s.writing and e == "commit"),
    t.starts > s.starts implies (s.enabled and s.phase == "created" and s.saves == 1 and e == "launch"),
    t.saves >= s.saves, t.starts >= s.starts,
    Set("closed", "done", "failed", "interrupted").contains(s.phase) implies
      (t.phase == s.phase and t.starts == s.starts),
    (active(s) and (e == "restart" or e == "off")) implies t.phase == "interrupted",
    (s.phase != "idle" and (e == "contact" or e == "reverseContact")) implies s == t,
  }

  // Breadth-first expansion. The depth is a budget, never an assumption:
  // closureTest fails if even one successor is missing at this depth.
  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(9).fold(Set(initial), (acc, i) => expand(acc))
  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))

  // Positive witnesses prevent a model that simply does nothing from passing.
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))
  pure val saving = ["contact", "propose", "agree", "write"]
  run successTest = assert(reachable.contains(
    { ...initial, phase: "done", agreed: true, saves: 1, starts: 1 }))
  run declinedTest = assert(after(["contact", "propose", "decline", "agree", "write"]).phase == "closed")
  run disabledTest = assert(after(saving.concat(["off", "commit", "launch"])) ==
    { ...initial, phase: "interrupted", enabled: false, agreed: true, saves: 1 })
  run lateCommitTest = assert(after(saving.concat(["off", "on", "commit", "launch"])) ==
    { ...initial, phase: "interrupted", agreed: true, saves: 1 })
  run noReplayTest = assert(after(saving.concat(["commit", "restart", "launch"])) ==
    { ...initial, phase: "interrupted", agreed: true, saves: 1 })
  run lateReceiptTest = assert(after(saving.concat(["commit", "launch", "off", "receipt"])) ==
    { ...initial, phase: "interrupted", enabled: false, agreed: true, saves: 1, starts: 1 })
}
