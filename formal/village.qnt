// A user has two drafts, a due scheduled turn, one available population
// slot and an unredeemed discovery. A restart returns to local mode.
module village {
  import encounters as M from "./encounters"
  import team as T from "./team"
  import growth as G from "./growth"
  import sharing as S from "./sharing"
  import permissions as P from "./permissions"

  type State = { meet: M::State, card: T::State, town: G::State, book: S::State,
                 task: P::State, online: bool }
  pure val initial = {
    meet: M::initial, card: T::initial, town: G::advance(G::initial, "manual"),
    book: S::initial, task: P::after(["on", "claim"]), online: true
  }
  pure val events = Set("run", "grow", "discover", "switch", "send", "contact", "restart", "connect")
  pure def busy(s: State): bool = Set("starting", "running").contains(s.task.phase)
  // Only admission and durable outcomes are observed here. Each local birth
  // and no-task encounter runs to completion between two user events.
  pure def advance(s: State, e: str): State =
    if (e == "restart") {
      meet: M::advance(s.meet, "restart"), card: T::advance(s.card, "render"),
      town: G::advance(s.town, "restart"), book: S::advance(s.book, "restart"),
      task: P::advance(s.task, "restart"), online: false
    }
    else if (e == "connect") { ...s, online: true }
    else if (e == "run" and s.online) { ...s, task: P::advance(s.task, "valid") }
    else if (e == "grow") { ...s, town: G::advance(G::advance(s.town, "begin"), "finish") }
    else if (e == "discover") { ...s, book: S::advance(s.book, "idea") }
    else if (e == "switch") { ...s, card: T::advance(s.card, "redB") }
    else if (e == "send") { ...s, card: T::advance(s.card,
      if (busy(s) or not(s.online)) "blocked" else "submit") }
    else if (e == "contact" and s.online and not(busy(s)))
      { ...s, meet: M::advance(M::advance(s.meet, "contact"), "noTask") }
    else s

  pure def safe(s: State): bool = and {
    M::safe(s.meet), G::safe(s.town), T::safe(s.card), S::safe(s.book), P::safe(s.task),
    busy(s) implies (s.card.draftA and s.card.draftB and s.meet.phase == "idle"),
    s.book.count <= 1, s.town.population == 99 + s.town.births,
  }
  pure def legal(s: State, e: str, t: State): bool = and {
    (not(s.online) or busy(s)) implies (s.card.sent == t.card.sent and s.meet.phase == t.meet.phase),
    t.card.sent != s.card.sent implies (e == "send" and s.card.live == s.card.shown),
    t.task.starts > s.task.starts implies (e == "run" and s.online and s.task.phase == "starting"),
    e == "restart" implies (not(t.online) and not(busy(t)) and t.task.starts == s.task.starts),
    (e != "discover") implies t.book.count == s.book.count,
    (e != "grow") implies t.town.population == s.town.population,
    (e == "grow" or e == "discover") implies (t.card == s.card and t.task == s.task and t.meet == s.meet),
  }

  pure def expand(states: Set[State]): Set[State] =
    states.fold(states, (acc, s) => acc.union(events.map(e => advance(s, e))))
  // Expand only newly discovered states. The extra closure check still
  // independently evaluates every successor, including self-loops.
  pure val reachable = 1.to(14).fold({seen: Set(initial), frontier: Set(initial)}, (acc, i) => {
    val fresh = expand(acc.frontier).exclude(acc.seen)
    {seen: acc.seen.union(fresh), frontier: fresh}
  }).seen
  pure def after(trace: List[str]): State = trace.foldl(initial, (s, e) => advance(s, e))

  run villageClosureTest = assert(expand(reachable) == reachable)
  run villageSafetyTest = assert(reachable.forall(s => safe(s)))
  run villageEdgesTest = assert(reachable.forall(s => events.forall(e => legal(s, e, advance(s, e)))))
  run villageLocalWhileBusyTest = assert(reachable.exists(s =>
    s.task.phase == "running" and s.book.lit and s.town.population == 100))
  run villageReconnectedTest = assert(reachable.exists(s =>
    s.task.phase == "uncertain" and s.meet.phase == "closed" and s.card.sent == "redB" and
    s.town.births == 1 and s.book.count == 1))
  run villageStaleTest = assert(after(["restart", "connect", "switch", "send"]).card.sent == "")
}
