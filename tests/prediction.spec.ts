import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import { rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import {
  RemoteInterpolator,
  angularDistance as vecAngularDistance,
  lerpAngle,
  shortestAngleDelta,
  slerpUnitVectors,
  sphericalToUnitVector,
  unitVectorToSpherical,
} from '../client/ts/Interpolation.js';
import { PredictionBuffer, VisualSmoother } from '../client/ts/Prediction.js';
import type { MovementActions } from '#shared/Input.js';
import {
  angularDistance,
  ignoreServerStateUpdates,
  openGame,
  pageErrors,
  readScene,
} from './helpers.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

function runServerProbe<T>(fileName: string, script: string): T {
  const probe = join(REPO_ROOT, 'server/js', fileName);
  writeFileSync(probe, script);
  try {
    const raw = execFileSync(process.execPath, [probe], {
      cwd: REPO_ROOT,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    }).toString();
    const cleaned = raw.replace(/\u001b\[[0-9;]*m/g, '').trim();
    return JSON.parse(cleaned.split('\n').pop()!) as T;
  } finally {
    rmSync(probe, { force: true });
  }
}

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], 'uncaught page errors').toEqual([]);
});

test('shortestAngleDelta and lerpAngle cross ±PI along the short arc', () => {
  const from = Math.PI - 0.1;
  const to = -Math.PI + 0.1;
  expect(shortestAngleDelta(from, to)).toBeCloseTo(0.2, 6);
  const mid = lerpAngle(from, to, 0.5);
  expect(Math.abs(shortestAngleDelta(mid, Math.PI))).toBeLessThan(1e-6);
});

test('spherical slerp moves at constant angular speed across a 1.2 rad arc over ±PI', () => {
  const a = sphericalToUnitVector(Math.PI / 2, Math.PI - 0.6);
  const b = sphericalToUnitVector(Math.PI / 2, -Math.PI + 0.6);
  expect(vecAngularDistance(a, b)).toBeCloseTo(1.2, 6);

  // At alpha = 0.25 over a 1.2 rad arc, true slerp sits at exactly 0.3 rad from a,
  // whereas normalised lerp (nlerp) lags at ~0.2704 rad (~0.03 rad error).
  const quarter = slerpUnitVectors(a, b, 0.25);
  expect(Math.hypot(quarter[0], quarter[1], quarter[2])).toBeCloseTo(1, 6);
  expect(vecAngularDistance(a, quarter)).toBeCloseTo(0.3, 6);
  expect(vecAngularDistance(quarter, b)).toBeCloseTo(0.9, 6);

  const nlerpRaw: [number, number, number] = [
    0.75 * a[0] + 0.25 * b[0],
    0.75 * a[1] + 0.25 * b[1],
    0.75 * a[2] + 0.25 * b[2],
  ];
  const nlerpLen = Math.hypot(nlerpRaw[0], nlerpRaw[1], nlerpRaw[2]);
  const nlerp: [number, number, number] = [
    nlerpRaw[0] / nlerpLen,
    nlerpRaw[1] / nlerpLen,
    nlerpRaw[2] / nlerpLen,
  ];
  expect(vecAngularDistance(quarter, nlerp)).toBeGreaterThan(0.02);

  // Midpoint still crosses the ±PI meridian cleanly on the unit sphere
  const mid = slerpUnitVectors(a, b, 0.5);
  expect(Math.hypot(mid[0], mid[1], mid[2])).toBeCloseTo(1, 6);
  const { theta, phi } = unitVectorToSpherical(mid);
  expect(theta).toBeCloseTo(Math.PI / 2, 6);
  expect(Math.abs(shortestAngleDelta(phi, Math.PI))).toBeLessThan(1e-5);
});

test('slerpUnitVectors handles antipodal unit vectors without NaN', () => {
  const a: [number, number, number] = [0, 0, 1];
  const b: [number, number, number] = [0, 0, -1];
  const mid = slerpUnitVectors(a, b, 0.5);
  expect(Number.isFinite(mid[0]) && Number.isFinite(mid[1]) && Number.isFinite(mid[2])).toBe(true);
  expect(Math.hypot(mid[0], mid[1], mid[2])).toBeCloseTo(1, 6);
  expect(vecAngularDistance(a, mid)).toBeCloseTo(Math.PI / 2, 6);
  expect(vecAngularDistance(b, mid)).toBeCloseTo(Math.PI / 2, 6);

  const end = slerpUnitVectors(a, b, 1);
  expect(vecAngularDistance(b, end)).toBeLessThan(1e-6);
});

test('RemoteInterpolator re-anchors idle gaps so movement resumes smoothly', () => {
  const interp = new RemoteInterpolator();
  // Idle snapshot at t = 1000ms
  interp.push({
    serverTime: 1000,
    theta: Math.PI / 2,
    phi: 1.0,
    bearing: 0,
    altitude: 0,
    groundAltitude: 0,
    velocity: [0, 0],
  }, 1000);
  // 5 seconds later, remote character begins moving
  interp.push({
    serverTime: 6000,
    theta: Math.PI / 2,
    phi: 1.02,
    bearing: 0.1,
    altitude: 0,
    groundAltitude: 0,
    velocity: [0.007, 0],
  }, 6000);
  // Sampling right after wakeup must stay near the idle origin instead of snapping across
  const pose = interp.sample(6000)!;
  expect(pose.phi).toBeLessThan(1.005);
});

