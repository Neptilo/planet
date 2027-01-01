import { view } from './View.js';
import { Controls } from './Controls.js';
import { Scene, CharacterData } from './scene/Scene.js';
import { Character, ServerCharacterState, applyServerState } from './scene/Character.js';
import { Debug } from './Debug.js';

const WS_URI = 'ws://' + window.location.hostname + ':8020';
const DEFAULT_TICK_DURATION = 1000 / 60;
let ws: WebSocket;
let onReconcile: ((state: ServerCharacterState) => void) | null = null;

export const Network = {
    characters: null as { [characterId: string]: CharacterData } | null,
    clientId: -1,
    serverTickDuration: DEFAULT_TICK_DURATION,

    init() {
        ws = new WebSocket(WS_URI);
        ws.onopen = onOpen;
        ws.onclose = onClose;
        ws.onmessage = onMessage;
        ws.onerror = onError;
    },

    setOnReconcile(handler: (state: ServerCharacterState) => void) {
        onReconcile = handler;
    },

    send(message: string | ArrayBuffer | Blob | ArrayBufferView<ArrayBufferLike>) {
        if (ws && ws.readyState === ws.OPEN)
            ws.send(message);
    }
}

function seedRemoteInterpolator(character: Character, serverTime: number, localNow: number) {
    character.interpolator.setExpectedInterval(Network.serverTickDuration);
    character.interpolator.push({
        serverTime,
        theta: character.sphericalPosition.theta,
        phi: character.sphericalPosition.phi,
        bearing: character.bearing,
        altitude: character.altitude,
        groundAltitude: character.groundAltitude,
        velocity: [...character.velocity],
        currentActions: { ...character.currentActions }
    }, localNow);
}

function onOpen(_evt: Event) {
    console.info("Connected to WebSocket server");
}

function onClose(_evt: CloseEvent) {
    console.info("Disconnected from WebSocket server");
}

function onMessage(evt: { data: string; }) {
    const m = JSON.parse(evt.data);
    switch (m.action) {
        case 'acceptConnection': {
            const localNow = performance.now();
            const serverTime = typeof m.serverTime === 'number' ? m.serverTime : localNow;
            Network.clientId = m.clientId;
            Debug.enabled = !!m.debug;
            Network.serverTickDuration =
                typeof m.tickDuration === 'number' && m.tickDuration > 0
                    ? m.tickDuration
                    : DEFAULT_TICK_DURATION;
            Network.characters = m.characters;
            view.init(); // set up Three.js scene
            Controls.init();
            Scene.init(); // populate scene with objects
            const localId = String(Network.clientId);
            for (const i in Scene.objects) {
                if (i !== localId)
                    seedRemoteInterpolator(Scene.objects[i], serverTime, localNow);
            }
            break;
        }
        case 'putNewCharacter': {
            const localNow = performance.now();
            const serverTime = typeof m.serverTime === 'number' ? m.serverTime : localNow;
            Scene.createCharacter(m.characterId, m.characterData);
            const id = String(m.characterId);
            const character = Scene.objects[id];
            if (character && id !== String(Network.clientId))
                seedRemoteInterpolator(character, serverTime, localNow);
            break;
        }
        case 'removeCharacter':
            Scene.removeCharacter(m.characterId);
            break;
        case 'updateState': {
            const localNow = performance.now();
            const serverTime = typeof m.serverTime === 'number' ? m.serverTime : localNow;
            const localId = String(Network.clientId);
            for (let i in m.characterStates) {
                const character = Scene.objects[i];
                if (!character)
                    continue;
                const state = m.characterStates[i] as ServerCharacterState;
                if (i === localId) {
                    if (onReconcile)
                        onReconcile(state);
                    else
                        applyServerState(character, state);
                } else {
                    character.currentActions = { ...state.currentActions };
                    character.velocity = [...state.velocity];
                    character.interpolator.push({
                        serverTime,
                        theta: state.sphericalPosition.theta,
                        phi: state.sphericalPosition.phi,
                        bearing: state.bearing,
                        altitude: state.altitude,
                        groundAltitude: state.groundAltitude,
                        velocity: state.velocity,
                        currentActions: state.currentActions
                    }, localNow);
                    // Before the view/game loop starts, reflect updates directly on the scene object
                    if (!view.ready)
                        applyServerState(character, state);
                }
            }
            break;
        }
        default:
            console.warn('Unexpected Websocket response: ' + m.action);
    }
}

function onError(evt: Event) {
    console.error('WebSocket error: ' + evt);
}
