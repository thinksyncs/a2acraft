// One pair and their child. Each accepted action is one durable snapshot.
// A stale revision represents the losing writer after a conflict or lost reply.
// 0 single, 1 proposal, 2 married, 3 infant, 4 child, 5 youth, 6 adult, 7 independent.
module family {
  type State = { stage: int, pages: int, changed: bool, children: int,
                 inherited: int, permit: bool, reply: bool, mentored: bool, solo: bool }
  pure val initial = {stage:0, pages:0, changed:false, children:0, inherited:0,
                      permit:false, reply:false, mentored:false, solo:false}
  pure val events = Set("propose", "related", "occupied", "minor", "decline", "acceptB",
    "acceptA", "writeA", "writeB", "edit", "reset", "birth", "reply", "grow",
    "learn", "complete", "leave", "stale", "failure", "restart", "automatic")
  pure def advance(s: State, e: str): State =
    if (s.stage == 0 and e == "propose") { ...s, stage:1 }
    else if (s.stage == 1 and e == "decline") initial
    else if (s.stage == 1 and e == "acceptB") { ...s, stage:2 }
    else if (s.stage == 2 and e == "writeA" and s.pages == 0) { ...s, pages:1 }
    else if (s.stage == 2 and e == "writeB" and s.pages == 1) { ...s, pages:2 }
    else if (s.stage == 2 and e == "edit" and s.pages > 0) { ...s, changed:true }
    else if (s.stage == 2 and e == "reset") { ...s, pages:0, changed:false }
    else if (s.stage == 2 and e == "birth" and s.pages == 2 and not(s.changed))
      { ...s, stage:3, children:s.children+1, inherited:s.pages, permit:false }
    else if (e == "reply" and s.stage >= 3 and s.stage <= 5) { ...s, reply:true }
    else if (e == "grow" and s.stage == 3 and s.reply) { ...s, stage:4, reply:false }
    else if (e == "learn" and s.stage == 4) { ...s, stage:5, mentored:true, reply:false }
    else if (e == "complete" and s.stage == 5 and s.reply) { ...s, stage:6, solo:true, reply:false }
    else if (e == "leave" and s.stage == 6) { ...s, stage:7 }
    else s

  pure def safe(s: State): bool = and {
    0 <= s.stage, s.stage <= 7, 0 <= s.pages, s.pages <= 2,
    s.pages > 0 implies s.stage >= 2,
    s.children == (if (s.stage >= 3) 1 else 0),
    s.inherited == 2 * s.children, not(s.permit),
    s.children > 0 implies (s.pages == 2 and not(s.changed)),
    s.mentored == (s.stage >= 5), s.solo == (s.stage >= 6)
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    t.stage <= s.stage + 1,
    t.stage < s.stage implies (s.stage == 1 and e == "decline"),
    t.stage > s.stage implies
      ((s.stage == 0 and e == "propose") or (s.stage == 1 and e == "acceptB") or
       (s.stage == 2 and e == "birth" and s.pages == 2 and not(s.changed)) or
       (s.stage == 3 and e == "grow" and s.reply) or
       (s.stage == 4 and e == "learn" and not(t.reply)) or
       (s.stage == 5 and e == "complete" and s.reply) or
       (s.stage == 6 and e == "leave" and s.solo)),
    t.pages > s.pages implies ((s.pages == 0 and e == "writeA") or (s.pages == 1 and e == "writeB")),
    s.children > 0 implies (s.children == t.children and s.inherited == t.inherited),
    Set("related","occupied","minor","automatic","acceptA","stale","failure","restart").contains(e) implies s == t
  }

  var current: State
  var edgeOk: bool
  action init = all { current' = initial, edgeOk' = true }
  action step = {
    nondet e = events.oneOf()
    val targetState = advance(current, e)
    all { current' = targetState, edgeOk' = legal(current, e, targetState) }
  }
  val invariant = safe(current) and edgeOk
  val independent = current.stage == 7 and current.children == 1
  // Deliberately wrong property. A checker must find a real birth.
  val noBirth = current.children == 0

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(12).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))
  pure val birthPath = ["propose","acceptB","writeA","writeB","birth"]
  run closureTest = assert(expand(reachable) == reachable)
  run verticesTest = assert(reachable.forall(s => safe(s)))
  run allEdgesTest = assert(reachable.forall(s => events.forall(e => legal(s,e,advance(s,e)))))
  run progressTest = assert(reachable.map(s => s.stage) == 0.to(7))
  run independenceTest = assert(after(birthPath.concat(["reply","grow","learn","reply","complete","leave"])).stage == 7)
  run lostReplyTest = assert(after(birthPath.concat(["restart","stale","birth"])).children == 1)
  run editTest = assert(after(["propose","acceptB","writeA","writeB","edit","birth"]).children == 0)
  run recoveryTest = assert(after(["propose","acceptB","writeA","edit","reset","writeA","writeB","failure","birth"]).children == 1)
  run distinctRepliesTest = assert(after(birthPath.concat(["reply","grow","reply","learn","complete","leave"])).stage == 5)
  run negativeControlTest = assert(not(safe({ ...after(birthPath), permit:true })) and
    not(safe({ ...after(birthPath), children:2 })) and
    not(legal(initial, "related", { ...initial, stage:1 })))
}
