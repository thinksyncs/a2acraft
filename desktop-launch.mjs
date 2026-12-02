import {timingSafeEqual} from 'node:crypto';

const destinations = new Map([
  ['normal', '/?desktop=1'],
  ['demo', '/?desktop=1&demo=1&village=sample&projects=sample&subagents=sample'],
  ['record', '/?desktop=1&demo=1&village=sample&subagents=sample&walk=resident'],
]);

function configureLaunch(env) {
  const proof = env.CHAT_UI_LAUNCH_PROOF;
  // Children (including the embedded terminal) must never inherit the launch proof.
  delete env.CHAT_UI_LAUNCH_PROOF;
  const target = destinations.get(env.CHAT_UI_LAUNCH_MODE);
  const token = env.CHAT_UI_SESSION_TOKEN;
  const keyFormat = /^[0-9a-f]{64}$/i;
  if (env.CHAT_UI_DESKTOP !== '1' || !target || !keyFormat.test(proof ?? '') ||
      !keyFormat.test(token ?? '') || token.toLowerCase() === proof.toLowerCase()) return null;
  const expected = Buffer.from(proof, 'hex');

  // Both servers validate their Host and optional Origin before calling this handler.
  let pending = true;
  return function handleLaunch(req, res) {
    if (req.method !== 'POST' || req.url !== '/desktop-session-start') return false;
    const supplied = req.headers['x-a2acraft-launch-proof'];
    if (!pending || typeof supplied !== 'string' || !keyFormat.test(supplied) ||
        !timingSafeEqual(expected, Buffer.from(supplied, 'hex'))) {
      res.writeHead(403, {'Cache-Control':'no-store'});
      res.end();
      return true;
    }
    pending = false;
    expected.fill(0);
    res.writeHead(200, {
      'Set-Cookie': 'chat_ui_session='+token+'; HttpOnly; SameSite=Strict; Path=/',
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    });
    res.end('<!doctype html><meta http-equiv="refresh" content="0;url='+target.replaceAll('&','&amp;')+'"><title>A2ACraft</title>');
    return true;
  };
}

export const handleDesktopLaunch = configureLaunch(process.env);
