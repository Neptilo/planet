import { test, expect } from '@playwright/test';
import {
  RemoteInterpolator,
  lerpAngle,
  shortestAngleDelta,
  slerpUnitVectors,
  sphericalToUnitVector,
  unitVectorToSpherical,
} from '../client/ts/Interpolation.js';
import { PredictionBuffer, VisualSmoother } from '../client/ts/Prediction.js';

test('shortestAngleDelta and lerpAngle cross ±PI along the short arc', () => {
  const from = Math.PI - 0.1;
  const to = -Math.PI + 0.1;
  expect(shortestAngleDelta(from, to)).toBeCloseTo(0.2, 6);
  const mid = lerpAngle(from, to, 0.5);
  expect(Math.abs(shortestAngleDelta(mid, Math.PI))).toBeLessThan(1e-6);
});

test('spherical slerp stays on the unit sphere across the ±PI meridian', () => {
  const a = sphericalToUnitVector(Math.PI / 2, Math.PI - 0.05);
  const b = sphericalToUnitVector(Math.PI / 2, -Math.PI + 0.05);
  const mid = slerpUnitVectors(a, b, 0.5);
  const norm = Math.hypot(mid[0], mid[1], mid[2]);
  expect(norm).toBeCloseTo(1, 6);
  const { theta, phi } = unitVectorToSpherical(mid);
  expect(theta).toBeCloseTo(Math.PI / 2, 6);
  expect(Math.abs(shortestAngleDelta(phi, Math.PI))).toBeLessThan(1e-5);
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
  // Sampling right after wakeup must stay near the idle origin instead of snapping 98% across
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

test('PredictionBuffer acknowledges processed inputs and VisualSmoother decays error', () => {
  const buffer = new PredictionBuffer();
  const c1 = buffer.record(16.67, { forward: true });
  const c2 = buffer.record(16.67, { forward: true, left: true });
  const c3 = buffer.record(16.67, { forward: true, left: true });
  expect(c1.seq).toBe(1);
  expect(c3.seq).toBe(3);

  const remaining = buffer.acknowledge(c1.seq);
  expect(remaining.map(c => c.seq)).toEqual([c2.seq, c3.seq]);

  const smoother = new VisualSmoother();
  smoother.addError(
    { theta: 1.5, phi: 1.0, altitude: 0, bearing: 0.1 },
    { theta: 1.505, phi: 1.005, altitude: 0, bearing: 0.12 }
  );
  expect(Math.abs(smoother.offset.theta)).toBeCloseTo(0.005, 6);
  smoother.decay(130);
  expect(Math.abs(smoother.offset.theta)).toBeLessThan(0.001);
});
