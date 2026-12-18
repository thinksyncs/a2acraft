// One desktop snapshot holds two independent composers. A rejected IPC
// request may have failed before the write or after replacing the file.
module drafts {
  type State = { a: bool, b: bool, diskA: bool, diskB: bool, dirty: bool, error: bool, closed: bool }
  pure val initial = {a: false, b: false, diskA: false, diskB: false, dirty: false, error: false, closed: false}
  pure val events = Set("editA", "editB", "lostAck", "reject", "retry", "close", "closeFail")
  pure def save(s: State): State =
    { ...s, diskA: s.a, diskB: s.b, dirty: false, error: false }
  pure def advance(s: State, e: str): State =
    if (s.closed) s
    else if (e == "editA") save({ ...s, a: not(s.a) })
    else if (e == "editB") save({ ...s, b: not(s.b) })
    else if (e == "lostAck")
      { ...s, a: not(s.a), diskA: not(s.a), diskB: s.b, dirty: true, error: true }
    else if (e == "reject") { ...s, a: not(s.a), dirty: true, error: true }
    else if (e == "retry") save(s)
    else if (e == "closeFail" and s.dirty) s
    else { ...save(s), closed: true }

  pure def safe(s: State): bool = and {
    not(s.dirty) implies (s.diskA == s.a and s.diskB == s.b and not(s.error)),
    s.closed implies not(s.dirty),
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    s.closed implies t == s,
    (e != "editB") implies t.b == s.b,
    Set("editB", "close", "closeFail", "retry").contains(e) implies t.a == s.a,
    (s.dirty and e == "closeFail") implies not(t.closed),
    (not(s.closed) and Set("reject", "lostAck").contains(e)) implies (t.dirty and t.error),
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(7).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run closureTest = assert(expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => safe(s)))
  run edgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run recoveredTest = assert(after(["lostAck", "editA", "close"]) == { ...initial, closed: true })
  run keepTest = assert(reachable.exists(s => s.closed and s.diskB and s.diskA))
}
