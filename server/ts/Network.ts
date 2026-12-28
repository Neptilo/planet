import { Server } from './Server.js';
import { Game, FRAME_DURATION } from './Game.js';
import { Scene } from './scene/Scene.js';
import { Character, CharacterData, CharacterActions } from './scene/Character.js';
import type { WebSocket } from 'ws';
import { DEBUG } from './Debug.js';

export type CharacterState = CharacterData & {
    groundAltitude: number;
    velocity: number[];
    currentActions: CharacterActions;
};

export const Network = {
    init() {
        Server.setOnConnection(function (ws, _req) {
            onConnection(ws);
        });
        tick();
    },

    onMessage(message: string, ws: WebSocket) {
        const m = JSON.parse(message);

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

        switch (m.action) {
            case 'setAction':
                const character = Scene.characters[clientId];
                character.currentActions[m.which] = m.value;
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

    let message: {
        action: string;
        clientId?: number;
        characters?: { [clientId: string]: Character };
        characterId?: number;
        characterData?: CharacterData;
        debug?: boolean;
    };

    // tell new client about the configuration of the world
    message = {
        'action': 'acceptConnection',
        'clientId': Server.clientNumber,
        'characters': Scene.characters,
        'debug': DEBUG
    }
    ws.send(JSON.stringify(message));

    // tell other clients about the newcomer
    message = {
        'action': 'putNewCharacter',
        'characterId': Server.clientNumber,
        'characterData': characterData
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

function tick() {
    setTimeout(tick, FRAME_DURATION);
    updateState();
}

function updateState() {
    const characterStates: { [clientId: string]: CharacterState } = {};
    for (let i in Scene.characters) {
        const character = Scene.characters[i];
        const state: CharacterState = {
            bearing: character.bearing,
            sphericalPosition: character.sphericalPosition,
            altitude: character.altitude,
            groundAltitude: character.groundAltitude,
            velocity: character.velocity,
            currentActions: character.currentActions
        };
        characterStates[i] = state;
    }

    const message = {
        'action': 'updateState',
        'characterStates': characterStates
    }

    const serialized = JSON.stringify(message);
    if (serialized === lastSentState)
        return;
    lastSentState = serialized;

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
