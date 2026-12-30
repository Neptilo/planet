export type RemoteSnapshot = {
    serverTime: number;
    theta: number;
    phi: number;
    bearing: number;
    altitude: number;
    groundAltitude: number;
    velocity: number[];
};

export type InterpolatedPose = {
    theta: number;
    phi: number;
    bearing: number;
    altitude: number;
    groundAltitude: number;
};

type Vec3 = [number, number, number];

const MIN_INTERP_DELAY_MS = 50;
const MAX_INTERP_DELAY_MS = 2500;
const MAX_ACTIVE_INTERVAL_MS = 2500;
const MAX_EXTRAP_MS = 150;
const MAX_BUFFER_SIZE = 32;
const DEFAULT_SNAP_INTERVAL_MS = 1000 / 60;
const TELEPORT_ANGLE_RAD = 0.08;
// Upper bound on plausible walking angular speed (~2.8x max speed on R=100, ~8.5x on R=300)
const MAX_WALK_ANGULAR_SPEED = 0.0002;
const PLAYBACK_SLEW_RATE = 0.15;

export function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

export function shortestAngleDelta(from: number, to: number): number {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function lerpAngle(from: number, to: number, alpha: number): number {
    return from + shortestAngleDelta(from, to) * alpha;
}

export function sphericalToUnitVector(theta: number, phi: number): Vec3 {
    const sinT = Math.sin(theta);
    return [sinT * Math.sin(phi), -sinT * Math.cos(phi), Math.cos(theta)];
}

export function unitVectorToSpherical(v: Vec3, fallbackPhi = 0): { theta: number; phi: number } {
    const theta = Math.acos(clamp(v[2], -1, 1));
    const sinT = Math.sin(theta);
    const phi = sinT > 1e-6 ? Math.atan2(v[0], -v[1]) : fallbackPhi;
    return { theta, phi };
}

export function slerpUnitVectors(a: Vec3, b: Vec3, alpha: number): Vec3 {
    const dot = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1);
    const omega = Math.acos(dot);
    if (omega < 1e-4) {
        const x = a[0] + (b[0] - a[0]) * alpha;
        const y = a[1] + (b[1] - a[1]) * alpha;
        const z = a[2] + (b[2] - a[2]) * alpha;
        const len = Math.hypot(x, y, z) || 1;
        return [x / len, y / len, z / len];
    }
    if (dot < -0.999999) {
        // Antipodal vectors (omega ≈ PI): pick a stable orthogonal unit axis and rotate by alpha * PI
        const ref: Vec3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const proj = ref[0] * a[0] + ref[1] * a[1] + ref[2] * a[2];
        const ox = ref[0] - proj * a[0];
        const oy = ref[1] - proj * a[1];
        const oz = ref[2] - proj * a[2];
        const olen = Math.hypot(ox, oy, oz) || 1;
        const angle = alpha * Math.PI;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        return [
            c * a[0] + s * (ox / olen),
            c * a[1] + s * (oy / olen),
            c * a[2] + s * (oz / olen)
        ];
    }
    const sinOmega = Math.sin(omega);
    const w0 = Math.sin((1 - alpha) * omega) / sinOmega;
    const w1 = Math.sin(alpha * omega) / sinOmega;
    return [
        w0 * a[0] + w1 * b[0],
        w0 * a[1] + w1 * b[1],
        w0 * a[2] + w1 * b[2]
    ];
}

export function angularDistance(a: Vec3, b: Vec3): number {
    return Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
}

function hasVelocity(s: RemoteSnapshot): boolean {
    return Math.abs(s.velocity[0] ?? 0) >= 1e-6 || Math.abs(s.velocity[1] ?? 0) >= 1e-6;
}

function hasPoseChange(a: RemoteSnapshot, b: RemoteSnapshot): boolean {
    if (Math.abs(shortestAngleDelta(a.bearing, b.bearing)) > 1e-5)
        return true;
    if (Math.abs(a.altitude - b.altitude) > 1e-5)
        return true;
    const dist = angularDistance(
        sphericalToUnitVector(a.theta, a.phi),
        sphericalToUnitVector(b.theta, b.phi)
    );
    return dist > 1e-7;
}

