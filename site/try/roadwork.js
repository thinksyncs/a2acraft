import {createVillageConstruction} from './shared/village-construction.js';
import {createVillageRoadRouter} from './shared/village-road-routing.js';
import {createWorldIsland} from './shared/world-island.js';
import {villageBridge, villageRiverWater, villageSurroundingsScenery} from './shared/world-terrain.js';
import {VILLAGE_WORLD} from './shared/village-world.js';
import {drawVillageSurroundings, drawVillageWorld} from './shared/village-art.js';

const copy = {
  ja: {
    image: '村外れの川を挟んだ二つの小道をつなぐ工事のサンプル',
    west: '職人たちが西岸に道を敷いています。',
    supports: '西岸から川に橋脚と梁を組んでいます。',
    boards: '川の向こうへ床板を一枚ずつ渡しています。',
    rails: '対岸まで欄干を仕上げています。',
    east: '橋が開通。東岸の小道に向けて道を延ばしています。',
    open: '両岸の小道がつながりました。橋を渡れます。',
    pause: '一時停止', resume: '再開', next: '次の工程', replay: 'もう一度見る',
  },
  en: {
    image: 'Sample roadworks connecting two paths across the river outside the village',
    west: 'The crew lays a path on the west bank.',
    supports: 'The builders set supports and beams from the west bank.',
    boards: 'Deck boards reach out across the river.',
    rails: 'The builders finish the railings toward the far bank.',
    east: 'The bridge is open. The crew lays the path on the east bank.',
    open: 'The two paths are connected. The bridge is open.',
    pause: 'Pause', resume: 'Resume', next: 'Next stage', replay: 'Replay',
  },
};
const viewport = {left: 682, right: 1074, top: 742, bottom: 938};

function planCrossing() {
  // Zoom in on the same river, trees and rocks that are painted on the desktop map.
  const survey = {left: 644, right: 1092, top: 744, bottom: 936};
  const water = villageRiverWater(survey.top - 128, survey.bottom + 128);
  const obstacles = villageSurroundingsScenery(survey).map(({x, y, size}) => ({
    left: x - 12 * size, right: x + 12 * size, top: y - 6 * size, bottom: y + 6 * size,
  }));
  const island = createWorldIsland({regions: [VILLAGE_WORLD]});
  const route = createVillageRoadRouter({island, water, obstacles, bridges: [villageBridge]})
    .plan({x: 752, y: 890}, {x: 1030, y: 832}, 16, 'sample-creek');
  if (!route?.bridges.some(deck => !deck.existing)) throw new Error('No new crossing in the sample');
  return {id: 'sample-creek', width: 16, ...route};
}

function phase(view) {
  if (view.lastCompleted && !view.active) return 'open';
  if (view.active.kind === 'road') return view.completedBridges.length ? 'east' : 'west';
  if (view.active.phaseProgress < 1 / 3) return 'supports';
  return view.active.phaseProgress < 2 / 3 ? 'boards' : 'rails';
}

export function startRoadwork(details, locale) {
  const text = copy[locale], route = planCrossing();
  const canvas = details.querySelector('canvas'), ctx = canvas.getContext('2d');
  const caption = details.querySelector('#roadwork-caption');
  const button = details.querySelector('button');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let construction, elapsed, lastTick, timer, paused = false, inView = false;
  canvas.setAttribute('aria-label', text.image);

  function reset() {
    construction = createVillageConstruction();
    construction.reconcile([route]);
    elapsed = 0;
    paused = false;
  }
  function draw() {
    const view = construction.view();
    const scale = canvas.width / (viewport.right - viewport.left);
    ctx.setTransform(scale, 0, 0, scale, -viewport.left * scale, -viewport.top * scale);
    drawVillageSurroundings(ctx, viewport);
    drawVillageWorld(ctx, {terrainVisible: false, construction: view, time: elapsed, motion: !reduced.matches && !paused});
    const stage = phase(view);
    if (caption.textContent !== text[stage]) caption.textContent = text[stage];
    const command = !view.active ? 'replay' : reduced.matches ? 'next' : paused ? 'resume' : 'pause';
    if (button.textContent !== text[command]) button.textContent = text[command];
  }
  function advance(delta) {
    construction.advance(delta);
    elapsed += delta;
  }
  function canRun() {
    return details.open && inView && !document.hidden && !paused && !reduced.matches && construction.view().active;
  }
  function tick() {
    if (!canRun()) return;
    const now = performance.now();
    advance(Math.min(now - lastTick, 250));
    lastTick = now;
    draw();
    if (construction.view().active) timer = setTimeout(tick, 100);
  }
  function sync() {
    clearTimeout(timer);
    if (!details.open || document.hidden) return;
    draw();
    if (canRun()) {
      lastTick = performance.now();
      timer = setTimeout(tick, 100);
    }
  }
  button.addEventListener('click', () => {
    if (!construction.view().active) reset();
    else if (reduced.matches) {
      const current = phase(construction.view());
      while (phase(construction.view()) === current) advance(100);
    } else paused = !paused;
    sync();
  });
  details.addEventListener('toggle', sync);
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', sync);
  reset();
  sync();
  button.hidden = false;
  new IntersectionObserver(([entry]) => {
    if (inView === entry.isIntersecting) return;
    inView = entry.isIntersecting;
    sync();
  }).observe(canvas);
}
