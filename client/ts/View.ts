import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { Game, FRAME_RATE } from './Game.js';
import { Scene, Node } from './scene/Scene.js';
import { Character } from './scene/Character.js';
import { Planet } from './scene/Planet.js';
import { disposeObject } from './dispose.js';
import { Water } from './Water.js';

type BalloonImgData = {
    canvas: HTMLCanvasElement;
    usedTextureWidth: number;
    usedTextureHeight: number;
    margin: number;
    character: Character;
}

const RESOLUTION = 1;
const BALLOON_ALPHA_MAX = 0.75;
export const BLOCK_SEGMENTS = 8; // must be even for a proper block stitching
// the sky shader reads its direction from the world position around the origin,
// so the dome is huge enough for the camera's offset from the origin to be negligible
const SKY_SCALE = 450000;
// exposure three's Sky example uses: the shader's HDR output is far above 1 at noon
const SKY_EXPOSURE = 0.5;
// fixed world-space direction the sunlight comes from: one hemisphere is lit, the other is night
const SUN_DIRECTION = new THREE.Vector3(1, 0.25, 0.3).normalize();

// create a renderer sized to the container, append its canvas, and keep the
// renderer size and the camera aspect following the container on resize
export function initRenderer(
    container: HTMLElement,
    camera: THREE.PerspectiveCamera,
    clearColor: number
) {
    const width = container.clientWidth;
    const height = container.clientHeight;
    const renderer = new THREE.WebGLRenderer();
    window.onresize = () => {
        renderer.setSize(RESOLUTION * width, RESOLUTION * height);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
    };
    window.onresize(new UIEvent(''));
    renderer.setClearColor(clearColor, 1);
    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    container.appendChild(canvas);
    return { renderer, canvas };
}

class PlayerCamera extends THREE.PerspectiveCamera {
    distance: number;
    elevation: number;
    currentActions: { [action: string]: boolean; };
    static defaultDistance = 4;

    constructor(width: number, height: number) {
        super(45, width / height, .1, 100);
        this.distance = PlayerCamera.defaultDistance;
        this.elevation = Math.PI * 0.4;
        this.currentActions = {};
    }

    zoomIn() {
        this.distance *= .9;
    }

    zoomOut() {
        this.distance += .5 / (this.distance + 1 / this.distance);
    }

    applyActions() {
        if (this.currentActions['zoomOut'])
            this.zoomOut();
        if (this.currentActions['zoomIn'])
            this.zoomIn();
    }
}

// block-tree rendering: what the scene calls for every block node it creates or
// links. The user view draws blocks and ignores the tree links; the debug view
// draws boxes and links and has no player-facing side.
export interface TreeView {
    makeBlock(square: number[], sqrUvBounds: number[], planet: Planet, name: string): void;
    addBlock(block: Node): void;
    hide(node: Node): void;
    remove(node: Node): void;
    isShown(node: Node): boolean;
    hasMesh(node: Node): boolean;
    addChild?(node: Node | null, child: Node | null): void;
    removeChild?(node: Node | null, child: Node | null): void;
    addNeighbors?(node: Node, neighbors: Node[]): void;
    removeNeighbors?(node: Node, neighbors: Node[]): void;
    setPlanet?(planet: Planet): void;
}

// what the rest of the client drives: the player-facing view, tree or composite
export interface View extends TreeView {
    camera: PlayerCamera | null;
    canvas: HTMLCanvasElement | null;
    renderer: THREE.WebGLRenderer | null;
    // true once the view holds the scene data: scene updates reach the view from then on
    ready: boolean;

    init(container?: HTMLElement): void;
    onPlayerSetup(player: Character): void;
    updateBlockFaceBuffer(block: Node): void;
    addCharacter(width: number, height: number): THREE.Mesh;
    makeBalloon(text: string, character: Character): void;
    update(): void;
}

// the game as the player sees it: one renderer, one scene, one mesh map per block node
export class UserView implements View {
    camera: PlayerCamera | null = null;
    canvas: HTMLCanvasElement | null = null;
    renderer: THREE.WebGLRenderer | null = null;
    ready = false;
    scene!: THREE.Scene;
    pivot!: THREE.Object3D;
    sun!: THREE.DirectionalLight;
    ambient!: THREE.AmbientLight;
    sky!: Sky;
    blockFaceBuffers: THREE.Uint16BufferAttribute[][] = [];
    nodeToMeshMap = new Map<string, THREE.Mesh>();
    water: Water | null = null;