export class RemoteInterpolator {
    private snapshots: RemoteSnapshot[] = [];
    private clockOffsetMs: number | null = null;
    private snapIntervalMs = DEFAULT_SNAP_INTERVAL_MS;
    private jitterMs = 0;
    private hasExpectedInterval = false;
    private hasMeasuredInterval = false;
    private prevWasActive = false;
    private lastLocalPushMs: number | null = null;
    private renderTimeMs: number | null = null;
    private lastSampleLocalMs: number | null = null;

    constructor(expectedIntervalMs?: number) {
        if (typeof expectedIntervalMs === 'number' && expectedIntervalMs > 0)
            this.setExpectedInterval(expectedIntervalMs);
    }

    setExpectedInterval(intervalMs: number): void {
        if (!Number.isFinite(intervalMs) || intervalMs <= 0)
            return;
        this.snapIntervalMs = clamp(intervalMs, DEFAULT_SNAP_INTERVAL_MS, MAX_ACTIVE_INTERVAL_MS);
        this.hasExpectedInterval = true;
    }

    get interpolationDelayMs(): number {
        // Keep at least one full snapshot interval plus safety margin and observed jitter so
        // renderTime stays inside [s0, s1] across 1-60 Hz tick rates and jittery TCP links.
        const margin = clamp(0.5 * this.snapIntervalMs, 35, 250);
        const maxDelay = Math.max(MAX_INTERP_DELAY_MS, this.snapIntervalMs * 1.5 + 250);
        return clamp(
            Math.max(MIN_INTERP_DELAY_MS, this.snapIntervalMs + margin + 1.5 * this.jitterMs),
            MIN_INTERP_DELAY_MS,
            maxDelay
        );
    }

    reset(): void {
        this.snapshots = [];
        this.clockOffsetMs = null;
        this.snapIntervalMs = DEFAULT_SNAP_INTERVAL_MS;
        this.jitterMs = 0;
        this.hasExpectedInterval = false;
        this.hasMeasuredInterval = false;
        this.prevWasActive = false;
        this.lastLocalPushMs = null;
        this.renderTimeMs = null;
        this.lastSampleLocalMs = null;
    }