test('RemoteInterpolator adapts delay for low server tick rates and snaps teleports', () => {
  const interp = new RemoteInterpolator();
  // Simulate 5 Hz server (200ms intervals)
  for (let i = 0; i < 6; i++) {
    const t = i * 200;
    interp.push({
      serverTime: t,
      theta: Math.PI / 2,
      phi: 1.0 + i * 0.004,
      bearing: 0.2 * i,
      altitude: 0,
      groundAltitude: 0,
      velocity: [0.007, 0],
    }, t);
  }
  expect(interp.interpolationDelayMs).toBeGreaterThanOrEqual(200);

  // Teleport across the globe should snap immediately without mid-air crossing
  interp.push({
    serverTime: 1200,
    theta: Math.PI / 2,
    phi: 2.5,
    bearing: 0,
    altitude: 0,
    groundAltitude: 0,
    velocity: [0, 0],
  }, 1200);
  const snapped = interp.sample(1200)!;
  expect(snapped.phi).toBeCloseTo(2.5, 5);
});

test('RemoteInterpolator glides continuously without freezes or teleports from 1 Hz to 60 Hz', () => {
  // Include 505ms (~2 Hz with realistic setTimeout overshoot) and 1000ms (1 Hz)
  for (const intervalMs of [1000, 505, 200, 100, 1000 / 60]) {
    for (const withHint of [true, false]) {
      const interp = withHint ? new RemoteInterpolator(intervalMs) : new RemoteInterpolator();
      const speedRadPerMs = 0.007 / 300;
      let serverPhi = 1.0;
      // Initial standing snapshot followed by an idle pause
      interp.push({
        serverTime: 100,
        theta: Math.PI / 2,
        phi: serverPhi,
        bearing: Math.PI / 2,
        altitude: 0,
        groundAltitude: 0,
        velocity: [0, 0],
      }, 100);

      let nextTick = 2000;
      let prevPhi = serverPhi;
      let freezeFrames = 0;
      let movingFrames = 0;
      let maxStep = 0;
      const steadyStart = 2000 + Math.max(1500, 2.5 * intervalMs);
      const endTime = steadyStart + 3000;

      for (let t = 2000; t <= endTime; t += 1000 / 60) {
        while (t >= nextTick) {
          serverPhi += speedRadPerMs * intervalMs;
          interp.push({
            serverTime: nextTick,
            theta: Math.PI / 2,
            phi: serverPhi,
            bearing: Math.PI / 2,
            altitude: 0,
            groundAltitude: 0,
            velocity: [0.007, 0],
          }, nextTick);
          nextTick += intervalMs;
        }
        const pose = interp.sample(t)!;
        if (t >= steadyStart) {
          const step = Math.abs(pose.phi - prevPhi);
          if (step < 1e-7) freezeFrames++;
          else movingFrames++;
          maxStep = Math.max(maxStep, step);
        }
        prevPhi = pose.phi;
      }

      const expectedStep = speedRadPerMs * (1000 / 60);
      expect(freezeFrames, `interval=${intervalMs} hint=${withHint} freezeFrames`).toBe(0);
      expect(movingFrames).toBeGreaterThan(150);
      expect(maxStep / expectedStep, `interval=${intervalMs} hint=${withHint} maxStepRatio`).toBeLessThan(1.5);
    }
  }
});

test('RemoteInterpolator glides smoothly during continuous turn-in-place across 1 Hz to 60 Hz', () => {
  const angularSpeed = 0.002; // rad/ms, velocity remains [0, 0]
  for (const intervalMs of [1000, 505, 200, 100, 1000 / 60]) {
    for (const withHint of [true, false]) {
      const interp = withHint ? new RemoteInterpolator(intervalMs) : new RemoteInterpolator();
      let serverBearing = 0.3;
      // Initial idle snapshot
      interp.push({
        serverTime: 100,
        theta: Math.PI / 2,
        phi: 1.0,
        bearing: serverBearing,
        altitude: 0,
        groundAltitude: 0,
        velocity: [0, 0],
      }, 100);

      let nextTick = 2000;
      let prevBearing = serverBearing;
      let freezeFrames = 0;
      let movingFrames = 0;
      let maxStep = 0;
      const steadyStart = 2000 + Math.max(1500, 2.5 * intervalMs);
      const endTime = steadyStart + 3000;

      for (let t = 2000; t <= endTime; t += 1000 / 60) {
        while (t >= nextTick) {
          serverBearing += angularSpeed * intervalMs;
          interp.push({
            serverTime: nextTick,
            theta: Math.PI / 2,
            phi: 1.0,
            bearing: serverBearing,
            altitude: 0,
            groundAltitude: 0,
            velocity: [0, 0],
          }, nextTick);
          nextTick += intervalMs;
        }
        const pose = interp.sample(t)!;
        if (t >= steadyStart) {
          const step = Math.abs(shortestAngleDelta(prevBearing, pose.bearing));
          if (step < 1e-6) freezeFrames++;
          else movingFrames++;
          maxStep = Math.max(maxStep, step);
        }
        prevBearing = pose.bearing;
      }

      const expectedStep = angularSpeed * (1000 / 60);
      expect(freezeFrames, `turn interval=${intervalMs} hint=${withHint} freezeFrames`).toBe(0);
      expect(movingFrames).toBeGreaterThan(150);
      expect(maxStep / expectedStep, `turn interval=${intervalMs} hint=${withHint} maxStepRatio`).toBeLessThan(1.5);
    }
  }

  // Verify bounded extrapolation also advances bearing when a turn-in-place packet is briefly late
  const extrapInterp = new RemoteInterpolator(100);
  extrapInterp.push({ serverTime: 1000, theta: Math.PI / 2, phi: 1, bearing: 0.0, altitude: 0, groundAltitude: 0, velocity: [0, 0] }, 1000);
  extrapInterp.push({ serverTime: 1100, theta: Math.PI / 2, phi: 1, bearing: 0.2, altitude: 0, groundAltitude: 0, velocity: [0, 0] }, 1100);
  // Sample past last.serverTime (1100) by 25ms -> renderTime = 1125 -> should extrapolate bearing beyond 0.2
  const extrapPose = extrapInterp.sample(1125 + extrapInterp.interpolationDelayMs)!;
  expect(extrapPose.bearing).toBeGreaterThan(0.22);
});

