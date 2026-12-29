import { SphericalPosition } from './Geom.js';
import { Scene, BlockData } from './scene/Scene.js';
import { Planet } from "./scene/Planet.js";
import { Character } from "./scene/Character.js";
import { view } from './View.js';

const SLOPE_THRESHOLD = 1;
// shared by the client render loop and the server loops
export const FRAME_RATE = 60; // frames per second
export const FRAME_DURATION = 1000 / FRAME_RATE; // milliseconds
let lastTime = 0;

export const Game = {
    taskList: [] as { handler: (data: BlockData) => void, data: BlockData }[],

    init() {
        tick();
    },

    getAltitudeFromUv(uvSquare: number[], square: number[], planet: Planet) {
        // the map is a 3x2 grid of squares: each square owns S by S pixels, and a
        // square is read from its own first pixel to its own last, never
        // overlapping the next one
        const S = planet.altitudeMap.width / 3;
        const xTex = S * square[0] + Math.round((S - 1) * uvSquare[0]);
        const yTex = S * square[1] + Math.round((S - 1) * (1 - uvSquare[1]));
        const altitudePix = planet.altitudeMap.data[planet.altitudeMap.width * yTex + xTex];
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
    }
}

let frameElapsed = 0;
let previousFrameTime = 0;

function tick() {
    requestAnimationFrame(tick);
    const timeNow = performance.now();
    frameElapsed += timeNow - previousFrameTime;
    previousFrameTime = timeNow;
    // the display may run faster than the simulation: render one frame per FRAME_DURATION
    if (frameElapsed < FRAME_DURATION)
        return;
    // keep the remainder so a slightly faster display does not lose every other frame
    frameElapsed %= FRAME_DURATION;
    if (lastTime != 0 && Scene.planet && Scene.player) {
        const deltaTime = timeNow - lastTime;
        moveObjects(deltaTime, Scene.planet);
        // update the terrain
        // but don't add more work if there's already a lot
        if (Game.taskList.length < 64)
            updateTerrain(Scene.player, Scene.planet);
        applyGravity(deltaTime, Scene.planet);
    }
    lastTime = timeNow;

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
    const newTheta = Math.acos(Math.cos(th) * Math.cos(d) + Math.sin(th) * Math.sin(d) * Math.cos(b));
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

// better not call this and call getBlockIndFromUv directly if squareUv is available
function getBlockIndFromSphericalPosition(theta: number, phi: number, planet: Planet) {
    const squareUv = Game.getSquareUvFromSphericalPosition(theta, phi, planet);
    return Game.getBlockIndFromUv(squareUv.uv, planet)
}

function moveObjects(deltaTime: number, planet: Planet) {
    const characters = Scene.objects!;
    for (let i in characters)
        moveObject(characters[i], deltaTime, planet);
}

function updateTerrain(player: Character, planet: Planet) {
    const sphericalPos = player.sphericalPosition;
    const squareUv = Game.getSquareUvFromSphericalPosition(
        sphericalPos.theta, sphericalPos.phi, planet);
    planet.updateTerrain(squareUv.uv, squareUv.square);
}

function applyGravity(deltaTime: number, planet: Planet) {
    const objects = Scene.objects!;
    for (let i in objects) {
        const object = objects[i];
        if (object.altitude > object.groundAltitude)
            object.velocity[1] -= deltaTime * planet.gravity;
    }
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
