import { Scene } from './scene/Scene.js';
import { Character, SphericalPosition } from './scene/Character.js';
import { Planet } from './scene/Planet.js';
import { Network, InputCommand } from './Network.js';

const SLOPE_THRESHOLD = 1;
// shared by the client render loop and the server loops
export const FRAME_RATE = 60; // frames per second
export const FRAME_DURATION = 1000 / FRAME_RATE; // milliseconds
const SERVER_TICK_RATE = Number(process.env.SERVER_TICK_RATE) || FRAME_RATE;
const SERVER_TICK_DURATION = 1000 / SERVER_TICK_RATE;
const MAX_STEP_DT = FRAME_DURATION * 1.5;
let lastTime = 0;
const timeBudgets = new Map<string, number>();

export const Game = {
    init() {
        tick();
    },

    getAltitudeFromUv(uSquare: number, vSquare: number, square: number[], planet: Planet) {
        const altitudePix = sampleAltitudeMap(
            planet.altitudeMap, square, uSquare, vSquare);
        return planet.minAltitude + (planet.maxAltitude - planet.minAltitude) * altitudePix / 255;
    },

    getAltitudeFromSphericalPosition(theta: number, phi: number, planet: Planet) {
        const newCoords: number[] = []; // normalized coordinates
        newCoords[0] = Math.sin(theta) * Math.sin(phi);
        newCoords[1] = -Math.sin(theta) * Math.cos(phi);
        newCoords[2] = Math.cos(theta);
        const squareInds = [
            [[0, 1], [2, 1]],
            [[0, 0], [2, 0]],
            [[1, 0], [1, 1]]];
        const uSigns = [[-1, 1], [1, 1], [1, -1]];
        // find biggest coordinate
        let wInd = 0;
        let w = 0;
        for (let i = 0; i < 3; i++) {
            if (Math.abs(newCoords[i]) > Math.abs(w)) {
                w = newCoords[i];
                wInd = i;
            }
        }
        const square = squareInds[wInd][Number(w >= 0)];
        const vInd = square[1]; // magic trick
        const v = newCoords[vInd] / Math.abs(w);
        const uInd = 3 - wInd - vInd; // the remaining coordinate
        const u = uSigns[square[0]][square[1]] * newCoords[uInd] / Math.abs(w);
        return Game.getAltitudeFromUv((u + 1) / 2, (v + 1) / 2, square, planet);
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

function tick() {
    setTimeout(tick, SERVER_TICK_DURATION);
    const timeNow = performance.now();
    if (lastTime != 0 && Scene.planet) {
        const deltaTime = Math.min(Math.max(timeNow - lastTime, 0), 250);
        if (deltaTime > 0)
            stepWorld(deltaTime, Scene.planet);
        Network.updateState();
    }
    lastTime = timeNow;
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

function stepWorld(deltaTime: number, planet: Planet) {
    const characters = Scene.characters;
    for (let i in characters) {
        const character = characters[i];
        const queue: InputCommand[] | undefined = Network.getInputQueue(i);
        if (queue && queue.length > 0) {
            const maxBudget = Math.max(250, 2 * SERVER_TICK_DURATION);
            let budget = Math.min((timeBudgets.get(i) ?? 0) + deltaTime, maxBudget);
            while (queue.length > 0) {
                const cmd = queue[0];
                const stepDt = Math.max(1, Math.min(cmd.dt || FRAME_DURATION, MAX_STEP_DT));
                if (budget < stepDt && SERVER_TICK_RATE >= FRAME_RATE)
                    break;
                queue.shift();
                budget = Math.max(0, budget - stepDt);
                if (cmd.seq <= character.lastProcessedInput)
                    continue;
                const talk = character.currentActions['talk'];
                character.currentActions = {
                    jump: !!cmd.actions.jump,
                    left: !!cmd.actions.left,
                    forward: !!cmd.actions.forward,
                    right: !!cmd.actions.right,
                    back: !!cmd.actions.back
                };
                if (talk !== undefined)
                    character.currentActions['talk'] = talk;
                stepCharacter(character, stepDt, planet);
                character.lastProcessedInput = cmd.seq;
            }
            timeBudgets.set(i, budget);
        } else {
            // Fallback for legacy setAction clients or airborne free-fall after disconnect
            stepCharacter(character, deltaTime, planet);
        }
    }
    for (const id of timeBudgets.keys()) {
        if (!characters[id])
            timeBudgets.delete(id);
    }
}

function moveObject(object: Character, deltaTime: number, planet: Planet) {
    if (!deltaTime || deltaTime <= 0)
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
        const newSphericalPosition = getNewSphericalPostion(sphericalPosition, object.bearing, hd);
        const newTheta = newSphericalPosition.theta;
        const newPhi = newSphericalPosition.phi;
        const newBearing = newSphericalPosition.bearing;
        const newGroundAltitude = Game.getAltitudeFromSphericalPosition(newTheta, newPhi, planet);
        if ((newGroundAltitude - object.altitude) / Math.abs(hd) <= SLOPE_THRESHOLD) {
            object.sphericalPosition.theta = newTheta;
            object.sphericalPosition.phi = newPhi;
            object.bearing = newBearing;
            object.groundAltitude = newGroundAltitude;
        } else {
            object.velocity[0] = 0;
        }
    }
    const newAltitude = Math.max(object.altitude + vd, object.groundAltitude);
    object.velocity[1] = (newAltitude - object.altitude) / deltaTime;
    object.altitude = newAltitude;
    if (object.altitude < object.groundAltitude)
        console.error('Object lower than ground');
}