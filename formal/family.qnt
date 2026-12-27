// One pair and their child. Each accepted action is one durable snapshot.
// A stale revision represents the losing writer after a conflict or lost reply.
// 0 single, 1 proposal, 2 married, 3 infant, 4 child, 5 youth, 6 adult, 7 independent.
// recipient 0 = no letter, 1 = A, 2 = B. A matching exchange means an
// acknowledged, completed reply on the same turn to the exact text after sealing.
// orphanAnswer is completion without the corresponding acknowledgement. Passage checks,
// message identity, draft editing and storage are exercised by app tests.
module family {
  type State = { stage: int, pages: int, changed: bool, children: int,
                 inherited: int, permit: bool, reply: bool, mentored: bool, solo: bool,
                 recipient: int, matched: bool, answered: bool }
  pure val initial = {stage:0, pages:0, changed:false, children:0, inherited:0,
                      permit:false, reply:false, mentored:false, solo:false,
                      recipient:0, matched:false, answered:false}
  pure val events = Set("propose", "related", "occupied", "minor", "decline", "acceptB",
    "acceptA", "writeA", "writeB", "edit", "reset", "birth", "reply", "grow",
    "learn", "complete", "leave", "stale", "failure", "restart", "automatic",
    "letterA", "letterB", "badExcerpt", "badAuthor", "matchA", "matchB",
    "editedLetter", "orphanAnswer", "answerA", "answerB", "badReply")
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
    else if (s.stage == 7 and s.recipient == 0 and (e == "letterA" or e == "letterB"))
      { ...s, recipient: if (e == "letterA") 1 else 2 }
    else if ((s.recipient == 1 and e == "matchA") or (s.recipient == 2 and e == "matchB"))
      { ...s, matched:true }
    else if (s.matched and not(s.answered) and
             ((s.recipient == 1 and e == "answerA") or (s.recipient == 2 and e == "answerB")))
      { ...s, answered:true }
    else s

  pure def safe(s: State): bool = and {
    0 <= s.stage, s.stage <= 7, 0 <= s.pages, s.pages <= 2,
    s.pages > 0 implies s.stage >= 2,
    s.children == (if (s.stage >= 3) 1 else 0),
    s.inherited == 2 * s.children, not(s.permit),
    s.children > 0 implies (s.pages == 2 and not(s.changed)),
    s.mentored == (s.stage >= 5), s.solo == (s.stage >= 6),
    0 <= s.recipient, s.recipient <= 2,
    s.recipient != 0 implies s.stage == 7,
    s.matched implies s.recipient != 0,
    s.answered implies s.matched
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
    s.recipient != t.recipient implies (s.stage == 7 and s.recipient == 0 and
      ((e == "letterA" and t.recipient == 1) or (e == "letterB" and t.recipient == 2))),
    s.matched != t.matched implies (t.matched and
      ((e == "matchA" and s.recipient == 1) or (e == "matchB" and s.recipient == 2))),
    s.answered != t.answered implies (t.answered and s.matched and
      ((e == "answerA" and s.recipient == 1) or (e == "answerB" and s.recipient == 2))),
    s.answered implies s == t,
    Set("badExcerpt","badAuthor","editedLetter","orphanAnswer","badReply").contains(e) implies s == t,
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
  val correspondence = current.answered
  val noAnswer = not(current.answered)
  // Deliberately wrong property. A checker must find a real birth.
  val noBirth = current.children == 0

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  pure val reachable = 1.to(14).fold(Set(initial), (acc, i) => expand(acc))
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))
  pure val birthPath = ["propose","acceptB","writeA","writeB","birth"]
  pure val homePath = birthPath.concat(["reply","grow","learn","reply","complete","leave"])
  run closureTest = assert(expand(reachable) == reachable)
  run verticesTest = assert(reachable.forall(s => safe(s)))
  run allEdgesTest = assert(reachable.forall(s => events.forall(e => legal(s,e,advance(s,e)))))
  run progressTest = assert(reachable.map(s => s.stage) == 0.to(7))
  run independenceTest = assert(after(homePath).stage == 7)
  run lostReplyTest = assert(after(birthPath.concat(["restart","stale","birth"])).children == 1)
  run editTest = assert(after(["propose","acceptB","writeA","writeB","edit","birth"]).children == 0)
  run recoveryTest = assert(after(["propose","acceptB","writeA","edit","reset","writeA","writeB","failure","birth"]).children == 1)
  run distinctRepliesTest = assert(after(birthPath.concat(["reply","grow","reply","learn","complete","leave"])).stage == 5)
  run correspondenceTest = assert(and {
    after(homePath.concat(["letterA","matchA","answerA"])).answered,
    after(homePath.concat(["letterB","restart","matchB","restart","answerB"])).answered
  })
  run unsentTest = assert(not(after(homePath.concat(
    ["matchA","letterA","matchB","editedLetter","answerA"])).matched))
  run orphanTest = assert(and {
    not(after(homePath.concat(["letterA","orphanAnswer","restart","answerA"])).matched),
    after(homePath.concat(["letterA","orphanAnswer","restart","matchA","answerA"])).answered
  })
  run sealedTest = assert(after(homePath.concat(
    ["letterB","letterA","stale","failure","restart","matchB","answerA","badReply"])) ==
    after(homePath.concat(["letterB","matchB"])))
  run letterNegativeControlTest = assert(and {
    not(safe({ ...after(homePath), answered:true })),
    not(legal(after(homePath), "letterA", after(homePath.concat(["letterA","matchA"])))),
    not(legal(after(homePath.concat(["letterB"])), "matchA", after(homePath.concat(["letterB","matchB"]))))
  })
  run negativeControlTest = assert(not(safe({ ...after(birthPath), permit:true })) and
    not(safe({ ...after(birthPath), children:2 })) and
    not(legal(initial, "related", { ...initial, stage:1 })))
}
