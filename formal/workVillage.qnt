// One ordinary conversation. "saved" means evidence of an earlier successful write.
// "fresh" additionally requires the current activity's own matching receipt.
module workVillage {
  type Work = {permit:bool, saved:bool, phase:str}
  pure val initial = {permit:false,saved:false,phase:"idle"}
  pure val actions = Set("grant","cancel","reject","revoke","begin","stop","deliver",
    "noChange","read","restart","duplicate","remove")
  pure def workshop(s:Work):bool = s.permit and s.saved
  pure def fresh(s:Work):bool = workshop(s) and s.phase=="done"
  pure def advance(s:Work,e:str):Work =
    if (e=="grant") {...s,permit:true}
    else if(e=="revoke") {...s,permit:false}
    else if(e=="begin" and s.permit) {...s,phase:"busy"}
    else if(e=="stop" and s.phase=="busy") {...s,phase:"stopped"}
    else if(e=="deliver" and s.phase=="busy" and s.permit) {...s,saved:true,phase:"done"}
    else if(e=="noChange" and s.phase=="busy") {...s,phase:"idle"}
    else if(e=="remove") {...s,saved:false,phase:"idle"}
    else s
  pure def valid(s:Work,e:str,t:Work):bool = and {
    workshop(t) iff (t.permit and t.saved),
    fresh(t) implies (t.permit and t.saved and t.phase=="done"),
    (not(s.permit) and t.permit) implies e=="grant",
    (not(s.saved) and t.saved) implies (e=="deliver" and s.permit and s.phase=="busy"),
    (s.saved and e!="remove") implies t.saved,
    (e=="revoke") implies (not(t.permit) and not(workshop(t))),
    (e=="stop" and s.phase=="busy") implies (t.phase=="stopped" and not(fresh(t))),
    (e=="deliver" and s.phase=="busy" and s.permit) implies (fresh(t) and workshop(t)),
    (e=="begin" and s.permit) implies t.phase=="busy",
    (e=="remove") implies not(t.saved),
    Set("cancel","reject","read","restart","duplicate").contains(e) implies t==s
  }
  pure def expand(xs:Set[Work]):Set[Work] =
    xs.fold(xs,(acc,s)=>acc.union(actions.map(e=>advance(s,e))))
  pure val states=1.to(6).fold(Set(initial),(xs,i)=>expand(xs))
  pure val started=advance(advance(initial,"grant"),"begin")
  pure val built=advance(started,"deliver")
  run closureTest = assert(states.size()==14 and expand(states)==states)
  run allStepsTest = assert(states.forall(s=>actions.forall(e=>valid(s,e,advance(s,e)))))
  run progressTest = assert(fresh(built) and workshop(advance(advance(built,"begin"),"stop")))
  run failedWriteTest = assert(not(valid(started,"stop",built)))
  run wrongPermitTest = assert(not(valid(initial,"reject",{...initial,permit:true})))
  run leakTest = assert(not(valid(built,"revoke",built)))
  run lostReceiptTest = assert(not(valid(built,"restart",initial)))

  // One possible completed job of each kind. Independent of the file authority.
  pure val kinds=Set("field","bridge","light")
  pure val events=kinds.union(Set("failed","stale","manual","retry","read","clear"))
  pure def step(xs:Set[str],e:str):Set[str] =
    if (e=="clear") Set() else if(kinds.contains(e)) xs.union(Set(e)) else xs
  pure def sound(xs:Set[str],e:str,ys:Set[str]):bool = and {
    ys.subseteq(kinds),
    (e=="clear") implies ys==Set(),
    kinds.contains(e) implies (ys.contains(e) and xs.subseteq(ys) and ys.exclude(xs).subseteq(Set(e))),
    (not(kinds.contains(e)) and e!="clear") implies ys==xs
  }
  pure val villages=kinds.powerset()
  run villageStepsTest = assert(villages.size()==8 and villages.forall(xs=>events.forall(e=>and {
    sound(xs,e,step(xs,e)), step(step(xs,e),e)==step(xs,e)
  })))
  run canGrowTest = assert(step(step(step(Set(),"field"),"bridge"),"light")==kinds)
  run falseMergeTest = assert(not(sound(Set(),"stale",Set("light"))))
  run wrongTeamTest = assert(not(sound(Set(),"field",Set("bridge"))))
}
