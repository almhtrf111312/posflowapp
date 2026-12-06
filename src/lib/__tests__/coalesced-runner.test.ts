// Owner video 2026-12-06: the general drawer card now reloads on app events through createCoalescedRunner.
// Production module, no stubs: bursts merge into one run, runs never overlap, a trigger during a run gives exactly one
// more run, a failing run does not stop later ones, stop() cancels.
import { createCoalescedRunner } from '../coalesced-runner';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

async function run() {
  // 1. a burst of 5 triggers -> one run
  let runs = 0;
  const a = createCoalescedRunner(async () => { runs++; }, 50);
  for (let i = 0; i < 5; i++) a.trigger();
  await wait(120);
  ok('burst of 5 events -> one reload', runs === 1, `runs=${runs}`);

  // 2. a trigger during a slow run -> exactly one more run, never two at once
  let active = 0, maxActive = 0, slowRuns = 0;
  const b = createCoalescedRunner(async () => { active++; maxActive = Math.max(maxActive, active); slowRuns++; await wait(100); active--; }, 10);
  b.trigger(); await wait(30);            // run 1 starts
  b.trigger(); await wait(20);            // fires during run 1 -> queued
  b.trigger(); await wait(20);            // still during run 1 -> same queued run
  await wait(300);
  ok('events during a reload give exactly one more reload', slowRuns === 2, `runs=${slowRuns}`);
  ok('two reloads never run at the same time', maxActive === 1, `max=${maxActive}`);

  // 3. a failing run does not block the next one
  let calls = 0;
  const c = createCoalescedRunner(async () => { calls++; if (calls === 1) throw new Error('network'); }, 10);
  const warn = console.warn; console.warn = () => {};
  c.trigger(); await wait(40); c.trigger(); await wait(40);
  console.warn = warn;
  ok('a failed reload does not stop the next one', calls === 2, `calls=${calls}`);

  // 4. stop() cancels a pending run and ignores later triggers
  let stoppedRuns = 0;
  const d = createCoalescedRunner(async () => { stoppedRuns++; }, 30);
  d.trigger(); d.stop(); d.trigger(); await wait(80);
  ok('after the card closes (stop) nothing runs', stoppedRuns === 0, `runs=${stoppedRuns}`);

  console.log(`coalesced-runner: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch(e => { console.error('FAIL', e); process.exit(1); });
