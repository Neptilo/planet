import { view } from './View.js';
import { Network } from './Network.js';
import {
    MOVEMENT_ACTIONS,
    MovementActions,
    NormalizedMovementActions,
    hasMovementAction,
    normalizeMovementActions
} from '#shared/Input.js';

const CAMERA_ACTIONS = ['zoomOut', 'zoomIn'];

const localActions: NormalizedMovementActions = normalizeMovementActions();
let pendingJump = false;
let onActionsCleared: (() => void) | null = null;

export const Controls = {
    init() {
        document.onkeydown = handleKeyDown;
        document.onkeyup = handleKeyUp;
        window.addEventListener('blur', clearMovementActions);
        view.canvas!.addEventListener('wheel', handleMouseWheel, false);
    },

    setOnActionsCleared(handler: () => void) {
        onActionsCleared = handler;
    },

    sampleMovementActions(): MovementActions {
        const snapshot = normalizeMovementActions({
            ...localActions,
            jump: localActions.jump || pendingJump
        });
        pendingJump = false;
        return snapshot;
    }
}

function clearMovementActions() {
    const hadMovement = hasMovementAction(localActions) || pendingJump;
    for (const action of MOVEMENT_ACTIONS)
        localActions[action] = false;
    pendingJump = false;
    if (hadMovement)
        onActionsCleared?.();
}
    
function sendActionMessage(action: string, on: boolean | string) {
    const message = {
        'action': 'setAction',
        'which': action,
        'value': on
    };
    Network.send(JSON.stringify(message));
}

function keyToAction(key: string) {
    // these are KeyboardEvent.key keywords
    switch (key) {
        case ' ':
            return 'jump';
        case 'PageUp':
            return 'zoomOut';
        case 'PageDown':
            return 'zoomIn';
        case 'ArrowLeft':
            return 'left';
        case 'ArrowUp':
            return 'forward';
        case 'ArrowRight':
            return 'right';
        case 'ArrowDown':
            return 'back';
        case 'Enter':
            return 'talk';
        default:
            return false;
    }
}

function switchAction(event: { key: string; }, on: boolean) {
    // check if we are editing the text box
    const input = document.getElementsByTagName('input')[0];
    if (input == document.activeElement && event.key != 'Enter')
        return;

    const action = keyToAction(event.key);
    if (action) {
        for (const charAction of MOVEMENT_ACTIONS) {
            if (action == charAction) {
                localActions[charAction] = on;
                if (charAction === 'jump' && on)
                    pendingJump = true;
                break;
            }
        }
        for (let i in CAMERA_ACTIONS) {
            if (action == CAMERA_ACTIONS[i]) {
                view.camera!.currentActions[action] = on;
                break;
            }
        }
        if (action == 'talk' && on) {
            input.hidden = !input.hidden; // open or close message box
            if (input.hidden) {
                input.blur();
                input.oninput = null;
            } else {
                clearMovementActions();
                input.focus();

                // clear text
                input.value = ''; // in the text bar
                sendActionMessage('talk', ''); // on the server

                input.oninput = handleTextInput;
            }
        }
    }
}

function handleKeyDown(event: KeyboardEvent) {
    if (event.repeat)
        return;
    switchAction(event, true);
}

function handleKeyUp(event: KeyboardEvent) {
    switchAction(event, false);
}

function handleMouseWheel(e: WheelEvent) {
    const delta = e.deltaY || -e.detail;
    if (delta >= 0)
        view.camera!.zoomIn();
    else
        view.camera!.zoomOut();
}

function handleTextInput(event: Event) {
    const input = document.getElementsByTagName('input')[0];
    sendActionMessage('talk', input.value);
}