    init(container?: HTMLElement) {
        if (!container)
            container = document.body;

        this.scene = new THREE.Scene();

        const width = container.clientWidth;
        const height = container.clientHeight;
        const playerCamera = new PlayerCamera(width, height);
        this.camera = playerCamera;

        const { renderer, canvas } = initRenderer(container, playerCamera, 0x7EC0EE);
        this.renderer = renderer;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.canvas = canvas;

        this.pivot = new THREE.Object3D();
        this.pivot.add(playerCamera);
        this.pivot.rotation.x = playerCamera.elevation - 0.5 * Math.PI;

        // lighting
        this.sun = new THREE.DirectionalLight(0xffffff, 1);
        this.sun.shadow.camera.near = .1;
        this.sun.castShadow = true;
        this.sun.shadow.camera.left = -16;
        this.sun.shadow.camera.right = 16;
        this.sun.shadow.camera.top = 16;
        this.sun.shadow.camera.bottom = -16;
        this.scene.add(this.sun);

        this.ambient = new THREE.AmbientLight(0x000420);
        this.scene.add(this.ambient);

        this.sky = new Sky();
        this.sky.scale.setScalar(SKY_SCALE);
        // draw the sky after the scene: its depth test then rejects the fragments the
        // terrain covers, instead of running the scattering shader over every pixel
        this.sky.renderOrder = 1;
        // the sky shader outputs HDR values: tone mapping keeps the day zenith from clipping to white
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = SKY_EXPOSURE;
        // the sun direction is constant, so the sky uniform is set once
        const sunPosition = this.sky.material.uniforms['sunPosition'].value as THREE.Vector3;
        sunPosition.copy(SUN_DIRECTION);
        this.scene.add(this.sky);

        this.blockFaceBuffers = this.buildBlockFaceBuffers();
        this.water = new Water(this.scene, SUN_DIRECTION, BLOCK_SEGMENTS);
    }

    // 9 face buffers with different combinations of special borders.
    // The special borders are designed so that blocks stitch seamlessly with
    // neighbors with lower LOD. iBuf and jBuf define which special borders to use.
    buildBlockFaceBuffers() {
        const blockFaceBuffers: THREE.Uint16BufferAttribute[][] = [];
        const segments = BLOCK_SEGMENTS;
        for (let iBuf = 0; iBuf < 3; iBuf++) {
            // 0 means left, 1 none, 2 right

            const bufs: THREE.Uint16BufferAttribute[] = [];
            for (let jBuf = 0; jBuf < 3; jBuf++) {
                // 0 means bottom, 1 none, 2 top

                const buf: number[] = [];

                // if true, the square is split along the first diagonal: /
                // if false, along the second diagonal: \
                let even = true;

                for (let iFace = 0; iFace < segments; iFace++) {
                    for (let jFace = 0; jFace < segments; jFace++) {
                        const decimateLeft = iFace == 0 && iBuf == 0;
                        const decimateRight = iFace == segments - 1 && iBuf == 2;
                        const decimateBottom = jFace == 0 && jBuf == 0;
                        const decimateTop = jFace == segments - 1 && jBuf == 2;
                        if (even) {
                            if (!decimateRight)
                                buf.push(
                                    (segments + 1) * iFace + jFace,
                                    (segments + 1) * (iFace + 1 + Number(decimateBottom)) + jFace,
                                    (segments + 1) * (iFace + 1) + jFace + 1);
                            if (!decimateTop)
                                buf.push(
                                    (segments + 1) * iFace + jFace,
                                    (segments + 1) * (iFace + 1) + jFace + 1,
                                    (segments + 1) * iFace + jFace + 1 + Number(decimateLeft));
                        } else {
                            if (!decimateBottom && !decimateLeft)
                                buf.push(
                                    (segments + 1) * iFace + jFace,
                                    (segments + 1) * (iFace + 1) + jFace,
                                    (segments + 1) * iFace + jFace + 1);
                            buf.push(
                                (segments + 1) * iFace + jFace + 1,
                                (segments + 1) * (iFace + 1) + jFace,
                                (segments + 1) * (iFace + 1 + Number(decimateTop))
                                + jFace + 1 + Number(decimateRight));
                        }
                        even = !even;
                    }
                    even = !even;
                }
                bufs.push(new THREE.Uint16BufferAttribute(buf, 1));
            }
            blockFaceBuffers.push(bufs);
        }
        return blockFaceBuffers;
    }

    onPlayerSetup(player: Character) {
        if (!player.model)
            return;
        player.model.add(this.pivot);
        this.pivot.position.y = player.eyeAltitude - player.size.height / 2;
        this.sun.target = player.model;
        this.ready = true;
    }

