import { shortestAngleDelta } from './Interpolation.js';

export type MovementActions = {
    jump?: boolean;
    left?: boolean;
    forward?: boolean;
    right?: boolean;
    back?: boolean;
};

export type InputCommand = {
    seq: number;
    dt: number;
    actions: MovementActions;
};

export type PoseError = {
    theta: number;
    phi: number;
    altitude: number;
    bearing: number;
};

const MAX_PENDING_INPUTS = 120;
const SMOOTHING_TAU_MS = 65;
const MAX_SMOOTH_ANGLE_RAD = 0.06;
const MAX_SMOOTH_ALTITUDE = 4;

export class PredictionBuffer {
    private nextSeq = 1;
    private pending: InputCommand[] = [];

    record(dt: number, actions: MovementActions): InputCommand {
        const cmd: InputCommand = {
            seq: this.nextSeq++,
            dt,
            actions: { ...actions }
        };
        this.pending.push(cmd);
        if (this.pending.length > MAX_PENDING_INPUTS)
            this.pending.splice(0, this.pending.length - MAX_PENDING_INPUTS);
        return cmd;
    }

    acknowledge(lastProcessedInput: number): InputCommand[] {
        if (lastProcessedInput > 0)
            this.pending = this.pending.filter(cmd => cmd.seq > lastProcessedInput);
        return this.pending;
    }

    get pendingCount(): number {
        return this.pending.length;
    }

    clear(): void {
        this.pending = [];
    }
}

export class VisualSmoother {
    offset: PoseError = { theta: 0, phi: 0, altitude: 0, bearing: 0 };

    addError(prev: PoseError, next: PoseError): void {
        const dTheta = prev.theta - next.theta;
        const dPhi = shortestAngleDelta(next.phi, prev.phi);
        const dAlt = prev.altitude - next.altitude;
        const dBearing = shortestAngleDelta(next.bearing, prev.bearing);

        if (
            Math.abs(dTheta) > MAX_SMOOTH_ANGLE_RAD ||
            Math.abs(dPhi) > MAX_SMOOTH_ANGLE_RAD ||
            Math.abs(dAlt) > MAX_SMOOTH_ALTITUDE
        ) {
            this.reset();
            return;
        }
        this.offset.theta += dTheta;
        this.offset.phi += dPhi;
        this.offset.altitude += dAlt;
        this.offset.bearing += dBearing;
    }

    decay(dtMs: number): void {
        if (dtMs <= 0) return;
        const factor = Math.exp(-dtMs / SMOOTHING_TAU_MS);
        this.offset.theta *= factor;
        this.offset.phi *= factor;
        this.offset.altitude *= factor;
        this.offset.bearing *= factor;
        if (Math.abs(this.offset.theta) < 1e-6) this.offset.theta = 0;
        if (Math.abs(this.offset.phi) < 1e-6) this.offset.phi = 0;
        if (Math.abs(this.offset.altitude) < 1e-5) this.offset.altitude = 0;
        if (Math.abs(this.offset.bearing) < 1e-5) this.offset.bearing = 0;
    }

    reset(): void {
        this.offset = { theta: 0, phi: 0, altitude: 0, bearing: 0 };
    }
}
