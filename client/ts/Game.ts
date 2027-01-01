import { SphericalPosition } from './Geom.js';
import { Scene, BlockData } from './scene/Scene.js';
import { Planet } from "./scene/Planet.js";
import { Character, ServerCharacterState, applyServerState } from "./scene/Character.js";
import { view } from './View.js';
import { Controls } from './Controls.js';
import { Network } from './Network.js';
import { PredictionBuffer } from './Prediction.js';
import { RemoteSimState } from './Interpolation.js';
import {
    MovementActions,
    hasMovementAction,
    normalizeMovementActions
} from '#shared/Input.js';

export type { ServerCharacterState };
export { applyServerState };

const SLOPE_THRESHOLD = 1;
// shared by the client render loop and the server loops
export const FRAME_RATE = 60; // frames per second
export const FRAME_DURATION = 1000 / FRAME_RATE; // milliseconds
const MAX_FRAME_DT = 100;
const predictionBuffer = new PredictionBuffer();
let prevHadInput = false;

export function reconcileCharacter(
    player: Character,
    state: ServerCharacterState,
    buffer: PredictionBuffer,
    planet: Planet | null
) {
    if (!planet || planet.altitudeMap.width === 0) {
        applyServerState(player, state);
        return;
    }

    const prev = {
        theta: player.sphericalPosition.theta,
        phi: player.sphericalPosition.phi,
        altitude: player.altitude,
        bearing: player.bearing
    };

    applyServerState(player, state);

    const pending = buffer.acknowledge(state.lastProcessedInput ?? 0);
    for (const cmd of pending) {
        applyMovementActions(player, cmd.actions);
        stepCharacter(player, cmd.dt, planet);
    }

    const next = {
        theta: player.sphericalPosition.theta,
        phi: player.sphericalPosition.phi,
        altitude: player.altitude,
        bearing: player.bearing
    };
    player.smoother.addError(prev, next);
}

export const Game = {
    taskList: [] as { handler: (data: BlockData) => void, data: BlockData }[],

    init() {
        Network.setOnReconcile(Game.reconcilePlayer);
        Controls.setOnActionsCleared(flushStopInput);
        tick();
    },

    getAltitudeFromUv(uvSquare: number[], square: number[], planet: Planet) {
        const altitudePix = sampleAltitudeMap(
            planet.altitudeMap, square, uvSquare[0], uvSquare[1]);
        return planet.minAltitude + (planet.maxAltitude - planet.minAltitude) * altitudePix / 255;
    },

    getSquareUvFromSphericalPosition(theta: number, phi: number, planet: Planet) {
        const newCoords: number[] = []; // normalized coordinates
        newCoords[0] = Math.sin(theta) * Math.sin(phi);
        newCoords[1] = -Math.sin(theta) * Math.cos(phi);
        newCoords[2] = Math.cos(theta);
        // find biggest coordinate
        let wInd = 0;
        let w = 0;
        for (let i = 0; i < 3; i++) {
            if (Math.abs(newCoords[i]) > Math.abs(w)) {
                w = newCoords[i];
                wInd = i;
            }
        }
        const square = planet.squareInds[wInd][Number(w >= 0)];
        const vInd = square[1]; // magic trick
        const v = newCoords[vInd] / Math.abs(w);
        const uInd = 3 - wInd - vInd; // the remaining coordinate
        const u = planet.uSigns[square[0]][square[1]] * newCoords[uInd] / Math.abs(w);
        return {
            'uv': [(u + 1) / 2, (v + 1) / 2],
            'square': square
        }
    },

    // better not call this and call getAltitudeFromUv directly if squareUv is available
    getAltitudeFromSphericalPosition(theta: number, phi: number, planet: Planet) {
        const squareUv = Game.getSquareUvFromSphericalPosition(theta, phi, planet);
        return Game.getAltitudeFromUv(squareUv.uv, squareUv.square, planet);
    },

    getBlockIndFromUv(uv: number[], planet: Planet) {
        return [Math.floor(uv[0] * planet.blocksPerSide), Math.floor(uv[1] * planet.blocksPerSide)];
    },

    reconcilePlayer(state: ServerCharacterState) {
        const player = Scene.player;
        if (!player)
            return;
        reconcileCharacter(player, state, predictionBuffer, Scene.planet);
    }
}

// bilinear read of one pixel of the height map at square UV (u, v): the four
// pixels around the sample are weighted by their distance to it, so altitude no
// longer steps at pixel edges
function sampleAltitudeMap(map: Planet['altitudeMap'], square: number[], u: number, v: number) {
    // the map is a 3x2 grid of squares: each square owns S by S pixels, and a
    // square is read from its own first pixel to its own last, never
    // overlapping the next one
    const S = map.width / 3;
    const px = (S - 1) * u;
    const py = (S - 1) * (1 - v);
    // keep the sample inside the square: the far pixel is clamped so a sample
    // near a border never reads the neighbouring cube face
    const x = Math.min(Math.max(px, 0), S - 1);
    const y = Math.min(Math.max(py, 0), S - 1);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, S - 1);
    const y1 = Math.min(y0 + 1, S - 1);
    const fx = x - x0;
    const fy = y - y0;
    const xTex = S * square[0];
    const row0 = map.width * (S * square[1] + y0) + xTex;
    const row1 = map.width * (S * square[1] + y1) + xTex;
    const top = map.data[row0 + x0] * (1 - fx) + map.data[row0 + x1] * fx;
    const bottom = map.data[row1 + x0] * (1 - fx) + map.data[row1 + x1] * fx;
    return top * (1 - fy) + bottom * fy;
}

