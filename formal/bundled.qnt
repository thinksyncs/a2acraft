// One bundled request. A successful comparison belongs to the open handle.
// A pathname replacement never changes that handle. In-place writes after
// validation and the implementation of the byte check are outside this model.
module bundled {
  type State = {phase: str, launched: bool}
  pure val initial = {phase:"idle", launched:false}
  pure val events = Set("open", "match", "reject", "cancel", "replace", "spawn", "finish", "retry")
  pure def advance(s:State,e:str): State =
    if (s.phase == "idle" and e == "open") {...s,phase:"reading"}
    else if (s.phase == "reading" and e == "match") {...s,phase:"verified"}
    else if (Set("idle","reading","verified").contains(s.phase) and Set("cancel","reject").contains(e))
      {...s,phase:"blocked"}
    else if (s.phase == "verified" and e == "spawn") {phase:"running",launched:true}
    else if (s.phase == "running" and Set("finish","cancel").contains(e)) {...s,phase:"done"}
    else if (Set("blocked","done").contains(s.phase) and e == "retry") initial
    else s
  pure def legal(s:State,e:str,t:State): bool = and {
    t.launched == Set("running","done").contains(t.phase),
    (not(s.launched) and t.launched) implies (s.phase == "verified" and e == "spawn"),
    (s.phase != "verified" and t.phase == "verified") implies (s.phase == "reading" and e == "match"),
    (not(s.launched) and Set("reject","cancel").contains(e)) implies (t.phase == "blocked" and not(t.launched)),
    (s.phase == "blocked" and e != "retry") implies t == s,
    (e == "replace") implies t == s,
    (e == "retry" and Set("blocked","done").contains(s.phase)) implies t == initial
  }
  pure def expand(xs:Set[State]): Set[State] =
    xs.fold(xs, (acc,s) => acc.union(events.map(e => advance(s,e))))
  pure val reachable = expand(expand(expand(expand(Set(initial)))))
  pure def after(trace:List[str]): State = trace.foldl(initial,(s,e) => advance(s,e))
  run closureTest = assert(reachable.size() == 6 and expand(reachable) == reachable)
  run safetyTest = assert(reachable.forall(s => events.forall(e => legal(s,e,advance(s,e)))))
  run successTest = assert(after(["open","match","replace","spawn","finish"]) == {phase:"done",launched:true})
  run cancellationTest = assert(not(after(["open","match","cancel","spawn"]).launched))
  run retryTest = assert(after(["open","reject","spawn","retry","open","match","spawn"]).launched)
  run freshCheckTest = assert(not(after(["open","match","spawn","finish","retry","open","spawn"]).launched))
  run negativeControlTest = assert(not(legal({phase:"reading",launched:false},"spawn",{phase:"running",launched:true})))
}
