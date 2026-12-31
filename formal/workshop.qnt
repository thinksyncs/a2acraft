module workshop {
  // mode: 0 revoked, 1 files, 2 files with automatic local readers
  type S = { mode:int, n:int, report:bool }
  pure val empty:S = {mode:0,n:0,report:false}
  pure val events = Set("allow","opt","revoke","text","other","failed","repeat","stale","restart","read")
  pure def deliver(s:S,e:str):bool = s.mode>0 and Set("text","other").contains(e)
  pure def step(s:S,e:str):S =
    if (e=="revoke") {...s,mode:0,report:false}
    else if (s.mode==0 and e=="allow") {...s,mode:1}
    else if (s.mode==0 and e=="opt") {...s,mode:2}
    else if (deliver(s,e)) {...s,n:if(s.n<2)s.n+1 else 2,report:s.mode==2 and e=="text"}
    else s
  pure def valid(s:S,e:str,t:S):bool = and {
    t.n>=0, t.n<=2, t.n>=s.n,
    t.report implies (t.mode==2 and t.n>0),
    (t.mode==2 and s.mode!=2) implies (s.mode==0 and e=="opt"),
    (e=="revoke") implies (t.mode==0 and not(t.report)),
    (s.mode==0 and e=="allow") implies (t.mode==1 and not(t.report)),
    (s.mode==0 and e=="opt") implies (t.mode==2 and not(t.report)),
    (not(deliver(s,e))) implies t.n==s.n,
    deliver(s,e) implies (t.mode==s.mode and t.n==(if(s.n<2)s.n+1 else 2) and
      (t.report iff (e=="text" and s.mode==2))),
    Set("failed","repeat","stale","restart","read").contains(e) implies t==s
  }
  pure def expand(xs:Set[S]):Set[S] = xs.fold(xs,(a,s)=>a.union(events.map(e=>step(s,e))))
  pure val states=1.to(5).fold(Set(empty),(a,i)=>expand(a))
  pure val first=step(step(empty,"opt"),"text")
  run closureTest = assert(states.size()==11 and expand(states)==states)
  run safetyTest = assert(states.forall(s=>events.forall(e=>valid(s,e,step(s,e)))))
  run growthTest = assert(first.report and first.n==1 and step(first,"text").n==2)
  run revokeTest = assert(step(step(first,"revoke"),"allow")=={mode:1,n:1,report:false})
  run duplicateTest = assert(not(valid(first,"repeat",{...first,n:2})))
  run consentTest = assert(not(valid(step(empty,"allow"),"text",first)))
  run staleTest = assert(not(valid(first,"stale",{...first,n:2})))
  run lostTest = assert(not(valid(first,"restart",empty)))
  // headings: 0, 1 or many. tasks: 0, in one group, or in two named sections.
  type D = {long:bool,heads:int,tasks:int}
  pure val docs=Set(false,true).map(b=>0.to(2).map(h=>0.to(2).map(t=>
    {long:b,heads:h,tasks:t}))).flatten().flatten().filter(d=>d.tasks!=2 or d.heads==2)
  pure val choices=Set("none","sections","pending")
  pure def split(d:D):bool = d.long and d.heads==2 and d.tasks==2
  pure def display(d:D,same:bool,p:str):str =
    if(not(same)) "none"
    else if(p=="pending" and d.tasks>0) "pending"
    else if(p=="sections" and d.heads>0) "sections"
    else "none"
  pure def consistent(d:D,conflict:bool):bool =
    conflict iff (d.long and d.tasks>1 and d.heads>1)
  pure val example={long:true,heads:2,tasks:2}
  run voicesTest = assert(docs.size()==14 and docs.forall(d=>consistent(d,split(d))))
  run revisionTest = assert(docs.forall(d=>choices.forall(p=>display(d,false,p)=="none")))
  run chooseTest = assert(split(example) and choices.forall(p=>display(example,true,p)==p))
  run peaceTest = assert(not(split({...example,tasks:0})) and not(split({...example,long:false})))
  run falseConflictTest = assert(not(consistent({...example,tasks:1},true)))
}