let frameElapsed = 0;
let previousFrameTime = 0;
let previousRenderTime = 0;

function applyMovementActions(player: Character, actions: MovementActions) {
    const normalized = normalizeMovementActions(actions);
    player.currentActions['jump'] = normalized.jump;
    player.currentActions['left'] = normalized.left;
    player.currentActions['forward'] = normalized.forward;
    player.currentActions['right'] = normalized.right;
    player.currentActions['back'] = normalized.back;
}

function tick() {
    requestAnimationFrame(tick);
    const timeNow = performance.now();
    if (previousFrameTime === 0) {
        previousFrameTime = timeNow;
        previousRenderTime = timeNow;
        return;
    }
    const rawElapsed = Math.min(Math.max(timeNow - previousFrameTime, 0), MAX_FRAME_DT);
    previousFrameTime = timeNow;
    frameElapsed += rawElapsed;
    // the display may run faster than the simulation: render one frame per FRAME_DURATION
    if (frameElapsed < FRAME_DURATION)
        return;

    const renderElapsed = Math.min(Math.max(timeNow - previousRenderTime, 0), MAX_FRAME_DT);
    previousRenderTime = timeNow;

    if (Scene.planet && Scene.player) {
        while (frameElapsed >= FRAME_DURATION) {
            frameElapsed -= FRAME_DURATION;
            stepLocalPlayer(Scene.player, Scene.planet);
        }
        Scene.player.smoother.decay(renderElapsed, Scene.planet.radius, {
            theta: Scene.player.sphericalPosition.theta,
            phi: Scene.player.sphericalPosition.phi,
            altitude: Scene.player.altitude,
            bearing: Scene.player.bearing
        });
        interpolateRemoteCharacters(timeNow, Scene.planet);
        // update the terrain
        // but don't add more work if there's already a lot
        if (Game.taskList.length < 64) {
            const rendered = Scene.player.smoother.apply({
                theta: Scene.player.sphericalPosition.theta,
                phi: Scene.player.sphericalPosition.phi,
                altitude: Scene.player.altitude,
                bearing: Scene.player.bearing
            });
            updateTerrainAt(rendered.theta, rendered.phi, Scene.planet);
        }
    } else {
        frameElapsed %= FRAME_DURATION;
    }

    // update scene
    view.update();

    // run scheduled tasks
    if (Game.taskList.length) {
        // even if we don't have time, do at least one task
        const task = Game.taskList.shift()!;
        task.handler(task.data);
    }
    while (Game.taskList.length && performance.now() - timeNow < FRAME_DURATION) {
        const task = Game.taskList.shift()!;
        task.handler(task.data);
    }
}

function flushStopInput() {
    const player = Scene.player;
    const planet = Scene.planet;
    if (!player || !planet || planet.altitudeMap.width === 0)
        return;
    const neutral = normalizeMovementActions();
    prevHadInput = false;
    applyMovementActions(player, neutral);
    const cmd = predictionBuffer.record(FRAME_DURATION, neutral);
    stepCharacter(player, cmd.dt, planet);
    Network.send(JSON.stringify({
        action: 'input',
        seq: cmd.seq,
        dt: cmd.dt,
        actions: cmd.actions
    }));
}

function stepLocalPlayer(player: Character, planet: Planet) {
    const actions = Controls.sampleMovementActions();
    const hasInput = hasMovementAction(actions);
    const isActive =
        hasInput ||
        prevHadInput ||
        player.altitude > player.groundAltitude ||
        player.velocity[0] !== 0 ||
        player.velocity[1] !== 0;

    if (!isActive)
        return;

    prevHadInput = hasInput;
    applyMovementActions(player, actions);
    const cmd = predictionBuffer.record(FRAME_DURATION, actions);
    stepCharacter(player, cmd.dt, planet);
    Network.send(JSON.stringify({
        action: 'input',
        seq: cmd.seq,
        dt: cmd.dt,
        actions: cmd.actions
    }));
}