    // sqrUvBounds = [uMin, vMin, uMax, vMax]
    makeBlock(
        square: number[],
        sqrUvBounds: number[],
        planet: Planet,
        name: string
    ) {
        const geometry = new THREE.BufferGeometry();
        const segments = BLOCK_SEGMENTS;
        const uExtent = sqrUvBounds[2] - sqrUvBounds[0];
        const vExtent = sqrUvBounds[3] - sqrUvBounds[1];

        // vertices and their texture UVs
        const positions: number[] = [];
        const uvs: number[] = [];
        const debug = false;
        let minAltitude = Infinity;
        for (let iVert = 0; iVert <= segments; iVert++) {
            let uSquare = sqrUvBounds[0] + uExtent * iVert / segments;
            const u = 2 * uSquare - 1;
            for (let jVert = 0; jVert <= segments; jVert++) {

                // vertex
                let vSquare = sqrUvBounds[1] + vExtent * jVert / segments;
                const v = 2 * vSquare - 1;
                const altitude = Game.getAltitudeFromUv(
                    [uSquare, vSquare], [square[0], square[1]], planet);
                minAltitude = Math.min(minAltitude, altitude);
                const fac = (planet.radius + altitude) / Math.sqrt(1 + u * u + v * v);
                const coords = [fac * u, fac * v, fac];
                const vtx = planet.getUnorientedCoordinates(coords, square);
                positions.push(vtx[0], vtx[1], vtx[2]);

                // UV
                let uSquareTmp = 0;
                if (debug) {
                    uSquareTmp = uSquare;
                    uSquare = iVert / segments;
                    vSquare = jVert / segments;
                }
                const uTex = (square[0] + uSquare) / 3;
                const vTex = (square[1] + vSquare) / 2;
                if (debug) uSquare = uSquareTmp;
                uvs.push(uTex, vTex);
            }
        }

        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));

        // faces
        geometry.setIndex(this.blockFaceBuffers[1][1]);

        // normals
        geometry.computeVertexNormals();

        const model = new THREE.Mesh(geometry, planet.material);
        model.receiveShadow = true;
        model.castShadow = true;
        model.name = name;
        this.nodeToMeshMap.set(name, model);

        // water tile: its geometry matches the terrain block's grid and bounds, so it
        // stitches with neighbouring tiles and clips against the terrain at the shore.
        // Dry blocks (all samples at or above sea level) get no water mesh.
        if (minAltitude < planet.seaLevel)
            this.water!.makeTile(square, sqrUvBounds, planet, name, this.blockFaceBuffers[1][1]);
    }

    addBlock(block: Node) {
        const mesh = this.nodeToMeshMap.get(block.name);
        if (!mesh) {
            console.error('Block mesh was not found');
            return;
        }
        this.scene.add(mesh);
        this.water!.show(block.name);
    }

    updateBlockFaceBuffer(block: Node) {
        const mesh = this.nodeToMeshMap.get(block.name);
        if (!mesh) {
            console.error('Block mesh was not found');
            return;
        }
        const geometry = mesh.geometry as THREE.BufferGeometry;

        // use the appropriate face buffer template
        const fbi = block.faceBufferInd;
        geometry.setIndex(this.blockFaceBuffers[fbi[0]][fbi[1]]);

        // normals depend on the triangles
        geometry.computeVertexNormals();

        // the water tile keeps the same face buffer so it stitches with its neighbors
        this.water!.setFaceBuffer(block.name, this.blockFaceBuffers[fbi[0]][fbi[1]]);
    }

    addCharacter(width: number, height: number) {
        const geometry = new THREE.PlaneGeometry(width, height);
        const widthRatio = 254 / 256;
        const heightRatio = 640 / 1024;
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute([
            0, heightRatio,
            widthRatio, heightRatio,
            0, 0,
            widthRatio, 0
        ], 2));
        const texture = new THREE.TextureLoader().load("img/man.png");
        const material = new THREE.MeshPhongMaterial({ map: texture });
        material.alphaTest = .9;
        material.side = THREE.DoubleSide;
        material.toneMapped = false;
        const model = new THREE.Mesh(geometry, material);
        model.receiveShadow = true;
        const boxGeometry = new THREE.BoxGeometry(width / 2, height, .1);
        const invisibleMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0 });
        const box = new THREE.Mesh(boxGeometry, invisibleMaterial);
        model.add(box);
        box.castShadow = true;
        model.rotation.order = 'ZXY';
        this.scene.add(model);
        return model;
    }

    makeBalloon(text: string, character: Character) {
        // constants
        const defAspectRatio = 4 / 3;
        const fontSize = 50; // in px, when drawing on the texture
        const margin = 30;
        const textureWidth = 1024; // texture dimensions must be powers of two
        const textureHeight = 512;

        // prepare HTML paragraph with multiline text
        const paragraph = document.createElement('p');
        paragraph.style.width = String(textureWidth - 2 * margin) + 'px';
        paragraph.style.font = String(fontSize) + 'px sans-serif';
        paragraph.style.margin = String(margin) + 'px';
        paragraph.style.textAlign = 'center';
        paragraph.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');

        // wrap the text inside a span to be able to measure its real size
        const span = document.createElement('span');
        paragraph.appendChild(span);
        span.innerText = text;

        // render it to compute its dimensions
        document.body.appendChild(paragraph);

        // in general, the used width and height are less than the total texture size
        const usedTextureHeight =
            Math.min(textureHeight, span.offsetHeight + 2 * margin);
        const usedTextureWidth =
            Math.min(
                textureWidth,
                Math.max(
                    span.offsetWidth + 2 * margin,
                    usedTextureHeight * defAspectRatio));

        // we're done using span's dimensions
        document.body.removeChild(paragraph);

        // draw the HTML paragraph on a canvas
        const canvas = document.createElement('canvas');
        canvas.width = textureWidth;
        canvas.height = textureHeight;

        const img: HTMLImageElement & { customData: BalloonImgData } = Object.assign(new Image(), {
            customData: {
                canvas,
                usedTextureWidth,
                usedTextureHeight,
                margin,
                character
            }
        });

        const data =
            '<svg xmlns="http://www.w3.org/2000/svg" ' +
            'width="' + textureWidth + '" ' +
            'height="' + textureHeight + '">' +
            '<foreignObject width="100%" height="100%">' +
            paragraph.outerHTML +
            '</foreignObject>' +
            '</svg>';

        img.onload = () => onBalloonImgLoad(img.customData, img);
        img.src = "data:image/svg+xml," + encodeURIComponent(data);
    }

    hide(node: Node) {
        const mesh = this.nodeToMeshMap.get(node.name);
        if (mesh)
            this.removeModel(mesh);
        this.water!.hide(node.name);
    }

    remove(node: Node) {
        this.hide(node);
        const mesh = this.nodeToMeshMap.get(node.name);
        if (mesh) {
            // the index attribute is a template shared between blocks: clearing it
            // keeps dispose from deleting the GL buffer the other blocks still use
            mesh.geometry.index = null;
            mesh.geometry.dispose();
        }
        this.nodeToMeshMap.delete(node.name);
        this.water!.remove(node.name);
    }

    removeModel(model: THREE.Object3D) {
        this.scene.remove(model);
    }

    isShown(node: Node) {
        return this.nodeToMeshMap.get(node.name)?.parent === this.scene;
    }

    hasMesh(node: Node) {
        return this.nodeToMeshMap.has(node.name);
    }

    update() {
        const player = Scene.player!;
        if (!player?.model)
            return;
        const playerModel = player.model;
        for (let i in Scene.objects) {
            const character = Scene.objects[i];
            const model = character.model;
            if (!model)
                continue;

            const rendered = character.smoother.apply({
                theta: character.sphericalPosition.theta,
                phi: character.sphericalPosition.phi,
                altitude: character.altitude,
                bearing: character.bearing
            });
            const theta = Math.max(1e-4, Math.min(Math.PI - 1e-4, rendered.theta));
            const phi = rendered.phi;
            const planet = Scene.planet!;
            const isGliding = character.smoother.hasOffset || character.interpolator.isSmoothing;
            const groundFloor =
                isGliding && planet.altitudeMap.width > 0
                    ? Game.getAltitudeFromSphericalPosition(theta, phi, planet)
                    : character.groundAltitude;
            const altitude = Math.max(groundFloor, rendered.altitude);
            const bearing = rendered.bearing;

            // +.5 for each coordinate because of the way of constructing the planet
            // should be removed afterwards
            model.position.x =
                (Scene.planet!.radius + altitude + .5) *
                Math.sin(theta) *
                Math.sin(phi);
            model.position.y =
                -(Scene.planet!.radius + altitude + .5) *
                Math.sin(theta) *
                Math.cos(phi);
            model.position.z =
                (Scene.planet!.radius + altitude + .5)
                * Math.cos(theta);

            // +PI/2 because of the way the plane is created
            model.rotation.z = phi;
            model.rotation.x = theta + Math.PI / 2;
            model.rotation.y = -bearing;

            character.updateBalloon(character.currentActions['talk']);
            if (character.balloonModel) {
                character.balloonModel.rotation.y =
                    playerModel.rotation.y - model.rotation.y;
                character.balloonModel.rotation.x = this.pivot.rotation.x;

                // calculate distance between character and player
                const charDist =
                    model.position.distanceTo(playerModel.position);

                // distance value for which the maximum alpha is reached
                const dDef = PlayerCamera.defaultDistance;
                const dNear = 1; // minimum distance for which a balloon is still visible
                const dFar = 12; // maximum distance for which a balloon is still visible
                const d = charDist + this.camera!.distance;

                // This formula yields an opacity of BALLOON_ALPHA_MAX when d == dDef,
                // and a null opacity when d == dNear or dFar
                // So balloons are more transparent when too close or too far from camera
                const dLim = d <= dDef ? dNear : dFar;
                const deltaRatio = (d - dDef) / (dLim - dDef);
                (character.balloonModel.material as THREE.Material).opacity =
                    BALLOON_ALPHA_MAX * (1 - deltaRatio * deltaRatio);
            }
        }

        // the sun keeps one fixed direction in world space: the light is placed relative
        // to the player so its shadow camera stays on them, while its direction stays global
        this.sun.position.copy(playerModel.position).addScaledVector(SUN_DIRECTION, 4);

        // the sky's horizon uses the player's outward radial as its up vector
        const up = this.sky.material.uniforms['up'].value as THREE.Vector3;
        up.copy(playerModel.position).normalize();

        const camera = this.camera!;
        camera.applyActions();
        camera.position.z = camera.distance;

        this.water!.update(1 / FRAME_RATE); // Water.update takes seconds

        this.renderer!.render(this.scene, camera);
    }
}

