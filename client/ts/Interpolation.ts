import { MovementActions, NormalizedMovementActions, normalizeMovementActions } from '#shared/Input.js';
import {
    CHARACTER_ANGULAR_SPEED,
    CHARACTER_JUMP_SPEED,
    CHARACTER_SPEED,
    DEFAULT_PLANET_RADIUS,
    FRAME_DURATION,
    PLANET_GRAVITY
} from '#shared/Physics.js';

export type RemoteSnapshot = {
    serverTime: number;
    theta: number;
    phi: number;
    bearing: number;
    altitude: number;
    groundAltitude: number;
    velocity: number[];
    currentActions?: { [action: string]: boolean | string };
};

export type InterpolatedPose = {
    theta: number;
    phi: number;
    bearing: number;
    altitude: number;
    groundAltitude: number;
};

export type Pose = {
    theta: number;
    phi: number;
    altitude: number;
    bearing: number;
};

export type PoseError = Pose;

export type RemoteSimState = {
    theta: number;
    phi: number;
    bearing: number;
    altitude: number;
    groundAltitude: number;
    velocity: [number, number];
    currentActions: NormalizedMovementActions;
};

export type RemoteStepFn = (state: RemoteSimState, dtMs: number) => void;

export type Vec3 = [number, number, number];

const MAX_FRAME_DT_MS = 100;
const MAX_CATCHUP_MS = 1500;
const MAX_ACTIVE_INTERVAL_MS = 2500;
const DEFAULT_STALE_PREDICT_MS = 3000;

const SMOOTHING_TAU_MS = 100;
// Capped catch-up speeds keep large server mismatches visibly smooth instead of popping off-screen:
// 5x walk speed, 2x jump speed, 6x turn speed.
const MAX_CORRECTION_SPEED = 5 * CHARACTER_SPEED;
const MAX_CORRECTION_ALT_SPEED = 2 * CHARACTER_JUMP_SPEED;
const MAX_CORRECTION_BEARING_SPEED = 6 * CHARACTER_ANGULAR_SPEED;

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function safePlanetRadius(planetRadius: number): number {
    return isFiniteNumber(planetRadius) && planetRadius > 0
        ? planetRadius
        : DEFAULT_PLANET_RADIUS;
}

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