function interpolateRemoteCharacters(localNowMs: number, planet: Planet) {
    const characters = Scene.objects;
    if (!characters)
        return;
    const localId = String(Network.clientId);
    const hasAltitudeMap = planet.altitudeMap.width > 0;
    for (let i in characters) {
        if (i === localId)
            continue;
        const character = characters[i];
        const savedActions = { ...character.currentActions };
        const savedVelocity = [...character.velocity];
        const stepFn = hasAltitudeMap
            ? (sim: RemoteSimState, dtMs: number) => {
                character.sphericalPosition.theta = sim.theta;
                character.sphericalPosition.phi = sim.phi;
                character.bearing = sim.bearing;
                character.altitude = sim.altitude;
                character.groundAltitude = sim.groundAltitude;
                character.velocity = [sim.velocity[0], sim.velocity[1]];
                applyMovementActions(character, sim.currentActions);
                stepCharacter(character, dtMs, planet);
                sim.theta = character.sphericalPosition.theta;
                sim.phi = character.sphericalPosition.phi;
                sim.bearing = character.bearing;
                sim.altitude = character.altitude;
                sim.groundAltitude = character.groundAltitude;
                sim.velocity[0] = character.velocity[0];
                sim.velocity[1] = character.velocity[1];
            }
            : undefined;
        const pose = character.interpolator.sample(localNowMs, stepFn, planet.radius);
        character.currentActions = savedActions;
        character.velocity = savedVelocity;
        if (!pose)
            continue;
        character.sphericalPosition.theta = pose.theta;
        character.sphericalPosition.phi = pose.phi;
        character.bearing = pose.bearing;
        character.altitude = pose.altitude;
        character.groundAltitude = pose.groundAltitude;
    }
}

// compute new spherical coordinates and bearing
// given an initial set of spherical coordinates as an object with
// the attributes: 'theta', 'phi' and 'rho',
// rho being the distance to the center of the sphere
// and given an initial bearing
// and a distance to go through
function getNewSphericalPostion(sphericalPosition: SphericalPosition, bearing: number, distance: number) {
    const th = sphericalPosition.theta;
    const b = bearing;
    const d = distance / sphericalPosition.rho;
    const cosNewTheta = Math.max(-1, Math.min(1, Math.cos(th) * Math.cos(d) + Math.sin(th) * Math.sin(d) * Math.cos(b)));
    const newTheta = Math.acos(cosNewTheta);
    const newPhi = sphericalPosition.phi + Math.atan2(
        Math.sin(b) * Math.sin(d) * Math.sin(th),
        Math.cos(d) - Math.cos(th) * Math.cos(newTheta));
    let newBearing: number;
    if (d >= 0)
        newBearing = Math.atan2(
            Math.sin(b) * Math.sin(d) * Math.sin(th),
            Math.cos(d) * Math.cos(newTheta) - Math.cos(th));
    else
        newBearing = Math.atan2(
            -Math.sin(b) * Math.sin(d) * Math.sin(th),
            -(Math.cos(d) * Math.cos(newTheta) - Math.cos(th)));
    return {
        'theta': newTheta,
        'phi': newPhi,
        'bearing': newBearing
    }
}

export function stepCharacter(object: Character, deltaTime: number, planet: Planet) {
    if (!deltaTime || deltaTime <= 0)
        return;
    moveObject(object, deltaTime, planet);
    if (object.altitude > object.groundAltitude)
        object.velocity[1] -= deltaTime * planet.gravity;
}

function updateTerrainAt(theta: number, phi: number, planet: Planet) {
    const squareUv = Game.getSquareUvFromSphericalPosition(
        theta, phi, planet);
    planet.updateTerrain(squareUv.uv, squareUv.square);
}

function moveObject(object: Character, deltaTime: number, planet: Planet) {
    if (!deltaTime)
        return;

    // ground contact test
    if (object.altitude <= object.groundAltitude) {
        // touching the ground: apply actions
        object.velocity[0] = 0;
        const actions = object.currentActions;
        if (actions['jump'])
            object.velocity[1] = object.jumpSpeed;
        if (actions['left'])
            object.bearing -= deltaTime * object.angularSpeed;
        if (actions['right'])
            object.bearing += deltaTime * object.angularSpeed;
        if (actions['forward'])
            object.velocity[0] += object.speed;
        if (actions['back'])
            object.velocity[0] -= object.speed;
    } // else in the air: free fall
    const hd = deltaTime * object.velocity[0],
        vd = deltaTime * object.velocity[1];
    if (hd != 0) {
        const sphericalPosition = {
            'theta': object.sphericalPosition.theta,
            'phi': object.sphericalPosition.phi,
            'rho': planet.radius + object.altitude
        }
        const newSphericalPosition = getNewSphericalPostion(
            sphericalPosition, object.bearing, hd);
        const newTheta = newSphericalPosition.theta;
        const newPhi = newSphericalPosition.phi;
        const newBearing = newSphericalPosition.bearing;
        const newSquareUv = Game.getSquareUvFromSphericalPosition(
            newTheta, newPhi, planet);
        const newGroundAltitude = Game.getAltitudeFromUv(
            newSquareUv.uv, newSquareUv.square, planet);
        if ((newGroundAltitude - object.altitude) / Math.abs(hd) <= SLOPE_THRESHOLD) {
            object.sphericalPosition.theta = newTheta;
            object.sphericalPosition.phi = newPhi;
            object.bearing = newBearing;
            object.groundAltitude = newGroundAltitude;
        } else
            object.velocity[0] = 0;
    }
    const newAltitude = Math.max(object.altitude + vd, object.groundAltitude);
    object.velocity[1] = (newAltitude - object.altitude) / deltaTime;
    object.altitude = newAltitude;
}
