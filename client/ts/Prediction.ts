import { InputCommand, MovementActions, normalizeMovementActions } from '#shared/Input.js';
export { VisualSmoother } from './Interpolation.js';
export type { PoseError } from './Interpolation.js';

export type { InputCommand, MovementActions };

const MAX_PENDING_INPUTS = 180;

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
