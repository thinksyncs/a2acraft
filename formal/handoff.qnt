// Start with an offered local draft and an unconsumed confirmation for
// file work in chat A. The elapsed times are measured from this instant.
module handoff {
  type State = { age: int, offer: bool, copied: bool, pending: bool, used: int, work: bool }
  pure val initial = {age: 0, offer: true, copied: false, pending: true, used: 0, work: false}
  pure val mismatch = Set("account", "actor", "squad", "chat", "sending", "occupied")
  pure val events = mismatch.union(Set("copy", "approve", "revoke", "otherChat", "terminal",
                                       "restart", "minute", "fiveMinutes", "dismiss"))
  pure def advance(s: State, e: str): State =
    if (e == "minute" and s.age == 0) { ...s, age: 1, pending: false }
    else if (e == "fiveMinutes") { ...s, age: 5, pending: false, offer: false }
    else if (mismatch.contains(e) or e == "dismiss") { ...s, offer: false }
    else if (e == "copy" and s.offer) { ...s, offer: false, copied: true }
    else if (e == "approve" and s.pending) { ...s, pending: false, used: s.used + 1, work: true }
    else if (e == "revoke") { ...s, pending: false, work: false }
    else if (e == "restart") { ...s, pending: false, offer: false }
    else s

  pure def safe(s: State): bool = and {
    s.offer implies (s.age < 5 and not(s.copied)),
    s.pending implies (s.age == 0 and s.used == 0),
    s.used <= 1, s.work implies s.used == 1,
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    (t.copied != s.copied) implies (e == "copy" and s.offer and s.age < 5),
    (t.work != s.work) implies (if (t.work) e == "approve" and s.pending else e == "revoke"),
    t.used != s.used implies (e == "approve" and s.pending and s.age == 0),
    (e == "terminal" or e == "otherChat") implies s == t,
    (mismatch.contains(e) or e == "dismiss") implies (not(t.offer) and t.pending == s.pending),
    e == "restart" implies (not(t.pending) and not(t.offer) and t.work == s.work),
    e == "minute" implies (not(t.pending) and s.offer == t.offer),
    e == "fiveMinutes" implies (not(t.pending) and not(t.offer)),
  }
  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(6).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run separateClocksTest = assert(after(["minute", "approve", "copy"]).copied)
  run persistentChoiceTest = assert(after(["approve", "restart", "fiveMinutes"]).work)
  run revokedTest = assert(not(after(["approve", "revoke", "approve"]).work))
}
