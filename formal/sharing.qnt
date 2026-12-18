// Two quests share a discovery ID. Each key can be credited only once.
// For the first key, either kind may arrive first. Writes are serialized.
module sharing {
  type State = { first: str, second: bool, count: int, revision: int, lit: bool, result: str }
  pure val initial = { first: "", second: false, count: 0, revision: 0, lit: false, result: "idle" }
  pure val events = Set("idea", "method", "otherQuest", "invalid", "extraField", "failSave", "restart")
  pure def advance(s: State, e: str): State =
    if (e == "restart") { ...s, result: "idle" }
    else if (e == "invalid" or e == "extraField") { ...s, result: "rejected" }
    else if (e == "failSave") { ...s, result: "failed" }
    else if (e == "otherQuest" and s.second) { ...s, result: "duplicate" }
    else if (e != "otherQuest" and s.first != "")
      { ...s, result: if (s.first == e) "duplicate" else "rejected" }
    else {
      ...s, first: if (e == "otherQuest") s.first else e,
      second: s.second or e == "otherQuest", count: s.count + 1,
      revision: s.revision + 1, lit: true, result: "added"
    }

  pure def safe(s: State): bool = and {
    Set("", "idea", "method").contains(s.first),
    s.count == (if (s.first == "") 0 else 1) + (if (s.second) 1 else 0),
    s.revision == s.count, s.lit == (s.count > 0),
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    t.first != s.first implies (s.first == "" and t.first == e),
    t.second != s.second implies (not(s.second) and e == "otherQuest"),
    (t.result == "added") == (t.count == s.count + 1),
    t.result != "added" implies { ...t, result: s.result } == s,
    (e == "invalid" or e == "extraField") implies t.result == "rejected",
    (s.first != "" and Set("idea", "method").contains(e) and e != s.first) implies t.result == "rejected",
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(5).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run independentTest = assert(reachable.exists(s => s.first == "method" and s.count == 2))
  run retryTest = assert(after(["failSave", "idea", "restart", "idea"]).result == "duplicate")
  run conflictTest = assert(after(["idea", "restart", "method"]).result == "rejected")
}