    push(snapshot: RemoteSnapshot, localNowMs: number): void {
        const sampleOffset = snapshot.serverTime - localNowMs;
        if (this.clockOffsetMs === null) {
            this.clockOffsetMs = sampleOffset;
        } else {
            // Higher offset means less packet/main-thread queuing delay: track upper envelope faster
            // so an initial page-load stall never leaves the clock biased low.
            const delta = sampleOffset - this.clockOffsetMs;
            if (delta > 0) {
                this.clockOffsetMs += delta * (delta > 30 ? 0.5 : 0.25);
            } else {
                this.clockOffsetMs += delta * 0.05;
            }
        }

        const prev = this.snapshots.length > 0 ? this.snapshots[this.snapshots.length - 1] : null;
        if (prev) {
            if (snapshot.serverTime <= prev.serverTime)
                return;

            const dt = snapshot.serverTime - prev.serverTime;
            // Anti-teleport: scale threshold with dt so low server tick rates on small planets
            // never false-trigger a snap, while genuine teleports clear history immediately.
            const dist = angularDistance(
                sphericalToUnitVector(prev.theta, prev.phi),
                sphericalToUnitVector(snapshot.theta, snapshot.phi)
            );
            const teleportThreshold = Math.max(TELEPORT_ANGLE_RAD, dt * MAX_WALK_ANGULAR_SPEED);
            if (dist > teleportThreshold) {
                this.snapshots = [{ ...snapshot, velocity: [...snapshot.velocity] }];
                this.prevWasActive = hasVelocity(snapshot);
                this.lastLocalPushMs = localNowMs;
                this.renderTimeMs = null;
                this.lastSampleLocalMs = null;
                return;
            }

            const cadenceKnown = this.hasExpectedInterval || this.hasMeasuredInterval;
            const prevStationary = !this.prevWasActive;
            const isIdleGap =
                dt > MAX_ACTIVE_INTERVAL_MS ||
                (prevStationary && dt > 1.5 * this.snapIntervalMs) ||
                (!hasVelocity(prev) && cadenceKnown && dt > Math.max(2.5 * this.snapIntervalMs, 600));

            // Update active snapshot interval and arrival-jitter estimates whenever packets arrive
            // during continuous motion OR turn-in-place (including 1-2 Hz server tick rates).
            if (!isIdleGap && this.prevWasActive && dt <= MAX_ACTIVE_INTERVAL_MS) {
                const arrivalDt = this.lastLocalPushMs !== null ? Math.max(0, localNowMs - this.lastLocalPushMs) : dt;
                const arrivalJitter = Math.abs(arrivalDt - dt);
                const queuingDelay = Math.max(0, this.clockOffsetMs - sampleOffset);
                const observedJitter = Math.min(MAX_ACTIVE_INTERVAL_MS, Math.max(arrivalJitter, queuingDelay));
                if (!cadenceKnown) {
                    this.snapIntervalMs = dt;
                    this.jitterMs = observedJitter;
                    this.hasMeasuredInterval = true;
                    // Re-seed playback clock now that the real server cadence is known
                    this.renderTimeMs = null;
                    this.lastSampleLocalMs = null;
                } else {
                    const cadenceDiff = Math.abs(dt - this.snapIntervalMs);
                    const intervalWeight = dt > this.snapIntervalMs ? 0.5 : 0.15;
                    this.snapIntervalMs += (dt - this.snapIntervalMs) * intervalWeight;
                    const totalJitter = Math.max(cadenceDiff, observedJitter);
                    const jitterWeight = totalJitter > this.jitterMs ? 0.35 : 0.1;
                    this.jitterMs += (totalJitter - this.jitterMs) * jitterWeight;
                    this.hasMeasuredInterval = true;
                }
            }

            // Idle-wakeup re-anchoring: server suppresses updateState while idle,
            // so insert a fresh stationary anchor one tick before movement/turning resumes.
            if (isIdleGap) {
                const anchorTime = snapshot.serverTime - this.snapIntervalMs;
                if (anchorTime > prev.serverTime && anchorTime < snapshot.serverTime) {
                    this.snapshots.push({
                        ...prev,
                        serverTime: anchorTime,
                        velocity: [...prev.velocity]
                    });
                }
            }

            this.prevWasActive = hasVelocity(snapshot) || hasPoseChange(prev, snapshot);
        } else {
            this.prevWasActive = hasVelocity(snapshot);
        }

        this.lastLocalPushMs = localNowMs;
        this.snapshots.push({ ...snapshot, velocity: [...snapshot.velocity] });
        if (this.snapshots.length > MAX_BUFFER_SIZE)
            this.snapshots.splice(0, this.snapshots.length - MAX_BUFFER_SIZE);
    }

