// Start with one imported snapshot. Reviewing v1 cannot authorize v2.
// Opening a different conversation with the same title grants no consent.
module history {
  type State = { revision: int, reviewed: int, approved: bool, copies: int, other: bool, sent: bool }
  pure val initial = {revision: 1, reviewed: 0, approved: false, copies: 1, other: false, sent: false}
  pure val events = Set("review", "send", "refresh", "original", "sameName", "automatic", "reopen")
  pure def advance(s: State, e: str): State =
    if (e == "review") { ...s, reviewed: s.revision }
    else if (e == "reopen") { ...s, reviewed: 0 }
    else if (e == "sameName") { ...s, other: true, reviewed: 0 }
    else if (e == "refresh" and s.revision == 1)
      { ...s, revision: 2, approved: false, copies: if (s.approved) 2 else 1 }
    else if (e == "send" and (s.approved or s.reviewed == s.revision))
      { ...s, approved: true, sent: true, reviewed: 0 }
    else s

  pure def safe(s: State): bool = and {
    s.copies <= 2, s.copies == 2 implies (s.sent and s.revision == 2),
    s.approved implies s.sent,
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    (e == "automatic" or e == "original") implies s == t,
    (t.sent != s.sent or (t.approved and not(s.approved))) implies
      (e == "send" and s.reviewed == s.revision),
    t.revision != s.revision implies (not(t.approved) and t.copies == (if (s.approved) 2 else 1)),
    s.other implies t.other,
    t.copies >= s.copies,
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(10).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run staleTest = assert(not(after(["review", "refresh", "send"]).sent))
  run forkTest = assert(reachable.exists(s => s.approved and s.copies == 2 and s.other))
  run unreviewedTest = assert(not(after(["sameName", "automatic", "send"]).sent))
}
