import { view } from './View.js';
import { Controls } from './Controls.js';
import { Scene, CharacterData} from './scene/Scene.js';
import { Debug } from './Debug.js';
import { Game } from './Game.js';

const WS_URI = 'ws://' + window.location.hostname + ':8020';
let ws: WebSocket;

export const Network = {
    characters: null as { [characterId: string]: CharacterData } | null,
    clientId: -1,

    init() {
        ws = new WebSocket(WS_URI);
        ws.onopen = onOpen;
        ws.onclose = onClose;
        ws.onmessage = onMessage;
        ws.onerror = onError;
    },

    send(message: string | ArrayBuffer | Blob | ArrayBufferView<ArrayBufferLike>) {
        if (ws && ws.readyState === WebSocket.OPEN)
            ws.send(message);
    }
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
        case 'acceptConnection':
            Network.clientId = m.clientId;
            Debug.enabled = !!m.debug;
            Network.characters = m.characters;
            view.init(); // set up Three.js scene
            Controls.init();
            Scene.init(); // populate scene with objects
            break;
        case 'putNewCharacter':
            Scene.createCharacter(m.characterId, m.characterData);
            break;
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
                const state = m.characterStates[i];
                if (i === localId) {
                    Game.reconcilePlayer(state);
                } else {
                    character.currentActions = state.currentActions;
                    character.velocity = state.velocity;
                    character.interpolator.push({
                        serverTime,
                        theta: state.sphericalPosition.theta,
                        phi: state.sphericalPosition.phi,
                        bearing: state.bearing,
                        altitude: state.altitude,
                        groundAltitude: state.groundAltitude,
                        velocity: state.velocity
                    }, localNow);
                    // Before the view/game loop starts, reflect updates directly on the scene object
                    if (!view.ready) {
                        character.bearing = state.bearing;
                        character.sphericalPosition = state.sphericalPosition;
                        character.altitude = state.altitude;
                        character.groundAltitude = state.groundAltitude;
                    }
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