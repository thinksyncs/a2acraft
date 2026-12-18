// Both workers have independent drafts. A second squad can share worker A.
// The visible card may be stale until the submit handler refreshes it.
module team {
  type State = { shown: str, live: str, draftA: bool, draftB: bool, sent: str }
  pure val initial = { shown: "redA", live: "redA", draftA: true, draftB: true, sent: "" }
  pure val events = Set("redA", "redB", "blueA", "busy", "missing", "render", "submit", "blocked")
  pure val routes = Set("redA", "redB", "blueA")
  pure def advance(s: State, e: str): State =
    if (e == "render" or e == "blocked") { ...s, shown: s.live }
    else if (e != "submit") { ...s, live: e }
    else if (s.shown != s.live or not(routes.contains(s.live))) { ...s, shown: s.live }
    else if (s.live == "redB" and s.draftB) { ...s, sent: s.live, draftB: false }
    else if (s.live != "redB" and s.draftA) { ...s, sent: s.live, draftA: false }
    else s

  pure def safe(s: State): bool = and {
    s.sent == "redB" implies not(s.draftB),
    Set("redA", "blueA").contains(s.sent) implies not(s.draftA),
    s.sent == "" implies (s.draftA and s.draftB),
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    (t.draftA != s.draftA or t.draftB != s.draftB or t.sent != s.sent) implies
      (e == "submit" and s.shown == s.live and routes.contains(s.live) and t.sent == s.shown),
    t.draftA != s.draftA implies (s.draftA and s.live != "redB" and s.draftB == t.draftB),
    t.draftB != s.draftB implies (s.draftB and s.live == "redB" and s.draftA == t.draftA),
    t.sent != s.sent implies (t.draftA != s.draftA or t.draftB != s.draftB),
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(9).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run bothTest = assert(reachable.exists(s => not(s.draftA) and not(s.draftB)))
  run switchedTest = assert(after(["blueA", "submit"]).sent == "")
  run retryTest = assert(after(["redB", "submit", "submit"]).sent == "redB")
}
