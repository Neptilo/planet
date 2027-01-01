export const MOVEMENT_ACTIONS = ['jump', 'left', 'forward', 'right', 'back'];

export function normalizeMovementActions(actions) {
    return {
        jump: !!(actions && actions.jump),
        left: !!(actions && actions.left),
        forward: !!(actions && actions.forward),
        right: !!(actions && actions.right),
        back: !!(actions && actions.back)
    };
}

export function hasMovementAction(actions) {
    return !!(actions.jump || actions.left || actions.forward || actions.right || actions.back);
}
