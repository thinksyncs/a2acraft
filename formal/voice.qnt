// Two adult children, each with one prompt. 0 = base, 1/2 = different lessons.
// Family covers reaching adulthood. Here leave represents ED-07 for A.
module voice {
  type State = { a: int, b: int, home: bool }
  pure val initial = {a:0,b:0,home:false}
  pure val events = Set("teachA","replaceA","teachB","resetA","resetB","leave",
                         "restart","ask","stale","invalid","failure")
  pure def advance(s: State, e: str): State =
    if (e == "teachA") { ...s, a:1 }
    else if (e == "replaceA") { ...s, a:2 }
    else if (e == "teachB") { ...s, b:2 }
    else if (e == "resetA") { ...s, a:0 }
    else if (e == "resetB") { ...s, b:0 }
    else if (e == "leave") { ...s, home:true }
    else s
  pure def legal(s: State, e: str, t: State): bool = and {
    (s.a != t.a) implies Set("teachA","replaceA","resetA").contains(e),
    (s.b != t.b) implies Set("teachB","resetB").contains(e),
    t.home == (s.home or e == "leave"),
    (e == "resetA") implies t.a == 0,
    (e == "resetB") implies t.b == 0,
    (e == "teachA") implies t.a == 1,
    (e == "replaceA") implies t.a == 2,
    (e == "teachB") implies t.b == 2
  }
  pure def expand(xs: Set[State]): Set[State] =
    xs.fold(xs, (acc,s) => acc.union(events.map(e => advance(s,e))))
  pure val reachable = 1.to(3).fold(Set(initial), (xs,i) => expand(xs))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s,e) => advance(s,e))
  run closureTest = assert(expand(reachable) == reachable and reachable.size() == 12)
  run isolationTest = assert(reachable.forall(s => events.forall(e => legal(s,e,advance(s,e)))))
  run persistenceTest = assert(after(["teachA","teachB","leave","restart","stale","resetB"]) == {a:1,b:0,home:true})
  run negativeControlTest = assert(not(legal(initial,"teachA",{a:1,b:1,home:false})))
}