    sample(localNowMs: number): InterpolatedPose | null {
        const len = this.snapshots.length;
        if (len === 0 || this.clockOffsetMs === null)
            return null;

        const targetRenderTime = (localNowMs + this.clockOffsetMs) - this.interpolationDelayMs;
        if (this.renderTimeMs === null || this.lastSampleLocalMs === null) {
            this.renderTimeMs = targetRenderTime;
            this.lastSampleLocalMs = localNowMs;
        } else {
            const dtLocal = Math.max(0, localNowMs - this.lastSampleLocalMs);
            this.lastSampleLocalMs = localNowMs;
            const snapThreshold = Math.max(500, 2 * this.snapIntervalMs);
            if (dtLocal > snapThreshold) {
                // Tab suspension or large synthetic clock jump: resync directly
                this.renderTimeMs = targetRenderTime;
            } else {
                this.renderTimeMs += dtLocal;
                const error = targetRenderTime - this.renderTimeMs;
                if (Math.abs(error) > snapThreshold) {
                    this.renderTimeMs = targetRenderTime;
                } else {
                    const maxCorr = dtLocal * PLAYBACK_SLEW_RATE;
                    this.renderTimeMs += clamp(error, -maxCorr, maxCorr);
                }
            }
        }

        const renderTime = this.renderTimeMs;

        // Drop old snapshots while always keeping at least two bracketing frames
        while (this.snapshots.length > 2 && this.snapshots[1].serverTime <= renderTime)
            this.snapshots.shift();

        if (renderTime <= this.snapshots[0].serverTime || this.snapshots.length === 1) {
            const s = this.snapshots[0];
            return {
                theta: s.theta,
                phi: s.phi,
                bearing: s.bearing,
                altitude: s.altitude,
                groundAltitude: s.groundAltitude
            };
        }

        const last = this.snapshots[this.snapshots.length - 1];
        if (renderTime >= last.serverTime) {
            // Bounded geodesic/bearing extrapolation if a packet arrives briefly late
            const maxExtrap = Math.min(MAX_EXTRAP_MS, 0.5 * this.snapIntervalMs);
            const overMs = Math.min(renderTime - last.serverTime, maxExtrap);
            if (overMs <= 0 || this.snapshots.length < 2) {
                return {
                    theta: last.theta,
                    phi: last.phi,
                    bearing: last.bearing,
                    altitude: last.altitude,
                    groundAltitude: last.groundAltitude
                };
            }
            const prev = this.snapshots[this.snapshots.length - 2];
            const span = last.serverTime - prev.serverTime;
            const movingOrTurning = hasVelocity(last) || hasPoseChange(prev, last);
            if (!movingOrTurning || span <= 0 || span > 2 * this.snapIntervalMs) {
                return {
                    theta: last.theta,
                    phi: last.phi,
                    bearing: last.bearing,
                    altitude: last.altitude,
                    groundAltitude: last.groundAltitude
                };
            }
            const extrapAlpha = 1 + overMs / span;
            const vPrev = sphericalToUnitVector(prev.theta, prev.phi);
            const vLast = sphericalToUnitVector(last.theta, last.phi);
            const vExtrap = slerpUnitVectors(vPrev, vLast, extrapAlpha);
            const { theta, phi } = unitVectorToSpherical(vExtrap, last.phi);
            return {
                theta,
                phi,
                bearing: lerpAngle(prev.bearing, last.bearing, extrapAlpha),
                altitude: Math.max(last.groundAltitude, last.altitude + (last.velocity[1] ?? 0) * overMs * 0.5),
                groundAltitude: last.groundAltitude
            };
        }

        // Find bracketing pair [s0, s1] such that s0.serverTime <= renderTime <= s1.serverTime
        let s0 = this.snapshots[0];
        let s1 = this.snapshots[1];
        for (let i = 0; i < this.snapshots.length - 1; i++) {
            if (this.snapshots[i].serverTime <= renderTime && renderTime <= this.snapshots[i + 1].serverTime) {
                s0 = this.snapshots[i];
                s1 = this.snapshots[i + 1];
                break;
            }
        }

        const span = s1.serverTime - s0.serverTime;
        const alpha = span > 0 ? clamp((renderTime - s0.serverTime) / span, 0, 1) : 1;

        const v0 = sphericalToUnitVector(s0.theta, s0.phi);
        const v1 = sphericalToUnitVector(s1.theta, s1.phi);
        const vInterp = slerpUnitVectors(v0, v1, alpha);
        const { theta, phi } = unitVectorToSpherical(vInterp, s0.phi);

        const groundAltitude = s0.groundAltitude + (s1.groundAltitude - s0.groundAltitude) * alpha;
        // Exact cubic Hermite over short airborne intervals; cap tangent span on very low
        // server tick rates (where an entire jump+landing can occur inside one span) to prevent overshoot.
        const grounded =
            Math.abs(s0.altitude - s0.groundAltitude) <= 1e-4 &&
            Math.abs(s1.altitude - s1.groundAltitude) <= 1e-4 &&
            Math.abs(s0.velocity[1] ?? 0) <= 1e-5 &&
            Math.abs(s1.velocity[1] ?? 0) <= 1e-5;
        let altitude: number;
        if (grounded) {
            altitude = groundAltitude;
        } else {
            const t = alpha;
            const t2 = t * t;
            const t3 = t2 * t;
            const h00 = 2 * t3 - 3 * t2 + 1;
            const h10 = t3 - 2 * t2 + t;
            const h01 = -2 * t3 + 3 * t2;
            const h11 = t3 - t2;
            const tangentSpan = Math.min(span, 150);
            const m0 = (s0.velocity[1] ?? 0) * tangentSpan;
            const m1 = (s1.velocity[1] ?? 0) * tangentSpan;
            altitude = Math.max(groundAltitude, h00 * s0.altitude + h10 * m0 + h01 * s1.altitude + h11 * m1);
        }

        return {
            theta,
            phi,
            bearing: lerpAngle(s0.bearing, s1.bearing, alpha),
            altitude,
            groundAltitude
        };
    }
}