test('RemoteInterpolator widens delay under 60 Hz arrival jitter to prevent stalls', () => {
  const intervalMs = 1000 / 60;
  const speedRadPerMs = 0.007 / 300;
  const interp = new RemoteInterpolator(intervalMs);
  // Simulate 60 Hz packets delivered over TCP with deterministic in-order ±60ms jitter
  let lastArrival = 0;
  const arrivals: { serverTime: number; arrivalTime: number; phi: number }[] = [];
  for (let i = 0; i < 360; i++) {
    const serverTime = i * intervalMs;
    // Alternating bursty delay between 90ms and 210ms (150 ± 60 ms), monotonic in-order
    const wave = Math.sin(i * 0.35) * 60;
    const arrivalTime = Math.max(lastArrival + 0.5, serverTime + 150 + wave);
    lastArrival = arrivalTime;
    arrivals.push({ serverTime, arrivalTime, phi: 1.0 + speedRadPerMs * serverTime });
  }

  let idx = 0;
  let prevPhi = 1.0;
  let freezeFrames = 0;
  let movingFrames = 0;
  for (let t = 0; t <= 5500; t += intervalMs) {
    while (idx < arrivals.length && arrivals[idx].arrivalTime <= t) {
      const a = arrivals[idx++];
      interp.push({
        serverTime: a.serverTime,
        theta: Math.PI / 2,
        phi: a.phi,
        bearing: Math.PI / 2,
        altitude: 0,
        groundAltitude: 0,
        velocity: [0.007, 0],
      }, a.arrivalTime);
    }
    const pose = interp.sample(t);
    if (pose && t >= 2000 && t <= 5000) {
      const step = Math.abs(pose.phi - prevPhi);
      if (step < 1e-7) freezeFrames++;
      else movingFrames++;
    }
    if (pose) prevPhi = pose.phi;
  }

  expect(interp.interpolationDelayMs).toBeGreaterThan(80);
  expect(movingFrames).toBeGreaterThan(150);
  expect(freezeFrames).toBe(0);
});

test('server stepWorld drains a 150ms network jitter burst without leaving a permanent backlog', () => {
  const res = runServerProbe<{
    afterBurstQueueLen: number;
    afterBurstProcessed: number;
    expectedAfterBurst: number;
    finalQueueLen: number;
    finalProcessed: number;
    expectedFinal: number;
  }>('_budget_probe.mjs', `
    import { Planet } from './scene/Planet.js';
    import { Character } from './scene/Character.js';
    import { Game, FRAME_DURATION, stepWorld } from './Game.js';
    import { normalizeMovementActions } from '#shared/Input.js';

    const planet = new Planet();
    await new Promise(resolve => {
      const check = () => planet.altitudeMap.width > 0 ? resolve() : setTimeout(check, 20);
      check();
    });

    const theta = Math.PI / 2;
    const phi = Math.PI / 2;
    const alt = Game.getAltitudeFromSphericalPosition(theta, phi, planet);
    const chars = {
      '0': new Character({ sphericalPosition: { theta, phi, rho: 0 }, altitude: alt, bearing: 0.5 })
    };
    const queue = [];
    const budgets = new Map();
    const emptyTimers = new Map();
    const getQueue = (id) => id === '0' ? queue : undefined;

    let seq = 1;
    const pushCmd = () => queue.push({ seq: seq++, dt: FRAME_DURATION, actions: normalizeMovementActions({ forward: true }) });

    // 30 normal 60 Hz ticks
    for (let i = 0; i < 30; i++) {
      pushCmd();
      stepWorld(FRAME_DURATION, planet, getQueue, chars, budgets, emptyTimers);
    }
    // 150ms network stall: 9 ticks with no arriving inputs
    for (let i = 0; i < 9; i++) {
      stepWorld(FRAME_DURATION, planet, getQueue, chars, budgets, emptyTimers);
    }
    // Burst arrives: 9 delayed inputs + 1 current input = 10 inputs in one tick
    for (let i = 0; i < 10; i++) pushCmd();
    stepWorld(FRAME_DURATION, planet, getQueue, chars, budgets, emptyTimers);
    const afterBurstQueueLen = queue.length;
    const afterBurstProcessed = chars['0'].lastProcessedInput;

    // Follow up with 5 normal ticks to verify steady draining
    for (let i = 0; i < 5; i++) {
      pushCmd();
      stepWorld(FRAME_DURATION, planet, getQueue, chars, budgets, emptyTimers);
    }
    console.log(JSON.stringify({
      afterBurstQueueLen,
      afterBurstProcessed,
      expectedAfterBurst: 40,
      finalQueueLen: queue.length,
      finalProcessed: chars['0'].lastProcessedInput,
      expectedFinal: 45,
    }));
  `);
  expect(res.afterBurstQueueLen).toBe(0);
  expect(res.afterBurstProcessed).toBe(res.expectedAfterBurst);
  expect(res.finalQueueLen).toBe(0);
  expect(res.finalProcessed).toBe(res.expectedFinal);
});

