import { view } from './View.js';
import { Network } from './Network.js';
import { MovementActions } from './Prediction.js';

const CHARACTER_ACTIONS: (keyof MovementActions)[] = ['jump', 'left', 'forward', 'right', 'back'];

const CAMERA_ACTIONS = ['zoomOut', 'zoomIn'];

const localActions: MovementActions = {
    jump: false,
    left: false,
    forward: false,
    right: false,
    back: false
};
let pendingJump = false;

export const Controls = {
    init() {
        document.onkeydown = handleKeyDown;
        document.onkeyup = handleKeyUp;
        window.addEventListener('blur', clearMovementActions);
        view.canvas!.addEventListener('wheel', handleMouseWheel, false);
    },

    sampleMovementActions(): MovementActions {
        const snapshot: MovementActions = {
            jump: !!(localActions.jump || pendingJump),
            left: !!localActions.left,
            forward: !!localActions.forward,
            right: !!localActions.right,
            back: !!localActions.back
        };
        pendingJump = false;
        return snapshot;
    }
}

function clearMovementActions() {
    for (const action of CHARACTER_ACTIONS)
        localActions[action] = false;
    pendingJump = false;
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
        for (const charAction of CHARACTER_ACTIONS) {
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