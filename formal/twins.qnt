// Two independent topics, each supported by two original statements.
// The order of equally eligible pairs is deliberately unspecified.
module twins {
  type State = { enabled: bool, changed: bool, births: int, population: int, links: int }
  pure val initial = {enabled: true, changed: false, births: 0, population: 4, links: 0}
  pure val events = Set("run", "concurrent", "off", "on", "edit", "restart", "reverse")
  pure def requested(e: str): bool = e == "run" or e == "concurrent"
  pure def advance(s: State, e: str): State =
    if (e == "off") { ...s, enabled: false }
    else if (e == "on") { ...s, enabled: true }
    // Once, replace one quoted sentence per topic, keeping its message ID.
    else if (e == "edit" and not(s.changed))
      { ...s, changed: true, links: s.links - s.births }
    else if (requested(e) and s.enabled and s.births < 2)
      { ...s, births: s.births + 1, population: s.population + 1, links: s.links + 2 }
    else s

  pure def safe(s: State): bool = and {
    s.births >= 0, s.births <= 2, s.population == 4 + s.births,
    s.links >= s.births, s.links <= 2 * s.births,
    not(s.changed) implies s.links == 2 * s.births,
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    t.births >= s.births, t.births <= s.births + 1,
    t.births != s.births implies (requested(e) and s.enabled and t.links == s.links + 2),
    (requested(e) and s.enabled and s.births < 2) implies t.births == s.births + 1,
    (e == "restart" or e == "reverse" or (requested(e) and not(s.enabled))) implies t == s,
    (e == "edit" and not(s.changed)) implies (t.changed and t.links == s.births),
    (e == "edit" and s.changed) implies t == s,
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(5).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run twoTopicsTest = assert(after(["run", "run", "restart", "run"]).population == 6)
  run sourceTest = assert(after(["run", "edit", "run"]).links == 3)
  run disabledTest = assert(after(["off", "restart", "concurrent"]).births == 0)
}