test('server stepWorld lands an airborne input-queue character after the empty-queue grace period', () => {
  const res = runServerProbe<{
    airHeightAfterJump: number;
    airHeightDuringGrace: number;
    finalAirHeight: number;
    finalVel: number[];
    talkPreserved: string | boolean;
  }>('_airborne_stall_probe.mjs', `
    import { Planet } from './scene/Planet.js';
    import { Character } from './scene/Character.js';
    import { Game, FRAME_DURATION, stepWorld } from './Game.js';
    import { normalizeMovementActions } from '#shared/Input.js';

    const planet = new Planet();
    await new Promise(resolve => {
      const check = () => planet.altitudeMap.width > 0 ? resolve() : setTimeout(check, 20);
      check();
    });

    const theta = Math.PI / 2;
    const phi = Math.PI / 2;
    const alt = Game.getAltitudeFromSphericalPosition(theta, phi, planet);
    const c = new Character({ sphericalPosition: { theta, phi, rho: 0 }, altitude: alt, bearing: 0.5 });
    c.currentActions['talk'] = 'mid-jump';
    const chars = { '0': c };
    const queue = [{ seq: 1, dt: FRAME_DURATION, actions: normalizeMovementActions({ jump: true, forward: true }) }];
    const budgets = new Map();
    const emptyTimers = new Map();
    const getQueue = (id) => id === '0' ? queue : undefined;

    // Tick 1: jump executes
    stepWorld(FRAME_DURATION, planet, getQueue, chars, budgets, emptyTimers);
    const airHeightAfterJump = c.altitude - c.groundAltitude;

    // Next 10 ticks (~167ms < 250ms grace): client stalls, server holds state during grace window
    for (let i = 0; i < 10; i++)
      stepWorld(FRAME_DURATION, planet, getQueue, chars, budgets, emptyTimers);
    const airHeightDuringGrace = c.altitude - c.groundAltitude;

    // Run 60 more empty ticks (~1000ms > grace + 400ms jump): server must settle character onto ground
    for (let i = 0; i < 60; i++)
      stepWorld(FRAME_DURATION, planet, getQueue, chars, budgets, emptyTimers);
    console.log(JSON.stringify({
      airHeightAfterJump,
      airHeightDuringGrace,
      finalAirHeight: c.altitude - c.groundAltitude,
      finalVel: [...c.velocity],
      talkPreserved: c.currentActions['talk'],
    }));
  `);
  expect(res.airHeightAfterJump).toBeGreaterThan(0.1);
  expect(res.airHeightDuringGrace).toBeCloseTo(res.airHeightAfterJump, 9);
  expect(res.finalAirHeight).toBeLessThan(1e-6);
  expect(res.finalVel[0]).toBe(0);
  expect(res.finalVel[1]).toBe(0);
  expect(res.talkPreserved).toBe('mid-jump');
});

