import {
    CHARACTER_ANGULAR_SPEED,
    CHARACTER_JUMP_SPEED,
    CHARACTER_SPEED
} from '#shared/Physics.js';

export type SphericalPosition = { theta: number; phi: number; rho: number; };

export type CharacterData = { sphericalPosition: SphericalPosition; altitude: number; bearing: number; }

// movement actions hold a boolean, 'talk' holds the message text (or a boolean when the text box opens/closes)
export type CharacterActions = { [action: string]: boolean | string; }

export class Character {
    // characteristics
    speed = CHARACTER_SPEED;
    angularSpeed = CHARACTER_ANGULAR_SPEED;
    jumpSpeed = CHARACTER_JUMP_SPEED;
    eyeAltitude = 1;
    size = {
        "width": .4,
        "height": 1
    };

    // state
    bearing: number;
    sphericalPosition: SphericalPosition;
    altitude: number;
    groundAltitude: number;
    velocity = [0, 0];
    currentActions: CharacterActions = {};
    lastProcessedInput = 0;

    constructor(data: CharacterData) {
        // state
        this.bearing = data.bearing;
        this.sphericalPosition = data.sphericalPosition;
        this.altitude = data.altitude;
        this.groundAltitude = this.altitude;
    }
}