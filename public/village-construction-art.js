// The timber follows the recorded bank-to-bank direction. Measuring every plank
// from the first bank keeps finished boards still as the leading edge advances.
export function bridgeTimber(bridge, piece) {
  if (!bridge || bridge.existing || !(bridge.width > 0) || !(bridge.built > 0)) return;
  const {start, end, width} = bridge;
  if (![start?.x, start?.y, end?.x, end?.y, width, bridge.built].every(Number.isFinite)) return;
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (!length) return;
  const extent = length * Math.min(bridge.built, 1);
  // Lay supports first, followed by deck boards, then rails. Close the final
  // short gap to the opposite bank as the project finishes.
  const lead = Math.min(9, extent / 3, (length - extent) / 2);
  const deck = extent - lead, rails = deck - lead;
  const direction = Math.atan2(end.y - start.y, end.x - start.x);
  const alongX = Math.cos(direction), alongY = Math.sin(direction);
  function timber(begin, finish, side, breadth, base, height, shade) {
    if (finish <= begin) return;
    const middle = (begin + finish) / 2;
    piece({x: start.x + middle * alongX - side * alongY, y: start.y + middle * alongY + side * alongX,
      length: finish - begin, width: breadth, base, height, direction, shade});
  }
  for (const side of [-1, 1]) {
    const offset = side * (width / 2 - 2);
    for (let along = 0; along < extent; along += 23) {
      timber(along, Math.min(along + 3, extent), offset, 3, -2, 6, '#654c36');
    }
    timber(0, extent, offset, 3, 1, 2, '#755537');
  }
  for (let along = 0; along < deck; along += 7) {
    timber(along, Math.min(along + 6.7, deck), 0, width, 3, 1,
      Math.floor(along / 7) % 3 === 0 ? '#b08a56' : '#cbab78');
  }
  for (const side of [-1, 1]) {
    const offset = side * (width / 2 - 1.5);
    for (let along = 0; along < rails; along += 23) {
      timber(along, Math.min(along + 2.8, rails), offset, 2.8, 3, 7, '#84643f');
    }
    timber(0, rails, offset, 1.8, 9.2, 1.3, '#e1c48e');
  }
}

export function paintConstructionBridges(ctx, bridges) {
  for (const bridge of bridges) {
    bridgeTimber(bridge, part => {
      ctx.save();
      ctx.translate(part.x, part.y - Math.max(0, part.base) * .32);
      ctx.rotate(part.direction);
      ctx.fillStyle = part.shade;
      ctx.fillRect(-part.length / 2, -part.width / 2, part.length, part.width);
      ctx.restore();
    });
  }
}

export function constructionCrew(active, time, motion) {
  if (!active) return [];
  const {position, direction, kind} = active;
  const length = Math.hypot(direction.x, direction.y);
  const dx = length ? direction.x / length : 1, dy = length ? direction.y / length : 0;
  const heading = Math.atan2(dx, -dy);
  const swing = motion ? Math.sin(time / 230) : 0;
  const step = motion ? Math.sin(time / 420) : 0;
  const bridge = kind === 'bridge';
  function worker(id, behind, side, appearance, color, gait) {
    return {id, kind:'builder', seed:id, appearance, color, gait, heading, scale:1.15,
      x:position.x - dx * behind - dy * side, y:position.y - dy * behind + dx * side};
  }
  return [
    worker('construction-foreman', bridge ? 12 : 6, 3, bridge ? 'carpenter' : 'paver', '#df9746', swing),
    worker('construction-carrier', 22 + step * 2, -4, bridge ? 'timber-carrier' : 'stone-carrier', '#44958b', -step),
  ];
}