test('server ignores duplicate seq without burning budget and drops oldest when queue is full', () => {
  const res = runServerProbe<{
    processedAfterDupes: number;
    queueLenAfterDupes: number;
    fullQueueLen: number;
    firstSeq: number;
    lastSeq: number;
    maxQueue: number;
  }>('_seq_queue_probe.mjs', `
    import { Planet } from './scene/Planet.js';
    import { Character } from './scene/Character.js';
    import { Game, FRAME_DURATION, stepWorld } from './Game.js';
    import { MAX_INPUT_QUEUE, enqueueInput } from './Network.js';
    import { normalizeMovementActions } from '#shared/Input.js';

    const planet = new Planet();
    await new Promise(resolve => {
      const check = () => planet.altitudeMap.width > 0 ? resolve() : setTimeout(check, 20);
      check();
    });

    const theta = Math.PI / 2;
    const phi = Math.PI / 2;
    const alt = Game.getAltitudeFromSphericalPosition(theta, phi, planet);
    const c = new Character({ sphericalPosition: { theta, phi, rho: 0 }, altitude: alt, bearing: 0.5 });
    c.lastProcessedInput = 10;
    const chars = { '0': c };

    // 25 duplicate/stale seqs ahead of 2 fresh commands, with exact 2-frame budget
    const queue = [];
    for (let i = 0; i < 25; i++)
      queue.push({ seq: 5, dt: FRAME_DURATION, actions: normalizeMovementActions({ forward: true }) });
    queue.push({ seq: 11, dt: FRAME_DURATION, actions: normalizeMovementActions({ forward: true }) });
    queue.push({ seq: 12, dt: FRAME_DURATION, actions: normalizeMovementActions({ forward: true }) });

    const budgets = new Map([['0', FRAME_DURATION]]);
    const emptyTimers = new Map();
    const getQueue = (id) => id === '0' ? queue : undefined;

    // One tick adds FRAME_DURATION -> total budget = 2 * FRAME_DURATION, enough for seq 11 & 12
    // ONLY if the 25 duplicate seq=5 entries burn zero budget.
    stepWorld(FRAME_DURATION, planet, getQueue, chars, budgets, emptyTimers);
    const processedAfterDupes = c.lastProcessedInput;
    const queueLenAfterDupes = queue.length;

    // Test enqueueInput: ignores stale/out-of-order and drops oldest on overflow so newest tail is kept
    const q2 = [];
    const c2 = new Character({ sphericalPosition: { theta, phi, rho: 0 }, altitude: alt, bearing: 0.5 });
    c2.lastProcessedInput = 5;
    enqueueInput(q2, c2, { seq: 5, dt: FRAME_DURATION, actions: normalizeMovementActions({ forward: true }) });
    enqueueInput(q2, c2, { seq: 3, dt: FRAME_DURATION, actions: normalizeMovementActions({ forward: true }) });
    for (let s = 6; s <= MAX_INPUT_QUEUE + 15; s++) {
      enqueueInput(q2, c2, { seq: s, dt: FRAME_DURATION, actions: normalizeMovementActions({ forward: true }) });
      // Duplicate of tail must be ignored
      enqueueInput(q2, c2, { seq: s, dt: FRAME_DURATION, actions: normalizeMovementActions({ forward: true }) });
    }

    console.log(JSON.stringify({
      processedAfterDupes,
      queueLenAfterDupes,
      fullQueueLen: q2.length,
      firstSeq: q2[0].seq,
      lastSeq: q2[q2.length - 1].seq,
      maxQueue: MAX_INPUT_QUEUE,
    }));
  `);
  expect(res.processedAfterDupes).toBe(12);
  expect(res.queueLenAfterDupes).toBe(0);
  expect(res.fullQueueLen).toBe(res.maxQueue);
  expect(res.firstSeq).toBe(16);
  expect(res.lastSeq).toBe(res.maxQueue + 15);
});

test('PredictionBuffer records sequenced commands and drops acknowledged inputs', () => {
  const buffer = new PredictionBuffer();
  const c1 = buffer.record(16.67, { forward: true });
  const c2 = buffer.record(16.67, { forward: true, left: true });
  const c3 = buffer.record(16.67, { forward: true, left: true });
  expect(c1.seq).toBe(1);
  expect(c3.seq).toBe(3);
  expect(buffer.pendingCount).toBe(3);

  const remaining = buffer.acknowledge(c1.seq);
  expect(remaining.map(c => c.seq)).toEqual([c2.seq, c3.seq]);
  expect(buffer.pendingCount).toBe(2);
});

test('VisualSmoother accumulates small corrections, decays exponentially, and resets on large jumps', () => {
  const smoother = new VisualSmoother();
  smoother.addError(
    { theta: 1.5, phi: 1.0, altitude: 0, bearing: 0.1 },
    { theta: 1.505, phi: 1.005, altitude: 0, bearing: 0.12 }
  );
  expect(Math.abs(smoother.offset.theta)).toBeCloseTo(0.005, 6);
  expect(Math.abs(smoother.offset.phi)).toBeCloseTo(0.005, 6);
  smoother.decay(130);
  expect(Math.abs(smoother.offset.theta)).toBeLessThan(0.001);

  // Large correction (teleport) must snap immediately by resetting offset to zero
  smoother.addError(
    { theta: 1.5, phi: 1.0, altitude: 0, bearing: 0 },
    { theta: 1.8, phi: 2.0, altitude: 0, bearing: 0 }
  );
  expect(smoother.offset).toEqual({ theta: 0, phi: 0, altitude: 0, bearing: 0 });

  // Repeated small corrections whose cumulative sum exceeds the threshold must also reset safely
  for (let i = 0; i < 3; i++) {
    smoother.addError(
      { theta: 1.525, phi: 1.0, altitude: 0, bearing: 0 },
      { theta: 1.5, phi: 1.0, altitude: 0, bearing: 0 }
    );
  }
  expect(smoother.offset).toEqual({ theta: 0, phi: 0, altitude: 0, bearing: 0 });
});

