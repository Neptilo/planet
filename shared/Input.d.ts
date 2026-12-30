export type MovementAction = 'jump' | 'left' | 'forward' | 'right' | 'back';

export declare const MOVEMENT_ACTIONS: readonly MovementAction[];

export type MovementActions = {
    jump?: boolean;
    left?: boolean;
    forward?: boolean;
    right?: boolean;
    back?: boolean;
};

export type NormalizedMovementActions = {
    [K in MovementAction]: boolean;
};

export type InputCommand = {
    seq: number;
    dt: number;
    actions: NormalizedMovementActions;
};

export declare function normalizeMovementActions(actions?: MovementActions | null): NormalizedMovementActions;

export declare function hasMovementAction(actions: MovementActions): boolean;
