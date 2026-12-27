// One open question, two possible parents. 0 = none, 1 = A, 2 = B.
// A reply event represents a completed, matching GPT exchange observed in
// the parent's own transcript. The client never dispatches just by asking.
module parent {
  type State = { target: int, answer: int }
  pure val initial = {target:0, answer:0}
  pure val events = Set("offer", "chooseA", "chooseB", "draft", "replyA", "replyB",
    "unrelated", "orphan", "failed", "otherModel", "stale", "restart", "close")
  pure def advance(s:State, e:str): State =
    if (e == "close") initial
    else if (s.target == 0 and e == "chooseA") {target:1,answer:0}
    else if (s.target == 0 and e == "chooseB") {target:2,answer:0}
    else if (s.target == 1 and e == "replyA") {...s,answer:1}
    else if (s.target == 2 and e == "replyB") {...s,answer:2}
    else s
  pure def legal(s:State,e:str,t:State): bool = and {
    t.answer == 0 or t.answer == t.target,
    (e == "close") implies t == initial,
    (e != "close" and s.target != 0) implies t.target == s.target,
    (t.target != s.target and t.target == 1) implies e == "chooseA",
    (t.target != s.target and t.target == 2) implies e == "chooseB",
    (t.answer != s.answer and t.answer == 1) implies (e == "replyA" and s.target == 1),
    (t.answer != s.answer and t.answer == 2) implies (e == "replyB" and s.target == 2),
    (e != "close" and s.answer != 0) implies t == s,
    Set("offer","draft","unrelated","orphan","failed","otherModel","stale","restart").contains(e) implies t == s
  }
  pure def expand(xs:Set[State]): Set[State] =
    xs.fold(xs, (acc,s) => acc.union(events.map(e => advance(s,e))))
  pure val reachable = expand(expand(Set(initial)))
  pure def after(trace:List[str]): State = trace.foldl(initial, (s,e) => advance(s,e))
  run closureTest = assert(expand(reachable) == reachable and reachable.size() == 5)
  run safetyTest = assert(reachable.forall(s => events.forall(e => legal(s,e,advance(s,e)))))
  run progressTest = assert(after(["offer","chooseA","draft","replyA","restart"]) == {target:1,answer:1})
  run retryTest = assert(after(["chooseB","replyA","orphan","chooseA","otherModel","stale","restart"]) == {target:2,answer:0})
  run reuseTest = assert(after(["chooseA","close","chooseB","replyA","replyB"]) == {target:2,answer:2})
  run negativeControlTest = assert(not(legal({target:1,answer:0},"orphan",{target:1,answer:1})))
}