// Deterministic replay convergence: server state at seq K plus client's replayed
// unacknowledged inputs (K+1..N) must land identically to where the real server
// lands after stepping 1..N on the same altitude map.
test('reconcileCharacter converges to the real server state after replaying unacknowledged inputs', async ({ page }) => {
  const dt = 1000 / 60;
  const startPose = { theta: Math.PI / 2, phi: Math.PI / 2, bearing: 0.85 };
  const inputScript: MovementActions[] = [];
  for (let i = 0; i < 60; i++) {
    if (i < 20)
      inputScript.push({ forward: true, left: true });
    else if (i === 20)
      inputScript.push({ forward: true, jump: true });
    else if (i < 45)
      inputScript.push({ forward: true, right: true });
    else
      inputScript.push({});
  }
  const ackIndex = 24; // server has processed inputs 1..24; inputs 25..60 remain unacknowledged

  type Snap = {
    bearing: number;
    sphericalPosition: { theta: number; phi: number; rho: number };
    altitude: number;
    groundAltitude: number;
    velocity: number[];
    currentActions: Record<string, boolean | string>;
    lastProcessedInput: number;
  };
  const serverResult = runServerProbe<{
    startAlt: number;
    ackState: Snap;
    normalFinal: Snap;
    perturbedAck: Snap;
    perturbedFinal: Snap;
  }>('_replay_probe.mjs', `
    import { Planet } from './scene/Planet.js';
    import { Character } from './scene/Character.js';
    import { Game, stepCharacter } from './Game.js';
    import { normalizeMovementActions } from '#shared/Input.js';

    const planet = new Planet();
    await new Promise(resolve => {
      const check = () => planet.altitudeMap.width > 0 ? resolve() : setTimeout(check, 20);
      check();
    });
    const start = ${JSON.stringify(startPose)};
    const inputs = ${JSON.stringify(inputScript)};
    const dt = ${dt};
    const ackIndex = ${ackIndex};
    const startAlt = Game.getAltitudeFromSphericalPosition(start.theta, start.phi, planet);

    function makeChar() {
      return new Character({
        sphericalPosition: { theta: start.theta, phi: start.phi, rho: 0 },
        altitude: startAlt,
        bearing: start.bearing,
      });
    }

    function snapshot(c, seq) {
      return {
        bearing: c.bearing,
        sphericalPosition: { ...c.sphericalPosition },
        altitude: c.altitude,
        groundAltitude: c.groundAltitude,
        velocity: [...c.velocity],
        currentActions: { ...c.currentActions },
        lastProcessedInput: seq,
      };
    }

    // Normal run: server runs 1..ackIndex, emits authoritative state, then runs ackIndex+1..N
    const normalChar = makeChar();
    let ackState = null;
    for (let i = 0; i < inputs.length; i++) {
      normalChar.currentActions = normalizeMovementActions(inputs[i]);
      stepCharacter(normalChar, dt, planet);
      if (i + 1 === ackIndex)
        ackState = snapshot(normalChar, ackIndex);
    }
    const normalFinal = snapshot(normalChar, inputs.length);

    // Perturbed run: server nudges position at seq=ackIndex (simulating misprediction),
    // emits authoritative state, then continues processing inputs ackIndex+1..N
    const perturbedChar = makeChar();
    let perturbedAck = null;
    for (let i = 0; i < inputs.length; i++) {
      perturbedChar.currentActions = normalizeMovementActions(inputs[i]);
      stepCharacter(perturbedChar, dt, planet);
      if (i + 1 === ackIndex) {
        perturbedChar.sphericalPosition.theta += 0.002;
        perturbedChar.sphericalPosition.phi -= 0.003;
        perturbedChar.bearing += 0.05;
        perturbedChar.groundAltitude = Game.getAltitudeFromSphericalPosition(
          perturbedChar.sphericalPosition.theta, perturbedChar.sphericalPosition.phi, planet);
        perturbedChar.altitude = Math.max(perturbedChar.altitude, perturbedChar.groundAltitude);
        perturbedAck = snapshot(perturbedChar, ackIndex);
      }
    }
    const perturbedFinal = snapshot(perturbedChar, inputs.length);

    console.log(JSON.stringify({ startAlt, ackState, normalFinal, perturbedAck, perturbedFinal }));
  `);

  // Now run the exact client prediction + reconcileCharacter on the real browser client & map
  await ignoreServerStateUpdates(page);
  await openGame(page);
  const clientResult = await page.evaluate(async ({ startPose, startAlt, inputScript, dt, ackState, perturbedAck }) => {
    const sceneUrl: string = '/js/scene/Scene.js';
    const charUrl: string = '/js/scene/Character.js';
    const gameUrl: string = '/js/Game.js';
    const predUrl: string = '/js/Prediction.js';
    const { Scene } = await import(sceneUrl);
    const { Character } = await import(charUrl);
    const { stepCharacter, reconcileCharacter } = await import(gameUrl);
    const { PredictionBuffer } = await import(predUrl);

    function runClientScenario(serverAck: typeof ackState) {
      const char = new Character({
        sphericalPosition: { theta: startPose.theta, phi: startPose.phi, rho: 0 },
        altitude: startAlt,
        bearing: startPose.bearing,
      });
      const buffer = new PredictionBuffer();
      for (const actions of inputScript) {
        const cmd = buffer.record(dt, actions);
        char.currentActions = { ...cmd.actions };
        stepCharacter(char, cmd.dt, Scene.planet);
      }
      reconcileCharacter(char, serverAck, buffer, Scene.planet);
      return {
        theta: char.sphericalPosition.theta,
        phi: char.sphericalPosition.phi,
        bearing: char.bearing,
        altitude: char.altitude,
        groundAltitude: char.groundAltitude,
        velocity: [...char.velocity],
        pendingCount: buffer.pendingCount,
        smootherOffset: { ...char.smoother.offset },
      };
    }

    return {
      normal: runClientScenario(ackState),
      perturbed: runClientScenario(perturbedAck),
    };
  }, {
    startPose,
    startAlt: serverResult.startAlt,
    inputScript,
    dt,
    ackState: serverResult.ackState,
    perturbedAck: serverResult.perturbedAck,
  });

  // 1. Exact prediction + reconciliation lands identically on the server's final state
  expect(clientResult.normal.pendingCount).toBe(inputScript.length - ackIndex);
  expect(angularDistance(clientResult.normal, serverResult.normalFinal.sphericalPosition)).toBeLessThan(1e-9);
  expect(Math.abs(shortestAngleDelta(clientResult.normal.bearing, serverResult.normalFinal.bearing))).toBeLessThan(1e-9);
  expect(clientResult.normal.altitude).toBeCloseTo(serverResult.normalFinal.altitude, 9);
  expect(clientResult.normal.groundAltitude).toBeCloseTo(serverResult.normalFinal.groundAltitude, 9);
  expect(clientResult.normal.velocity[0]).toBeCloseTo(serverResult.normalFinal.velocity[0], 9);
  expect(clientResult.normal.velocity[1]).toBeCloseTo(serverResult.normalFinal.velocity[1], 9);
  expect(Math.hypot(clientResult.normal.smootherOffset.theta, clientResult.normal.smootherOffset.phi)).toBeLessThan(1e-9);

  // 2. After a server-side correction at seq=24, replaying unacknowledged inputs 25..60
  //    converges identically to the perturbed server state while recording a smooth visual offset
  expect(angularDistance(clientResult.perturbed, serverResult.perturbedFinal.sphericalPosition)).toBeLessThan(1e-9);
  expect(Math.abs(shortestAngleDelta(clientResult.perturbed.bearing, serverResult.perturbedFinal.bearing))).toBeLessThan(1e-9);
  expect(clientResult.perturbed.altitude).toBeCloseTo(serverResult.perturbedFinal.altitude, 9);
  expect(Math.hypot(clientResult.perturbed.smootherOffset.theta, clientResult.perturbed.smootherOffset.phi)).toBeGreaterThan(1e-4);
});

