// One issue. Two residents, distinct observations already deduplicated.
// A has two supporting experiences. B may dissent, gain support or reconsider.
// Check the wider [-3,3] domain for both people's scoring independently.
module beliefs {
  type State = {b:int, x:int, y:int, peace:bool, spring:bool}
  pure val initial = {b:-2,x:0,y:0,peace:false,spring:false}
  pure val events = Set("oracle","withdraw","revealB","mediate","miracle",
    "support","dissent","rethink","fresh","watch","restart","failure","stale","duplicate")
  pure def convinced(n:int,d:int):bool = n >= 2 and n+d >= 2
  pure def clash(s:State):bool = 2+s.x > 0 and s.b+s.y < 0
  pure def active(s:State):bool = clash(s) and not(s.peace)
  pure def faith(s:State):bool = convinced(2,s.x) and convinced(s.b,s.y)
  pure def advance(s:State,e:str): State =
    if (e=="oracle" and (s.x!=1 or s.y!=1)) {...s,x:1,y:1,peace:false}
    else if (e=="withdraw" and (s.x!=0 or s.y!=0)) {...s,x:0,y:0,peace:false}
    else if (e=="revealB" and s.y != -1) {...s,y:-1,peace:false}
    else if (e=="mediate" and active(s)) {...s,peace:true}
    else if (e=="miracle" and active(s) and not(s.spring)) {...s,spring:true,peace:true}
    else if (e=="support") {...s,b:2,peace:false}
    else if (e=="dissent") {...s,b:-2,peace:false}
    else if (e=="rethink") {...s,b:-1,peace:false}
    else if (e=="fresh") {...s,peace:false}
    else s
  pure def legal(s:State,e:str,t:State):bool = and {
    Set(-2,-1,2).contains(t.b) and Set(-1,0,1).contains(t.x) and Set(-1,0,1).contains(t.y),
    (t.b != s.b) implies Set("support","dissent","rethink").contains(e),
    (t.x != s.x) implies Set("oracle","withdraw").contains(e),
    (t.y != s.y) implies Set("oracle","withdraw","revealB").contains(e),
    (e=="revealB") implies (t.y == -1 and t.x==s.x),
    (e=="oracle") implies (t.x==1 and t.y==1),
    (t.peace and not(s.peace)) implies (active(s) and Set("mediate","miracle").contains(e)),
    t.peace implies (clash(t) and not(active(t))),
    (s.spring implies t.spring),
    (t.spring != s.spring) implies (e=="miracle" and active(s) and t.peace),
    (e=="miracle" and s.spring) implies s==t,
    (e=="mediate" and active(s)) implies t.peace,
    (e=="fresh" and clash(s)) implies active(t),
    faith(t) implies (t.b>=2 and not(active(t))),
    Set("watch","restart","failure","stale","duplicate").contains(e) implies t==s
  }
  pure def expand(xs:Set[State]):Set[State] =
    xs.fold(xs,(acc,s)=>acc.union(events.map(e=>advance(s,e))))
  pure val reachable=1.to(7).fold(Set(initial),(xs,i)=>expand(xs))
  pure def after(trace:List[str]):State = trace.foldl(initial,(s,e)=>advance(s,e))
  run closedTest = assert(reachable.size()>10 and expand(reachable)==reachable)
  run invariantsTest = assert(reachable.forall(s=>events.forall(e=>legal(s,e,advance(s,e)))))
  run evidenceTest = assert((-3).to(3).forall(n=>(-1).to(1).forall(d=>and {
    (n<=1 implies not(convinced(n,d))),
    (n==3 implies convinced(n,d)),
    (n<=-2 implies n+d<0),
    (n>=2 implies n+d>0),
    (convinced(n,d) implies n+d>=2)
  })))
  run formationTest = assert(active(initial) and faith(after(["support"])) and
    not(faith(after(["support","revealB"]))) and active(after(["support","dissent"])))
  run agencyTest = assert(active(after(["oracle"])) and not(active(after(["rethink","oracle"]))) and
    active(after(["rethink","oracle","withdraw"])))
  run peaceTest = assert(after(["miracle","restart"]).peace and
    active(after(["miracle","fresh","miracle"])) and after(["mediate","fresh","miracle"]).spring)
  run forgedConversionTest = assert(not(legal(initial,"oracle",{...initial,b:2,x:1,y:1})))
  run wrongTargetTest = assert(not(legal(initial,"revealB",{...initial,x:-1,y:-1})))
  run falsePeaceTest = assert(not(legal(initial,"stale",{...initial,peace:true})))
  run lostMiracleTest = assert(not(legal(after(["miracle"]),"restart",initial)))
}
