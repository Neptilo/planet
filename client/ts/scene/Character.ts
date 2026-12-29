import { SphericalPosition } from '../Geom.js';
import { view } from '../View.js';
import { disposeObject } from '../dispose.js';
import { CharacterData, CharacterActions } from './Scene.js';
import { RemoteInterpolator } from '../Interpolation.js';
import { VisualSmoother } from '../Prediction.js';

export class Character {
    // characteristics
    speed = .007;
    angularSpeed = .002;
    jumpSpeed = .02;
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
    balloonText = '';
    interpolator = new RemoteInterpolator();
    smoother = new VisualSmoother();

    // view
    model: THREE.Mesh | null = null;
    balloonModel: THREE.Mesh | null = null;

    constructor(data: CharacterData) {
        this.bearing = data.bearing;
        this.sphericalPosition = data.sphericalPosition;
        this.altitude = data.altitude;
        this.groundAltitude = this.altitude;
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