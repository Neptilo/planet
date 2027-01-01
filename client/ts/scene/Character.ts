import { SphericalPosition } from '../Geom.js';
import { view } from '../View.js';
import { disposeObject } from '../dispose.js';
import { CharacterData, CharacterActions } from './Scene.js';
import { RemoteInterpolator } from '../Interpolation.js';
import { VisualSmoother } from '../Prediction.js';

import {
    CHARACTER_ANGULAR_SPEED,
    CHARACTER_JUMP_SPEED,
    CHARACTER_SPEED
} from '#shared/Physics.js';

export type ServerCharacterState = {
    bearing: number;
    sphericalPosition: SphericalPosition;
    altitude: number;
    groundAltitude: number;
    velocity: number[];
    currentActions: CharacterActions;
    lastProcessedInput?: number;
};

export function applyServerState(character: Character, state: ServerCharacterState) {
    character.bearing = state.bearing;
    character.sphericalPosition = { ...state.sphericalPosition };
    character.altitude = state.altitude;
    character.groundAltitude = state.groundAltitude;
    character.velocity = [...state.velocity];
    character.currentActions = { ...state.currentActions };
}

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
    bearing!: number;
    sphericalPosition!: SphericalPosition;
    altitude!: number;
    groundAltitude!: number;
    velocity = [0, 0];
    currentActions: CharacterActions = {};
    balloonText = '';
    interpolator = new RemoteInterpolator();
    smoother = new VisualSmoother();

    // view
    model: THREE.Mesh | null = null;
    balloonModel: THREE.Mesh | null = null;

    constructor(data: CharacterData) {
        applyServerState(this, {
            bearing: data.bearing,
            sphericalPosition: data.sphericalPosition,
            altitude: data.altitude,
            groundAltitude: data.groundAltitude ?? data.altitude,
            velocity: data.velocity ?? [0, 0],
            currentActions: data.currentActions ?? {}
        });
    }

    attachView() {
        this.model ??= view.addCharacter(this.size.width, this.size.height);
    }

    detachView() {
        if (!this.model)
            return;
        disposeObject(this.model);
        this.model = null;
        this.balloonModel = null;
    }

    updateBalloon(text: string | boolean) {
        if (text != this.balloonText) {
            this.balloonText = String(text);
            if (text) {
                view.makeBalloon(String(text), this);
            } else {
                if (this.balloonModel)
                    disposeObject(this.balloonModel);
                this.balloonModel = null;
            }
        }
    }
}