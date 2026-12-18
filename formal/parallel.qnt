// Two empty chats with the same title. Each can start independently.
// Retry uses the same delivery ID. Stop requests are not completion.
module parallel {
  type State = { a: str, b: str, population: int, turns: int }
  pure val initial = {a: "empty", b: "empty", population: 0, turns: 0}
  pure val events = Set("sendA", "sendB", "repeatA", "stopA", "stopB", "draft", "finishA", "againA")
  pure def advance(s: State, e: str): State =
    if (e == "sendA" and s.a == "empty")
      { ...s, a: "running", population: s.population + 1, turns: s.turns + 1 }
    else if (e == "sendB" and s.b == "empty")
      { ...s, b: "running", population: s.population + 1, turns: s.turns + 1 }
    else if (e == "stopA" and (s.a == "running" or s.a == "second")) { ...s, a: "stopping" }
    else if (e == "stopB" and s.b == "running") { ...s, b: "stopping" }
    else if (e == "finishA" and s.a == "running") { ...s, a: "completed" }
    else if (e == "againA" and s.a == "completed") { ...s, a: "second", turns: s.turns + 1 }
    else s

  pure def safe(s: State): bool = and {
    s.population == (if (s.a == "empty") 0 else 1) + (if (s.b == "empty") 0 else 1),
    s.population <= s.turns, s.turns <= s.population + 1,
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    (e == "draft" or e == "repeatA") implies s == t,
    t.a != s.a implies Set("sendA", "stopA", "finishA", "againA").contains(e),
    t.b != s.b implies Set("sendB", "stopB").contains(e),
    t.turns != s.turns implies Set("sendA", "sendB", "againA").contains(e),
    t.population > s.population implies (e == "sendA" or e == "sendB"),
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(7).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run overlapTest = assert(reachable.exists(s => s.a == "running" and s.b == "running"))
  run stopTest = assert(after(["sendA", "sendB", "stopA"]).b == "running")
  run followupTest = assert(after(["sendA", "finishA", "againA"]).population == 1)
}