function orthogonalUnitAxis(a: Vec3): Vec3 {
    const ref: Vec3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const proj = ref[0] * a[0] + ref[1] * a[1] + ref[2] * a[2];
    const ox = ref[0] - proj * a[0];
    const oy = ref[1] - proj * a[1];
    const oz = ref[2] - proj * a[2];
    const olen = Math.hypot(ox, oy, oz) || 1;
    return [ox / olen, oy / olen, oz / olen];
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
        const axis = orthogonalUnitAxis(a);
        const angle = alpha * Math.PI;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        return [
            c * a[0] + s * axis[0],
            c * a[1] + s * axis[1],
            c * a[2] + s * axis[2]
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

function advanceGeodesic(
    theta: number,
    phi: number,
    bearing: number,
    rho: number,
    distance: number
): { theta: number; phi: number; bearing: number } {
    const safeRho = Math.max(1e-3, rho);
    const d = distance / safeRho;
    const cosNewTheta = clamp(Math.cos(theta) * Math.cos(d) + Math.sin(theta) * Math.sin(d) * Math.cos(bearing), -1, 1);
    const newTheta = Math.acos(cosNewTheta);
    const newPhi = phi + Math.atan2(
        Math.sin(bearing) * Math.sin(d) * Math.sin(theta),
        Math.cos(d) - Math.cos(theta) * Math.cos(newTheta)
    );
    const newBearing = d >= 0
        ? Math.atan2(
            Math.sin(bearing) * Math.sin(d) * Math.sin(theta),
            Math.cos(d) * Math.cos(newTheta) - Math.cos(theta)
        )
        : Math.atan2(
            -Math.sin(bearing) * Math.sin(d) * Math.sin(theta),
            -(Math.cos(d) * Math.cos(newTheta) - Math.cos(theta))
        );
    return { theta: newTheta, phi: newPhi, bearing: newBearing };
}

function stepScalarToward(
    current: number,
    prevTarget: number,
    target: number,
    dtMs: number,
    maxSpeed: number,
    eps: number
): number {
    const delta = target - current;
    const abs = Math.abs(delta);
    if (abs < eps)
        return target;
    const prevAbs = Math.abs(prevTarget - current);
    const awayFeedforward = Math.max(0, abs - prevAbs);
    const expStep = abs * (1 - Math.exp(-dtMs / SMOOTHING_TAU_MS)) + awayFeedforward;
    const step = Math.min(abs, Math.min(expStep, maxSpeed * dtMs));
    return abs - step < eps ? target : current + Math.sign(delta) * step;
}

function stepAngleToward(
    current: number,
    prevTarget: number,
    target: number,
    dtMs: number,
    maxSpeed: number,
    eps: number
): number {
    const delta = shortestAngleDelta(current, target);
    const abs = Math.abs(delta);
    if (abs < eps)
        return target;
    const prevAbs = Math.abs(shortestAngleDelta(current, prevTarget));
    const awayFeedforward = Math.max(0, abs - prevAbs);
    const expStep = abs * (1 - Math.exp(-dtMs / SMOOTHING_TAU_MS)) + awayFeedforward;
    const step = Math.min(abs, Math.min(expStep, maxSpeed * dtMs));
    return abs - step < eps ? target : current + Math.sign(delta) * step;
}

/**
 * Independent displayed-pose pursuit smoother on the unit sphere.
 *
 * Tracks the currently displayed spherical unit vector, altitude, and bearing directly and
 * advances them each frame along the instantaneous shortest great-circle arc toward the
 * latest target pose. World-space correction speed is strictly bounded regardless of error
 * magnitude (up to antipodal PI radians), with C1 exponential ease-out on arrival.
 */
export class VisualSmoother {
    private displayedVec: Vec3 = [0, 0, 1];
    private targetVec: Vec3 = [0, 0, 1];
    private displayedAlt = 0;
    private targetAlt = 0;
    private displayedBearing = 0;
    private targetBearing = 0;
    private fallbackPhi = 0;
    private posAngle = 0;
    private altDiff = 0;
    private bearingDiff = 0;

    get hasOffset(): boolean {
        return this.posAngle > 0 || this.altDiff !== 0 || this.bearingDiff !== 0;
    }

    get angularOffset(): number {
        return this.posAngle;
    }

    get altitudeOffset(): number {
        return this.altDiff;
    }

    get bearingOffset(): number {
        return this.bearingDiff;
    }

    /**
     * Anchors the displayed pose at `displayed` and targets `target`,
     * preserving C0 visual continuity on the frame a correction arrives.
     */
    retarget(displayed: Pose, target: Pose): void {
        this.displayedVec = sphericalToUnitVector(displayed.theta, displayed.phi);
        this.targetVec = sphericalToUnitVector(target.theta, target.phi);
        this.displayedAlt = displayed.altitude;
        this.targetAlt = target.altitude;
        this.displayedBearing = displayed.bearing;
        this.targetBearing = target.bearing;
        this.fallbackPhi = target.phi;

        const angle = angularDistance(this.displayedVec, this.targetVec);
        this.posAngle = angle < 1e-7 ? 0 : angle;
        if (this.posAngle === 0)
            this.displayedVec = [...this.targetVec];

        const altD = displayed.altitude - target.altitude;
        this.altDiff = Math.abs(altD) < 1e-6 ? 0 : altD;
        if (this.altDiff === 0)
            this.displayedAlt = target.altitude;

        const bearD = shortestAngleDelta(target.bearing, displayed.bearing);
        this.bearingDiff = Math.abs(bearD) < 1e-6 ? 0 : bearD;
        if (this.bearingDiff === 0)
            this.displayedBearing = target.bearing;
    }

    /**
     * Preserves the currently displayed pose across a logical jump from `prev` to `next`.
     */
    addError(prev: Pose, next: Pose): void {
        const displayed = this.apply(prev);
        this.retarget(displayed, next);
    }

    apply(pose: Pose): Pose {
        if (!this.hasOffset)
            return pose;
        let theta = pose.theta;
        let phi = pose.phi;
        if (this.posAngle > 0) {
            const sph = unitVectorToSpherical(this.displayedVec, this.fallbackPhi);
            theta = sph.theta;
            phi = sph.phi;
        }
        return {
            theta,
            phi,
            altitude: this.altDiff !== 0 ? this.displayedAlt : pose.altitude,
            bearing: this.bearingDiff !== 0 ? this.displayedBearing : pose.bearing
        };
    }

    decay(dtMs: number, planetRadius = DEFAULT_PLANET_RADIUS, currentTarget?: Pose): void {
        if (!isFiniteNumber(dtMs) || dtMs <= 0 || !this.hasOffset)
            return;

        const prevTargetVec = this.targetVec;
        const prevTargetAlt = this.targetAlt;
        const prevTargetBearing = this.targetBearing;
        if (currentTarget) {
            this.targetVec = sphericalToUnitVector(currentTarget.theta, currentTarget.phi);
            this.targetAlt = currentTarget.altitude;
            this.targetBearing = currentTarget.bearing;
            this.fallbackPhi = currentTarget.phi;
        }

        const radius = safePlanetRadius(planetRadius);
        if (this.posAngle > 0) {
            const liveAngle = angularDistance(this.displayedVec, this.targetVec);
            if (liveAngle < 1e-6) {
                this.displayedVec = [...this.targetVec];
                this.posAngle = 0;
            } else {
                const prevAngle = angularDistance(this.displayedVec, prevTargetVec);
                // Feedforward cancels steady-state trailing lag when the target keeps walking away,
                // while maxAngSpeed still caps world-space speed strictly at MAX_CORRECTION_SPEED.
                const awayFeedforward = Math.max(0, liveAngle - prevAngle);
                const maxAngSpeed = MAX_CORRECTION_SPEED / Math.max(1, radius + Math.max(0, this.displayedAlt));
                const expStep = liveAngle * (1 - Math.exp(-dtMs / SMOOTHING_TAU_MS)) + awayFeedforward;
                const step = Math.min(liveAngle, Math.min(expStep, maxAngSpeed * dtMs));
                const alpha = step / liveAngle;
                this.displayedVec = slerpUnitVectors(this.displayedVec, this.targetVec, alpha);
                const remaining = angularDistance(this.displayedVec, this.targetVec);
                if (remaining < 1e-6) {
                    this.displayedVec = [...this.targetVec];
                    this.posAngle = 0;
                } else {
                    this.posAngle = remaining;
                }
            }
        }

        if (this.altDiff !== 0) {
            this.displayedAlt = stepScalarToward(
                this.displayedAlt, prevTargetAlt, this.targetAlt, dtMs, MAX_CORRECTION_ALT_SPEED, 1e-5
            );
            const remainingAlt = this.displayedAlt - this.targetAlt;
            this.altDiff = Math.abs(remainingAlt) < 1e-5 ? 0 : remainingAlt;
        }

        if (this.bearingDiff !== 0) {
            this.displayedBearing = stepAngleToward(
                this.displayedBearing, prevTargetBearing, this.targetBearing, dtMs, MAX_CORRECTION_BEARING_SPEED, 1e-5
            );
            const remainingBearing = shortestAngleDelta(this.targetBearing, this.displayedBearing);
            this.bearingDiff = Math.abs(remainingBearing) < 1e-5 ? 0 : remainingBearing;
        }
    }

    reset(): void {
        this.displayedVec = [0, 0, 1];
        this.targetVec = [0, 0, 1];
        this.displayedAlt = 0;
        this.targetAlt = 0;
        this.displayedBearing = 0;
        this.targetBearing = 0;
        this.fallbackPhi = 0;
        this.posAngle = 0;
        this.altDiff = 0;
        this.bearingDiff = 0;
    }
}

function sanitizeSnapshot(raw: RemoteSnapshot): RemoteSnapshot | null {
    if (!raw || typeof raw !== 'object')
        return null;
    if (
        !isFiniteNumber(raw.serverTime) ||
        !isFiniteNumber(raw.theta) ||
        !isFiniteNumber(raw.phi) ||
        !isFiniteNumber(raw.bearing) ||
        !isFiniteNumber(raw.altitude) ||
        !isFiniteNumber(raw.groundAltitude)
    ) {
        return null;
    }
    const rawVel = Array.isArray(raw.velocity) ? raw.velocity : [];
    const vx = isFiniteNumber(rawVel[0]) ? rawVel[0] : 0;
    const vy = isFiniteNumber(rawVel[1]) ? rawVel[1] : 0;
    const rawActions =
        raw.currentActions && typeof raw.currentActions === 'object'
            ? { ...raw.currentActions }
            : undefined;
    return {
        serverTime: raw.serverTime,
        theta: raw.theta,
        phi: raw.phi,
        bearing: raw.bearing,
        altitude: raw.altitude,
        groundAltitude: raw.groundAltitude,
        velocity: [vx, vy],
        currentActions: rawActions
    };
}

function cloneSimState(s: RemoteSnapshot, allowJump: boolean): RemoteSimState {
    const actions = normalizeMovementActions(s.currentActions as MovementActions | undefined);
    const airborne = s.altitude > s.groundAltitude + 1e-5;
    actions.jump = allowJump && !airborne;
    return {
        theta: s.theta,
        phi: s.phi,
        bearing: s.bearing,
        altitude: s.altitude,
        groundAltitude: s.groundAltitude,
        velocity: [s.velocity[0] ?? 0, s.velocity[1] ?? 0],
        currentActions: actions
    };
}

function hasAnyMovementInput(actions?: { [action: string]: boolean | string }): boolean {
    if (!actions)
        return false;
    return !!(actions.jump || actions.left || actions.forward || actions.right || actions.back);
}

function hasVelocity(s: RemoteSnapshot | RemoteSimState): boolean {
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

function sameMovementActions(a: NormalizedMovementActions, b: NormalizedMovementActions): boolean {
    return (
        a.forward === b.forward &&
        a.back === b.back &&
        a.left === b.left &&
        a.right === b.right &&
        a.jump === b.jump
    );
}

/**
 * Dead-reckoning predictor + smooth spherical reconciler for remote characters.
 *
 * Clock semantics: both `serverTime` and `localNowMs` are monotonic `performance.now()`
 * timestamps (in ms) from the server and client respectively. After at least two in-order
 * snapshots calibrate the upper-envelope clock offset, newly arriving active snapshots are
 * advanced forward from `serverTime` to `localNowMs + clockOffsetMs` so packet transit jitter
 * does not cause rubber-banding.
 *
 * Jump is edge-triggered across snapshots so a held jump key reported across multiple low-rate
 * broadcasts launches at most once. Corrections of any magnitude glide along the live shortest
 * great-circle arc via VisualSmoother without ever teleporting.
 */
export class RemoteInterpolator {
    private clockOffsetMs: number | null = null;
    private clockSampleCount = 0;
    private snapIntervalMs = FRAME_DURATION;
    private lastServerTime: number | null = null;
    private lastPacketLocalMs: number | null = null;
    private lastReceivedSnapshot: RemoteSnapshot | null = null;
    private pendingSnapshot: RemoteSnapshot | null = null;
    private pendingAllowJump = false;
    private prevSnapshotJump = false;
    private sim: RemoteSimState | null = null;
    private lastSampleLocalMs: number | null = null;
    private hasRendered = false;
    private useVelocityFallback = false;
    private inferredAngularVel = 0;
    private hasExplicitActions = false;
    private smoother = new VisualSmoother();

    constructor(expectedIntervalMs?: number) {
        if (typeof expectedIntervalMs === 'number' && expectedIntervalMs > 0)
            this.setExpectedInterval(expectedIntervalMs);
    }

    setExpectedInterval(intervalMs: number): void {
        if (!isFiniteNumber(intervalMs) || intervalMs <= 0)
            return;
        this.snapIntervalMs = clamp(intervalMs, FRAME_DURATION, MAX_ACTIVE_INTERVAL_MS);
    }

    get isSmoothing(): boolean {
        return this.smoother.hasOffset;
    }

    reset(): void {
        this.clockOffsetMs = null;
        this.clockSampleCount = 0;
        this.snapIntervalMs = FRAME_DURATION;
        this.lastServerTime = null;
        this.lastPacketLocalMs = null;
        this.lastReceivedSnapshot = null;
        this.pendingSnapshot = null;
        this.pendingAllowJump = false;
        this.prevSnapshotJump = false;
        this.sim = null;
        this.lastSampleLocalMs = null;
        this.hasRendered = false;
        this.useVelocityFallback = false;
        this.inferredAngularVel = 0;
        this.hasExplicitActions = false;
        this.smoother.reset();
    }

    push(rawSnapshot: RemoteSnapshot, localNowMs: number): void {
        if (!isFiniteNumber(localNowMs))
            return;
        const snapshot = sanitizeSnapshot(rawSnapshot);
        if (!snapshot)
            return;

        // Drop stale/out-of-order packets before touching clock estimates or edge-trigger state.
        if (this.lastServerTime !== null && snapshot.serverTime <= this.lastServerTime)
            return;

        const sampleOffset = snapshot.serverTime - localNowMs;
        if (this.clockOffsetMs === null) {
            this.clockOffsetMs = sampleOffset;
        } else {
            // Track the upper envelope faster so low-latency packets anchor the clock while
            // transient queuing spikes do not drag the estimate low.
            const delta = sampleOffset - this.clockOffsetMs;
            if (delta > 0)
                this.clockOffsetMs += delta * (delta > 30 ? 0.5 : 0.25);
            else
                this.clockOffsetMs += delta * 0.02;
        }
        this.clockSampleCount++;

        const prev = this.lastReceivedSnapshot;
        const explicitActions = snapshot.currentActions !== undefined;
        let nextInferredAngVel = 0;
        if (prev) {
            const dt = snapshot.serverTime - prev.serverTime;
            const active = hasVelocity(snapshot) || hasAnyMovementInput(snapshot.currentActions) || hasPoseChange(prev, snapshot);
            if (active && dt > 0 && dt <= MAX_ACTIVE_INTERVAL_MS) {
                const weight = dt > this.snapIntervalMs ? 0.5 : 0.15;
                this.snapIntervalMs += (dt - this.snapIntervalMs) * weight;
            }
            if (!explicitActions && dt > 0 && dt <= MAX_ACTIVE_INTERVAL_MS) {
                const dBearing = shortestAngleDelta(prev.bearing, snapshot.bearing);
                if (Math.abs(dBearing) > 1e-5)
                    nextInferredAngVel = dBearing / dt;
            }
        }

        const wantsJump = !!(snapshot.currentActions?.jump);
        const jumpRisingEdge = wantsJump && !this.prevSnapshotJump;
        this.prevSnapshotJump = wantsJump;

        this.lastServerTime = snapshot.serverTime;
        this.lastPacketLocalMs = localNowMs;
        this.lastReceivedSnapshot = snapshot;
        this.hasExplicitActions = explicitActions;
        this.inferredAngularVel = nextInferredAngVel;

        if (!this.sim) {
            this.sim = cloneSimState(snapshot, jumpRisingEdge);
            this.useVelocityFallback = !explicitActions && (Math.abs(snapshot.velocity[0] ?? 0) > 1e-6 || Math.abs(nextInferredAngVel) > 1e-7);
            this.smoother.reset();
            this.pendingSnapshot = null;
            this.pendingAllowJump = false;
        } else {
            this.pendingSnapshot = snapshot;
            this.pendingAllowJump = this.pendingAllowJump || jumpRisingEdge;
        }
    }

    private advanceSim(
        state: RemoteSimState,
        dtMs: number,
        stepFn: RemoteStepFn | undefined,
        planetRadius: number,
        stale: boolean
    ): void {
        if (dtMs <= 0)
            return;

        let remaining = dtMs;
        while (remaining > 1e-6) {
            const stepDt = Math.min(remaining, FRAME_DURATION);
            remaining -= stepDt;

            if (stale) {
                // Past the silence cap, stop horizontal/turn prediction while letting gravity land airborne players.
                state.currentActions = normalizeMovementActions();
                if (state.altitude > state.groundAltitude + 1e-6 || state.velocity[1] !== 0) {
                    if (stepFn) {
                        stepFn(state, stepDt);
                    } else {
                        const newAlt = Math.max(state.groundAltitude, state.altitude + state.velocity[1] * stepDt);
                        state.velocity[1] = (newAlt - state.altitude) / stepDt;
                        state.altitude = newAlt;
                        if (state.altitude > state.groundAltitude)
                            state.velocity[1] -= stepDt * PLANET_GRAVITY;
                    }
                } else {
                    state.velocity[0] = 0;
                    state.velocity[1] = 0;
                }
                continue;
            }

            if (stepFn && !this.useVelocityFallback) {
                const triggeredJump = state.currentActions.jump && state.altitude <= state.groundAltitude;
                stepFn(state, stepDt);
                if (triggeredJump)
                    state.currentActions.jump = false;
            } else {
                this.advanceFallback(state, stepDt, planetRadius);
            }
        }
    }

    private advanceFallback(state: RemoteSimState, dtMs: number, planetRadius: number): void {
        const airborne = state.altitude > state.groundAltitude + 1e-6;
        if (!airborne) {
            if (this.hasExplicitActions) {
                if (state.currentActions.left)
                    state.bearing -= dtMs * CHARACTER_ANGULAR_SPEED;
                if (state.currentActions.right)
                    state.bearing += dtMs * CHARACTER_ANGULAR_SPEED;
                let v0 = 0;
                if (state.currentActions.forward)
                    v0 += CHARACTER_SPEED;
                if (state.currentActions.back)
                    v0 -= CHARACTER_SPEED;
                state.velocity[0] = v0;
                if (state.currentActions.jump) {
                    state.velocity[1] = CHARACTER_JUMP_SPEED;
                    state.currentActions.jump = false;
                }
            } else if (Math.abs(this.inferredAngularVel) > 1e-7) {
                state.bearing += dtMs * this.inferredAngularVel;
            }
        }

        const hd = dtMs * state.velocity[0];
        if (hd !== 0) {
            const next = advanceGeodesic(
                state.theta,
                state.phi,
                state.bearing,
                Math.max(1e-3, planetRadius + state.altitude),
                hd
            );
            state.theta = next.theta;
            state.phi = next.phi;
            state.bearing = next.bearing;
        }

        const vd = dtMs * state.velocity[1];
        const newAltitude = Math.max(state.altitude + vd, state.groundAltitude);
        state.velocity[1] = (newAltitude - state.altitude) / dtMs;
        state.altitude = newAltitude;
        if (state.altitude > state.groundAltitude)
            state.velocity[1] -= dtMs * PLANET_GRAVITY;
    }

    private computeCatchupMs(snapshot: RemoteSnapshot, localNowMs: number): number {
        // Require at least two in-order packets before projecting forward on clockOffsetMs.
        if (this.clockOffsetMs === null || this.clockSampleCount < 2)
            return 0;
        const moving = hasVelocity(snapshot) || hasAnyMovementInput(snapshot.currentActions) || Math.abs(this.inferredAngularVel) > 1e-7;
        const airborne = snapshot.altitude > snapshot.groundAltitude + 1e-5;
        if (!moving && !airborne)
            return 0;
        const targetServerTime = localNowMs + this.clockOffsetMs;
        return clamp(targetServerTime - snapshot.serverTime, 0, MAX_CATCHUP_MS);
    }

    sample(
        localNowMs: number,
        stepFn?: RemoteStepFn,
        planetRadius = DEFAULT_PLANET_RADIUS
    ): InterpolatedPose | null {
        if (!this.sim || this.clockOffsetMs === null || !isFiniteNumber(localNowMs))
            return null;

        const radius = safePlanetRadius(planetRadius);
        let dtLocal = 0;
        if (this.lastSampleLocalMs === null) {
            this.lastSampleLocalMs = localNowMs;
        } else {
            dtLocal = clamp(localNowMs - this.lastSampleLocalMs, 0, MAX_FRAME_DT_MS);
            this.lastSampleLocalMs = localNowMs;
        }

        const maxStaleMs = Math.max(DEFAULT_STALE_PREDICT_MS, 3 * this.snapIntervalMs);
        const silenceMs = this.lastPacketLocalMs !== null ? Math.max(0, localNowMs - this.lastPacketLocalMs) : 0;
        const stale = silenceMs > maxStaleMs;

        if (this.pendingSnapshot !== null) {
            const snap = this.pendingSnapshot;
            const allowJump = this.pendingAllowJump;
            this.pendingSnapshot = null;
            this.pendingAllowJump = false;

            const nextSim = cloneSimState(snap, allowJump);
            const nextUseVelocityFallback =
                snap.currentActions === undefined &&
                (Math.abs(snap.velocity[0] ?? 0) > 1e-6 || Math.abs(this.inferredAngularVel) > 1e-7);

            if (!this.hasRendered) {
                this.useVelocityFallback = nextUseVelocityFallback;
                const catchupMs = this.computeCatchupMs(snap, localNowMs);
                this.advanceSim(nextSim, catchupMs, stepFn, radius, false);
                this.sim = nextSim;
                this.smoother.reset();
            } else {
                // Advance the previous prediction and pursue it smoothly first so an exact match produces zero offset.
                this.advanceSim(this.sim, dtLocal, stepFn, radius, stale);
                this.smoother.decay(dtLocal, radius, this.sim);
                const prevDisplayed = this.smoother.apply(this.sim);

                this.useVelocityFallback = nextUseVelocityFallback;
                const catchupMs = this.computeCatchupMs(snap, localNowMs);
                this.advanceSim(nextSim, catchupMs, stepFn, radius, false);
                // When a packet agrees on active movement and only differs by tiny along-track
                // tick-phase jitter (~<= 2 frames), blend gently instead of stalling for 1 frame.
                const errAngle = angularDistance(
                    sphericalToUnitVector(this.sim.theta, this.sim.phi),
                    sphericalToUnitVector(nextSim.theta, nextSim.phi)
                );
                const maxPhaseAngle = (2.5 * CHARACTER_SPEED * FRAME_DURATION) / radius;
                const grounded =
                    this.sim.altitude <= this.sim.groundAltitude + 1e-5 &&
                    nextSim.altitude <= nextSim.groundAltitude + 1e-5;
                const sameMotion =
                    !stale &&
                    !this.smoother.hasOffset &&
                    grounded &&
                    hasAnyMovementInput(nextSim.currentActions) &&
                    sameMovementActions(this.sim.currentActions, nextSim.currentActions) &&
                    !nextSim.currentActions.jump &&
                    Math.abs(shortestAngleDelta(this.sim.bearing, nextSim.bearing)) < 0.02 &&
                    Math.abs(this.sim.altitude - nextSim.altitude) < 0.1 &&
                    Math.abs(this.sim.velocity[0] - nextSim.velocity[0]) < 1e-4 &&
                    errAngle > 0 &&
                    errAngle <= maxPhaseAngle;
                if (sameMotion) {
                    const blended = slerpUnitVectors(
                        sphericalToUnitVector(this.sim.theta, this.sim.phi),
                        sphericalToUnitVector(nextSim.theta, nextSim.phi),
                        0.15
                    );
                    const sph = unitVectorToSpherical(blended, nextSim.phi);
                    // Copy the full authoritative dynamic state so bearing, altitude, velocity, and
                    // actions never lag behind; only the tiny grounded along-track position phase is blended.
                    this.sim = nextSim;
                    this.sim.theta = sph.theta;
                    this.sim.phi = sph.phi;
                } else {
                    this.smoother.retarget(prevDisplayed, nextSim);
                    this.sim = nextSim;
                }
            }
        } else {
            this.advanceSim(this.sim, dtLocal, stepFn, radius, stale);
            this.smoother.decay(dtLocal, radius, this.sim);
        }

        this.hasRendered = true;
        const displayed = this.smoother.apply(this.sim);
        return {
            theta: displayed.theta,
            phi: displayed.phi,
            bearing: displayed.bearing,
            altitude: displayed.altitude,
            groundAltitude: this.sim.groundAltitude
        };
    }
}