// End-to-end live browser + live server reconciliation under 150ms delayed server updates
test('live client prediction and reconciliation converge to server state under delayed updates', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { latestServer: null as null | {
      theta: number; phi: number; bearing: number; altitude: number; lastProcessedInput: number;
    } };
    (window as unknown as { __netProbe: typeof state }).__netProbe = state;
    const NativeWS = window.WebSocket;
    window.WebSocket = function (url: string | URL, protocols?: string | string[]) {
      const ws = new NativeWS(url, protocols);
      let clientId: string | null = null;
      let userHandler: ((ev: MessageEvent) => void) | null = null;
      Object.defineProperty(ws, 'onmessage', {
        get() { return userHandler; },
        set(fn: ((ev: MessageEvent) => void) | null) {
          userHandler = fn;
          ws.addEventListener('message', (ev: MessageEvent) => {
            if (!userHandler) return;
            const parsed = JSON.parse(String(ev.data));
            if (parsed.action === 'acceptConnection') {
              clientId = String(parsed.clientId);
              userHandler(ev);
              return;
            }
            if (parsed.action === 'updateState') {
              // Delay server state updates by 150ms so multiple inputs stay unacknowledged in flight
              setTimeout(() => {
                if (clientId && parsed.characterStates?.[clientId]) {
                  const s = parsed.characterStates[clientId];
                  state.latestServer = {
                    theta: s.sphericalPosition.theta,
                    phi: s.sphericalPosition.phi,
                    bearing: s.bearing,
                    altitude: s.altitude,
                    lastProcessedInput: s.lastProcessedInput ?? 0,
                  };
                }
                userHandler?.(ev);
              }, 150);
              return;
            }
            userHandler(ev);
          });
        },
      });
      return ws;
    } as unknown as typeof WebSocket;
    window.WebSocket.prototype = NativeWS.prototype;
  });

  await openGame(page);
  const start = (await readScene(page)).player!;

  // Move forward while turning under 150ms delayed reconciliation
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(800);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('ArrowUp');

  // Wait for delayed authoritative snapshots to drain and settle
  await page.waitForTimeout(500);

  const finalClient = (await readScene(page)).player!;
  const latestServer = await page.evaluate(() =>
    (window as unknown as {
      __netProbe: { latestServer: { theta: number; phi: number; bearing: number; altitude: number; lastProcessedInput: number } | null };
    }).__netProbe.latestServer
  );

  expect(latestServer).not.toBeNull();
  expect(latestServer!.lastProcessedInput).toBeGreaterThan(20);
  expect(angularDistance(start, finalClient)).toBeGreaterThan(0.005);
  expect(angularDistance(finalClient, latestServer!)).toBeLessThan(1e-5);
  expect(Math.abs(shortestAngleDelta(finalClient.bearing, latestServer!.bearing))).toBeLessThan(1e-5);
  expect(finalClient.altitude).toBeCloseTo(latestServer!.altitude, 5);
});

