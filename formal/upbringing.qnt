// One parent lesson, one alias candidate and one experience.
// talk 0 idle, 1 asked, 2 advice, 3 comparing, 4 SAME, 5 other verdict.
// learned 0 unknown, 1 parent, 2 parent plus alias, 3 manually taught.
// interest 0 inherited default, 1 seek a new topic, 2 rest the default topic.
module upbringing {
  type State = {talk:int, learned:int, interest:int}
  pure val initial = {talk:0, learned:0, interest:0}
  pure val events = Set("ask","reply","accept","close","compare","same","different","approve",
    "manual","resetVoice","more","rest","resetExperience","restart","stale","failure","unrelated")
  pure def advance(s:State,e:str): State =
    if (e == "more" and s.interest == 0) {...s,interest:1}
    else if (e == "rest" and s.interest == 0) {...s,interest:2}
    else if (e == "resetExperience") {...s,interest:0}
    else if (e == "close") {...s,talk:0}
    else if (e == "resetVoice" and s.talk == 0) {...s,learned:0}
    else if (e == "manual" and s.talk == 0) {...s,learned:3}
    else if (e == "ask" and s.talk == 0 and s.learned == 0) {...s,talk:1}
    else if (e == "reply" and s.talk == 1) {...s,talk:2}
    else if (e == "accept" and s.talk == 2) {...s,talk:0,learned:1}
    else if (e == "compare" and s.learned == 1 and s.talk == 0) {...s,talk:3}
    else if (e == "same" and s.talk == 3) {...s,talk:4}
    else if (e == "different" and s.talk == 3) {...s,talk:5}
    else if (e == "approve" and s.talk == 4) {...s,talk:0,learned:2}
    else s
  pure def legal(s:State,e:str,t:State): bool = and {
    (s.interest != t.interest) implies Set("more","rest","resetExperience").contains(e),
    Set("more","rest","resetExperience").contains(e) implies (t.talk == s.talk and t.learned == s.learned),
    (s.interest != 0 and e != "resetExperience") implies s.interest == t.interest,
    (e == "resetExperience") implies t.interest == 0,
    (s.learned != t.learned) implies Set("accept","approve","manual","resetVoice").contains(e),
    (s.learned != 1 and t.learned == 1) implies (s.talk == 2 and e == "accept" and t.talk == 0),
    (s.learned != 2 and t.learned == 2) implies (s.talk == 4 and s.learned == 1 and e == "approve" and t.talk == 0),
    (e == "approve" and s.talk != 4) implies s == t,
    (t.talk >= 3) implies t.learned == 1,
    (e == "resetVoice" and s.talk == 0) implies t.learned == 0,
    Set("restart","failure","stale","unrelated").contains(e) implies t == s
  }
  pure def expand(xs:Set[State]): Set[State] =
    xs.fold(xs,(acc,s) => acc.union(events.map(e => advance(s,e))))
  pure val reachable = 1.to(7).fold(Set(initial),(xs,i) => expand(xs))
  pure def after(trace:List[str]): State = trace.foldl(initial,(s,e) => advance(s,e))
  run closureTest = assert(reachable.size() == 27 and expand(reachable) == reachable)
  run separationTest = assert(reachable.forall(s => events.forall(e => legal(s,e,advance(s,e)))))
  run consentTest = assert(after(["ask","reply","close","restart"]) == initial)
  run independentTest = assert(after(["ask","more","reply","accept","compare","same","approve","restart"]) == {talk:0,learned:2,interest:1})
  run refuseTest = assert(after(["ask","reply","accept","compare","different","approve"]) == {talk:5,learned:1,interest:0})
  run resetTest = assert(after(["rest","ask","reply","accept","resetVoice"]) == {talk:0,learned:0,interest:2})
  run negativeTeachingTest = assert(not(legal({...initial,talk:1},"reply",{...initial,learned:1})))
  run negativeExperienceTest = assert(not(legal(initial,"more",{...initial,interest:1,learned:1})))
  run negativeAliasTest = assert(not(legal({...initial,talk:5,learned:1},"approve",{...initial,learned:2})))
}
