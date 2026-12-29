// One speaker, one contested issue. A step is an independent completed event.
module petitions {
  type State = {live:bool, waitCount:int, heard:bool, truce:bool}
  pure val initial = {live:false,waitCount:0,heard:false,truce:false}
  pure val events = Set("ask","next","listen","mediate","other","read","replyElsewhere",
    "restart","stale","duplicate","fail","settle","withdraw")
  pure def waiting(s:State):bool = s.live and not(s.heard)
  pure def doubt(s:State):bool = waiting(s) and s.waitCount==4
  pure def sure(s:State,strength:int):bool = strength >= (if(doubt(s)) 3 else 2)
  pure def advance(s:State,e:str):State =
    if(e=="settle") initial
    else if(e=="ask" and not(s.live)) {...initial,live:true}
    else if(e=="next" and s.live)
      {...s,truce:false,waitCount:if(waiting(s) and s.waitCount<4) s.waitCount+1 else s.waitCount}
    else if(e=="listen" and waiting(s)) {...s,heard:true}
    else if(e=="mediate" and s.live) {...s,heard:true,truce:true}
    // A changed nudge can end a truce, but cannot answer another person's petition.
    else if(Set("withdraw","replyElsewhere").contains(e)) {...s,truce:false}
    else s
  pure def legal(s:State,e:str,t:State):bool = and {
    t.waitCount>=0 and t.waitCount<=4,
    t.truce implies t.heard,
    t.heard implies t.live,
    not(t.live) implies t==initial,
    (t.live and not(s.live)) implies (e=="ask" and waiting(t) and t.waitCount==0),
    (s.live and not(t.live)) implies e=="settle",
    (t.waitCount>s.waitCount) implies (e=="next" and waiting(s) and t.waitCount==s.waitCount+1),
    (t.heard and not(s.heard)) implies (waiting(s) and Set("listen","mediate").contains(e)),
    (s.heard and e!="settle") implies (t.heard and t.waitCount==s.waitCount),
    (e=="listen" and waiting(s)) implies (t.heard and not(t.truce) and t.waitCount==s.waitCount),
    (e=="next" and waiting(s)) implies t.waitCount==(if(s.waitCount<4) s.waitCount+1 else 4),
    (e=="mediate" and s.live) implies (t.truce and t.heard),
    (e=="settle") implies t==initial,
    (e=="ask" and s.live) implies t==s,
    Set("other","read","restart","stale","duplicate","fail").contains(e) implies t==s,
    Set("withdraw","replyElsewhere").contains(e) implies t=={...s,truce:false},
    sure(t,3) and not(sure(t,1)) and (sure(t,2)==not(doubt(t)))
  }
  pure def expand(xs:Set[State]):Set[State] =
    xs.fold(xs,(acc,s)=>acc.union(events.map(e=>advance(s,e))))
  pure val reachable=1.to(7).fold(Set(initial),(xs,i)=>expand(xs))
  pure def after(trace:List[str]):State=trace.foldl(initial,(s,e)=>advance(s,e))
  pure val early=advance(initial,"ask")
  pure val late=after(["ask","next","next","next","next"])
  run closureTest = assert(reachable.size()==16 and expand(reachable)==reachable)
  run safetyTest = assert(reachable.forall(s=>events.forall(e=>legal(s,e,advance(s,e)))))
  run formationTest = assert(waiting(early) and not(doubt(early)) and doubt(late))
  run recoverTest = assert(sure(advance(late,"listen"),2) and not(sure(late,2)))
  run newConflictTest = assert(after(["ask","mediate","next","settle","ask"])==early)
  run clockFaultTest = assert(not(legal(early,"read",{...early,waitCount:1})))
  run actorFaultTest = assert(not(legal(early,"replyElsewhere",{...early,heard:true})))
  run forcedPeaceTest = assert(not(legal(late,"listen",{...late,heard:true,truce:true})))
  run erasedWaitTest = assert(not(legal(late,"listen",{...late,heard:true,waitCount:0})))
}
