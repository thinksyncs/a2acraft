// End of a 100-resident campaign. Each source key supports one birth.
// A manual addition can take the last slot while generation is in flight.
module growth {
  type State = { population: int, enabled: bool, material: bool, job: str, births: int }
  pure val initial = { population: 98, enabled: true, material: true, job: "idle", births: 0 }
  pure val events = Set("begin", "finish", "off", "on", "edit", "withdraw",
                        "newSource", "manual", "restart")
  pure def ready(s: State): bool = s.enabled and s.material and s.population < 100
  pure def invalidate(s: State): str = if (s.job == "idle") "idle" else "stale"
  pure def advance(s: State, e: str): State =
    if (e == "off") { ...s, enabled: false, job: invalidate(s) }
    else if (e == "on") { ...s, enabled: true }
    else if (e == "withdraw") { ...s, material: false, job: invalidate(s) }
    else if (e == "newSource" or e == "edit")
      { ...s, material: true, job: invalidate(s) }
    else if (e == "restart") { ...s, job: "idle" }
    else if (e == "manual" and s.population < 100) { ...s, population: s.population + 1 }
    else if (e == "begin" and ready(s) and s.job == "idle") { ...s, job: "current" }
    else if (e == "finish" and s.job == "current" and ready(s))
      { ...s, population: s.population + 1, births: s.births + 1, material: false, job: "idle" }
    else if (e == "finish") { ...s, job: "idle" }
    else s

  pure def safe(s: State): bool = and {
    s.population <= 100, s.births <= s.population - 98,
    s.job == "current" implies (s.enabled and s.material),
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    t.births >= s.births, t.population >= s.population,
    t.births != s.births implies and {
      e == "finish", s.enabled, s.material, s.job == "current", s.population < 100,
      t.population == s.population + 1, t.births == s.births + 1, not(t.material),
    },
    (t.job == "current" and s.job != "current") implies
      (e == "begin" and s.job == "idle" and s.population < 100),
    (e == "restart" or e == "edit" or e == "withdraw" or e == "off") implies t.job != "current",
    (s.population == 100 or not(s.material)) implies t.births == s.births,
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(10).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run capTest = assert(reachable.exists(s => s.births == 2 and s.population == 100))
  run exhaustedTest = assert(after(["begin", "finish", "begin", "finish"]).births == 1)
  run lateTest = assert(after(["begin", "off", "on", "finish"]).births == 0)
  run lastSlotTest = assert(after(["manual", "begin", "manual", "finish"]).births == 0)
}
