import { InputCommand, MovementActions, normalizeMovementActions } from '#shared/Input.js';
import { shortestAngleDelta } from './Interpolation.js';

export type { InputCommand, MovementActions };

export type PoseError = {
    theta: number;
    phi: number;
    altitude: number;
    bearing: number;
};

const MAX_PENDING_INPUTS = 180;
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
            actions: normalizeMovementActions(actions)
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

        const totalTheta = this.offset.theta + dTheta;
        const totalPhi = shortestAngleDelta(0, this.offset.phi + dPhi);
        const totalAlt = this.offset.altitude + dAlt;
        const totalBearing = shortestAngleDelta(0, this.offset.bearing + dBearing);

        if (
            Math.abs(totalTheta) > MAX_SMOOTH_ANGLE_RAD ||
            Math.abs(totalPhi) > MAX_SMOOTH_ANGLE_RAD ||
            Math.abs(totalAlt) > MAX_SMOOTH_ALTITUDE
        ) {
            this.reset();
            return;
        }

        this.offset.theta = totalTheta;
        this.offset.phi = totalPhi;
        this.offset.altitude = totalAlt;
        this.offset.bearing = totalBearing;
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