// the view the rest of the client drives; SideDebugView swaps in a side-by-side
// user and debug view when its module is loaded
export let view: View = new UserView();

export function setView(newView: View) {
    view = newView;
}

function onBalloonImgLoad(data: BalloonImgData, that: HTMLImageElement) {
    const ctx = data.canvas.getContext('2d')!;
    const textureWidth = data.canvas.width;
    const textureHeight = data.canvas.height;

    // fill texture background with an extra margin everywhere possible
    // to avoid visible borders
    ctx.fillStyle = 'white';
    ctx.fillRect(
        0.5 * (textureWidth - data.usedTextureWidth) - data.margin,
        0, // can't add a top margin
        data.usedTextureWidth + 2 * data.margin,
        data.usedTextureHeight + data.margin);

    ctx.drawImage(that, 0, 0);

    const texture = new THREE.Texture(data.canvas);
    texture.needsUpdate = true;

    // build geometry
    const geometry = new THREE.BufferGeometry();
    const balloonWidth = 0.023 * data.usedTextureWidth;
    const balloonHeight = 0.023 * data.usedTextureHeight;
    const vertices = new Float32Array([
        // tail of the balloon
        0, 0, 0,
        1, 1, 0,
        0, 1, 0,
        // upper-right triangle
        balloonWidth / 2, 1, 0,
        balloonWidth / 2, balloonHeight + 1, 0,
        -balloonWidth / 2, balloonHeight + 1, 0,
        // lower-left triangle
        -balloonWidth / 2, balloonHeight + 1, 0,
        -balloonWidth / 2, 1, 0,
        balloonWidth / 2, 1, 0
    ]);
    const uWidth = data.usedTextureWidth / textureWidth;
    const vHeight = data.usedTextureHeight / textureHeight;
    const uMin = 0.5 * (1 - uWidth);
    const uMax = 0.5 * (1 + uWidth);
    const uMarginWidth = data.margin / textureWidth;
    const vMin = 1 - vHeight;
    const vMarginHeight = data.margin / textureHeight;
    const textureCoordinates = new Float32Array([
        // for the tail of the balloon, take color from margin where there is no text
        0.5, 1 - vMarginHeight, 0.5 + uMarginWidth, 1, 0.5, 1,
        uMax, vMin, uMax, 1, uMin, 1,
        uMin, 1, uMin, vMin, uMax, vMin
    ]);
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(textureCoordinates, 2));

    // build material
    const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: BALLOON_ALPHA_MAX,
        toneMapped: false
    });

    if (data.character.balloonModel)
        disposeObject(data.character.balloonModel);

    data.character.balloonModel = new THREE.Mesh(geometry, material);
    data.character.balloonModel.rotation.order = 'YXZ';
    const balloonScale = data.character.balloonModel.scale;
    balloonScale.x = balloonScale.y = balloonScale.z = 0.12;
    data.character.balloonModel.position.y = 0.5 + 0.3 * balloonScale.x;

    if (data.character.model)
        data.character.model.add(data.character.balloonModel);
}
