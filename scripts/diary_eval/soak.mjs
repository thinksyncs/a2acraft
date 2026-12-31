// Opt in from the letters HTTP test. The original household stays online
// while independent two-generation workloads start with clean data.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../',import.meta.url));

export async function soak(minutes, check) {
  assert.ok(Number.isSafeInteger(minutes) && minutes>=1 && minutes<=1440);
  const start=performance.now(), elapsed=()=>Math.round((performance.now()-start)/1000);
  const durations=[], totals={pendingWritesObserved:0};
  const env={...process.env,NO_COLOR:'1'};
  // Child suites have their own runner and may never start a nested soak.
  for(const key of ['DIARY_SOAK_MINUTES','NODE_TEST_CONTEXT','FORCE_COLOR']) delete env[key];
  do {
    const cycle=durations.length+1, timeout=cycle%10===1;
    env.DIARY_TEST_RPC_TIMEOUT=timeout?'1':'0';
    const before=performance.now();
    await check(cycle);
    let out;
    try {
      const result=await run(process.execPath,[
        '--test','--test-reporter=tap','--test-concurrency=1',
        'test/resident-family-api.test.mjs','test/resident-family-endurance.test.mjs'
      ],{cwd:root,env,timeout:300000,maxBuffer:1024*1024});
      out=result.stdout;
    } catch(error) {
      console.error('Failed cohort',cycle,error.stdout,error.stderr);
      throw error;
    }
    assert.match(out,/^ok \d+ - ED-11.*letters and replies/m);
    assert.match(out,/^ok \d+ - ED-02.*two generations/m);
    assert.match(out,/^ok \d+ - HP-01.*local lessons/m);
    assert.match(out,/^ok \d+ - HP-07.*a parent can answer/m);
    for(const key of ['fail','cancelled','skipped','todo'])assert.ok(out.includes('# '+key+' 0'),key);
    const report=JSON.parse(out.match(/\{"households":\d+[^\n]+?\}/)?.[0]||'null');
    assert.equal(report?.households,36);
    totals.pendingWritesObserved+=(out.match(/observed pending write before inbox barrier/g)||[]).length;
    for(const key of ['households','restarts','turns','duplicateBirthsRejected','retriesRejected','readChecks'])
      totals[key]=(totals[key]||0)+report[key];
    const seconds=Math.round((performance.now()-before)/100)/10;
    durations.push(seconds);
    console.log('diary cohort',JSON.stringify({cycle,timeout,seconds,elapsed:elapsed(),...totals}));
  } while(performance.now()-start < minutes*60000);
  await check('final');
  const sorted=durations.slice().sort((a,b)=>a-b);
  console.log('diary soak complete',JSON.stringify({
    cycles:durations.length,elapsed:elapsed(),realTimeoutsInCohorts:Math.ceil(durations.length/10),
    p50Seconds:sorted[Math.ceil(0.50*sorted.length)-1],p95Seconds:sorted[Math.ceil(0.95*sorted.length)-1],
    firstSeconds:durations[0],lastSeconds:durations.at(-1),...totals
  }));
}
