import { Server } from './Server.js';
import { Game, SERVER_TICK_DURATION } from './Game.js';
import { Scene } from './scene/Scene.js';
import { Character, CharacterData, CharacterActions } from './scene/Character.js';
import type { WebSocket } from 'ws';
import { DEBUG } from './Debug.js';
import {
    InputCommand,
    MOVEMENT_ACTIONS,
    MovementActions,
    normalizeMovementActions
} from '#shared/Input.js';

export type { InputCommand, MovementActions };

export type CharacterState = CharacterData & {
    groundAltitude: number;
    velocity: number[];
    currentActions: CharacterActions;
    lastProcessedInput: number;
};

const ALLOWED_ACTIONS = new Set<string>([...MOVEMENT_ACTIONS, 'talk']);
export const MAX_INPUT_QUEUE = 180;
const inputQueues = new Map<string, InputCommand[]>();

export function enqueueInput(queue: InputCommand[], character: Character, cmd: InputCommand): void {
    // Ignore stale/duplicate seqs and keep the queue strictly increasing in seq
    if (cmd.seq <= character.lastProcessedInput)
        return;
    if (queue.length > 0 && cmd.seq <= queue[queue.length - 1].seq)
        return;
    if (queue.length >= MAX_INPUT_QUEUE)
        queue.shift();
    queue.push(cmd);
}

export const Network = {
    init() {
        Server.setOnConnection(function (ws, _req) {
            onConnection(ws);
        });
    },

    getInputQueue(clientId: string): InputCommand[] | undefined {
        return inputQueues.get(clientId);
    },

    updateState() {
        broadcastState();
    },

    onMessage(message: string, ws: WebSocket) {
        let m: {
            action?: string;
            which?: string;
            value?: boolean | string;
            seq?: number;
            dt?: number;
            actions?: MovementActions;
        };
        try {
            m = JSON.parse(message);
        } catch {
            return;
        }

        // find client id
        let clientId: string | undefined;
        for (let i in Server.activeConnections) {
            if (Server.activeConnections[i] == ws) {
                clientId = i;
                break;
            }
        }
        if (clientId === undefined)
            return;

        const character = Scene.characters[clientId];
        if (!character)
            return;

        switch (m.action) {
            case 'setAction':
                if (typeof m.which === 'string' && ALLOWED_ACTIONS.has(m.which)) {
                    if (m.which === 'talk') {
                        character.currentActions['talk'] = typeof m.value === 'string' ? m.value.slice(0, 200) : !!m.value;
                    } else {
                        inputQueues.delete(clientId);
                        character.currentActions[m.which] = !!m.value;
                    }
                }
                break;
            case 'input':
                if (typeof m.seq === 'number' && Number.isInteger(m.seq) && m.seq > 0 && m.actions && typeof m.actions === 'object') {
                    let queue = inputQueues.get(clientId);
                    if (!queue) {
                        queue = [];
                        inputQueues.set(clientId, queue);
                    }
                    enqueueInput(queue, character, {
                        seq: m.seq,
                        dt: typeof m.dt === 'number' && Number.isFinite(m.dt) ? m.dt : 0,
                        actions: normalizeMovementActions(m.actions)
                    });
                }
                break;
            default:
                console.warn('Received unexpected action');
        }
    }
}

function onConnection(ws: WebSocket) {
    console.info('Connected client #%s', Server.clientNumber);
    // generate new character data
    const theta = Math.PI / 2;//Math.PI*Math.random();
    const phi = Math.PI / 2;//2*Math.PI*Math.random();
    const altitude = Game.getAltitudeFromSphericalPosition(theta, phi, Scene.planet!);
    const characterData = {
        'sphericalPosition': {
            'theta': theta,
            'phi': phi,
            'rho': 0
        },
        'altitude': altitude,
        'bearing': 2 * Math.PI * Math.random()
    };

    // update characters data
    Scene.characters[Server.clientNumber] = new Character(characterData);

    const serverTime = performance.now();
    let message: {
        action: string;
        clientId?: number;
        characters?: { [clientId: string]: Character };
        characterId?: number;
        characterData?: CharacterData;
        debug?: boolean;
        serverTime?: number;
        tickDuration?: number;
    };

    // tell new client about the configuration of the world
    message = {
        'action': 'acceptConnection',
        'clientId': Server.clientNumber,
        'characters': Scene.characters,
        'debug': DEBUG,
        'serverTime': serverTime,
        'tickDuration': SERVER_TICK_DURATION
    }
    ws.send(JSON.stringify(message));

    // tell other clients about the newcomer
    message = {
        'action': 'putNewCharacter',
        'characterId': Server.clientNumber,
        'characterData': characterData,
        'serverTime': serverTime
    };
    for (let i in Server.activeConnections) {
        const client = Server.activeConnections[i];
        client.send(JSON.stringify(message));
    }

    // update active connections
    Server.activeConnections[Server.clientNumber++] = ws;

    ws.on('message', (message: string) => {
        Network.onMessage(message, ws);
    });
    ws.on('close', (code: number) => {

        // find client id
        let clientId: number | undefined;
        for (let i in Server.activeConnections) {
            if (Server.activeConnections[i] == ws) {
                clientId = Number(i);
                break;
            }
        }
        if (clientId === undefined)
            return;
        console.info('Disconnected client #%s', clientId);
        delete Scene.characters[clientId];
        inputQueues.delete(String(clientId));

        // update active connections
        delete Server.activeConnections[clientId];

        // tell other clients that this one left
        const message = {
            'action': 'removeCharacter',
            'characterId': clientId
        };
        for (let i in Server.activeConnections)
            Server.activeConnections[i].send(JSON.stringify(message));
    });
}

// one update per frame at most: no point sending faster than clients can render
let lastSentState = '';

function broadcastState() {
    const characterStates: { [clientId: string]: CharacterState } = {};
    for (let i in Scene.characters) {
        const character = Scene.characters[i];
        const state: CharacterState = {
            bearing: character.bearing,
            sphericalPosition: character.sphericalPosition,
            altitude: character.altitude,
            groundAltitude: character.groundAltitude,
            velocity: character.velocity,
            currentActions: character.currentActions,
            lastProcessedInput: character.lastProcessedInput
        };
        characterStates[i] = state;
    }

    const stateDigest = JSON.stringify(characterStates);
    if (stateDigest === lastSentState)
        return;
    lastSentState = stateDigest;

    const serialized = JSON.stringify({
        'action': 'updateState',
        'serverTime': performance.now(),
        'characterStates': characterStates
    });

    const readyStates = ['connecting', 'open', 'closing', 'closed'];
    for (let i in Server.activeConnections) {
        const client = Server.activeConnections[i];
        try {
            client.send(serialized);
        } catch (error) {
            console.error('Client #%s %s', i, readyStates[client.readyState]);
        }
    }
}
