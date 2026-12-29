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
const MAX_INTERP_DELAY_MS = 600;
const MAX_EXTRAP_MS = 250;
const MAX_BUFFER_SIZE = 32;
const DEFAULT_SNAP_INTERVAL_MS = 1000 / 60;
const TELEPORT_ANGLE_RAD = 0.08; // ~24u on R=300, ~8u on R=100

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

function isStationary(s: RemoteSnapshot): boolean {
    return Math.abs(s.velocity[0] ?? 0) < 1e-6 && Math.abs(s.velocity[1] ?? 0) < 1e-6;
}

export class RemoteInterpolator {
    private snapshots: RemoteSnapshot[] = [];
    private clockOffsetMs: number | null = null;
    private snapIntervalMs = DEFAULT_SNAP_INTERVAL_MS;
    private jitterMs = 0;

    get interpolationDelayMs(): number {
        return clamp(
            Math.max(MIN_INTERP_DELAY_MS, 2 * this.snapIntervalMs + 2 * this.jitterMs),
            MIN_INTERP_DELAY_MS,
            MAX_INTERP_DELAY_MS
        );
    }

    reset(): void {
        this.snapshots = [];
        this.clockOffsetMs = null;
        this.snapIntervalMs = DEFAULT_SNAP_INTERVAL_MS;
        this.jitterMs = 0;
    }

    push(snapshot: RemoteSnapshot, localNowMs: number): void {
        const sampleOffset = snapshot.serverTime - localNowMs;
        if (this.clockOffsetMs === null) {
            this.clockOffsetMs = sampleOffset;
        } else {
            // Smooth clock offset tracking without snapping on single-packet jitter
            this.clockOffsetMs += (sampleOffset - this.clockOffsetMs) * 0.1;
        }

        const prev = this.snapshots.length > 0 ? this.snapshots[this.snapshots.length - 1] : null;
        if (prev) {
            if (snapshot.serverTime <= prev.serverTime)
                return;

            const dt = snapshot.serverTime - prev.serverTime;
            // Anti-teleport: clear history on large jumps so we never fly across the globe
            const dist = angularDistance(
                sphericalToUnitVector(prev.theta, prev.phi),
                sphericalToUnitVector(snapshot.theta, snapshot.phi)
            );
            if (dist > TELEPORT_ANGLE_RAD) {
                this.snapshots = [{ ...snapshot, velocity: [...snapshot.velocity] }];
                return;
            }

            // Update active snapshot interval estimate (ignore long idle gaps > 500ms)
            if (dt <= 500) {
                const diff = Math.abs(dt - this.snapIntervalMs);
                this.snapIntervalMs += (dt - this.snapIntervalMs) * 0.2;
                this.jitterMs += (diff - this.jitterMs) * 0.2;
            }

            // Idle-wakeup re-anchoring: server suppresses updateState while idle,
            // so insert a fresh stationary anchor right before movement resumes.
            if (dt > 2.5 * this.snapIntervalMs && isStationary(prev)) {
                const renderTime = (localNowMs + this.clockOffsetMs) - this.interpolationDelayMs;
                const anchorTime = Math.min(
                    snapshot.serverTime - this.snapIntervalMs,
                    Math.max(prev.serverTime, renderTime)
                );
                if (anchorTime > prev.serverTime && anchorTime < snapshot.serverTime) {
                    this.snapshots.push({
                        ...prev,
                        serverTime: anchorTime,
                        velocity: [...prev.velocity]
                    });
                }
            }
        }

        this.snapshots.push({ ...snapshot, velocity: [...snapshot.velocity] });
        if (this.snapshots.length > MAX_BUFFER_SIZE)
            this.snapshots.splice(0, this.snapshots.length - MAX_BUFFER_SIZE);
    }

    sample(localNowMs: number): InterpolatedPose | null {
        const len = this.snapshots.length;
        if (len === 0 || this.clockOffsetMs === null)
            return null;

        const renderTime = (localNowMs + this.clockOffsetMs) - this.interpolationDelayMs;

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
            // Bounded hold/extrapolation clamp when stream stalls
            const overMs = Math.min(renderTime - last.serverTime, Math.min(MAX_EXTRAP_MS, 1.5 * this.snapIntervalMs));
            if (overMs <= 0 || isStationary(last)) {
                return {
                    theta: last.theta,
                    phi: last.phi,
                    bearing: last.bearing,
                    altitude: last.altitude,
                    groundAltitude: last.groundAltitude
                };
            }
            return {
                theta: last.theta,
                phi: last.phi,
                bearing: last.bearing,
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
        // Exact cubic Hermite interpolation for vertical motion (exact for constant-gravity jump parabola)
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
            const m0 = (s0.velocity[1] ?? 0) * span;
            const m1 = (s1.velocity[1] ?? 0) * span;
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