// End-to-end 2-client test: remote player glides continuously on observer screen
// even when state snapshots arrive at a low 5 Hz (200ms) cadence.
test('a continuously moving remote player glides smoothly without freeze or teleport under 5 Hz updates', async ({ page, browser }) => {
  // Throttle incoming updateState on the observer page to 5 Hz (every 200ms) to expose
  // any interpolation freeze/teleport artifacts without needing a separate server process.
  await page.addInitScript(() => {
    const NativeWS = window.WebSocket;
    window.WebSocket = function (url: string | URL, protocols?: string | string[]) {
      const ws = new NativeWS(url, protocols);
      let userHandler: ((ev: MessageEvent) => void) | null = null;
      let lastDelivered = 0;
      Object.defineProperty(ws, 'onmessage', {
        get() { return userHandler; },
        set(fn: ((ev: MessageEvent) => void) | null) {
          userHandler = fn;
          ws.addEventListener('message', (ev: MessageEvent) => {
            if (!userHandler) return;
            const text = String(ev.data);
            if (text.includes('"updateState"')) {
              const now = performance.now();
              if (now - lastDelivered < 195)
                return;
              lastDelivered = now;
            }
            userHandler(ev);
          });
        },
      });
      return ws;
    } as unknown as typeof WebSocket;
    window.WebSocket.prototype = NativeWS.prototype;
  });

  await openGame(page);
  // Use a separate browser context (window) so both observer and mover run at full 60fps
  const secondContext = await browser.newContext();
  const second = await secondContext.newPage();
  try {
    await openGame(second);
    await expect.poll(async () => (await readScene(page)).characters).toBe(2);

    // Record the remote character's rendered 3D mesh position on every rendered frame
    await page.evaluate(async () => {
      const sceneUrl: string = '/js/scene/Scene.js';
      const networkUrl: string = '/js/Network.js';
      const viewUrl: string = '/js/View.js';
      const { Scene } = await import(sceneUrl);
      const { Network } = await import(networkUrl);
      const { view } = await import(viewUrl);
      const frames: { t: number; x: number; y: number; z: number }[] = [];
      (window as unknown as { __remoteFrames: typeof frames }).__remoteFrames = frames;
      const origUpdate = view.update.bind(view);
      view.update = () => {
        origUpdate();
        const localId = String(Network.clientId);
        const other = Object.entries(Scene.objects ?? {}).find(([id]) => id !== localId)?.[1] as
          | { model: { position: { x: number; y: number; z: number } } | null }
          | undefined;
        if (other?.model) {
          frames.push({
            t: performance.now(),
            x: other.model.position.x,
            y: other.model.position.y,
            z: other.model.position.z,
          });
        }
      };
    });

    await second.bringToFront();
    await second.keyboard.down('ArrowUp');
    await second.waitForTimeout(2600);
    await second.keyboard.up('ArrowUp');
    await page.waitForTimeout(300);

    const frames = await page.evaluate(() =>
      (window as unknown as { __remoteFrames: { t: number; x: number; y: number; z: number }[] }).__remoteFrames
    );

    const t0 = frames[0]?.t ?? 0;
    // Steady-state window after initial 5 Hz buffer ramp-up
    const steady = frames.filter(f => f.t - t0 >= 900 && f.t - t0 <= 2400);
    expect(steady.length).toBeGreaterThan(40);

    let freezeFrames = 0;
    let maxStep = 0;
    let totalDist = 0;
    for (let i = 1; i < steady.length; i++) {
      const step = Math.hypot(
        steady[i].x - steady[i - 1].x,
        steady[i].y - steady[i - 1].y,
        steady[i].z - steady[i - 1].z
      );
      totalDist += step;
      if (step < 1e-4) freezeFrames++;
      maxStep = Math.max(maxStep, step);
    }
    const avgStep = totalDist / (steady.length - 1);
    expect(totalDist).toBeGreaterThan(3);
    expect(freezeFrames).toBe(0);
    expect(maxStep / avgStep).toBeLessThan(2.0);
    expect(pageErrors.get(second) ?? [], 'uncaught second-page errors').toEqual([]);
  } finally {
    await secondContext.close();
  }
});

test('a newly joining player immediately sees an idle existing player chat balloon', async ({ page, browser }) => {
  await openGame(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('still here!');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await readScene(page)).player!.balloonText).toBe('still here!');
  // Let server broadcast settle so Player 1 is completely idle before Player 2 connects
  await page.waitForTimeout(300);

  const secondContext = await browser.newContext();
  const second = await secondContext.newPage();
  try {
    await openGame(second);
    await expect.poll(async () => (await readScene(second)).characters).toBe(2);
    // Without Player 1 moving or sending any updateState, Player 2 must see Player 1's balloon
    await expect.poll(() => second.evaluate(async () => {
      const sceneUrl: string = '/js/scene/Scene.js';
      const networkUrl: string = '/js/Network.js';
      const { Scene } = await import(sceneUrl);
      const { Network } = await import(networkUrl);
      const localId = String(Network.clientId);
      const other = Object.entries(Scene.objects ?? {}).find(([id]) => id !== localId)?.[1] as
        | { balloonText: string; balloonModel: unknown }
        | undefined;
      return other ? { text: other.balloonText, hasBalloon: !!other.balloonModel } : null;
    })).toEqual({ text: 'still here!', hasBalloon: true });
    expect(pageErrors.get(second) ?? [], 'uncaught second-page errors').toEqual([]);
  } finally {
    await secondContext.close();
  }
});
