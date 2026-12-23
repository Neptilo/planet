import * as THREE from "three";
import { Game } from './Game.js';
import { Scene, Node } from './scene/Scene.js';
import { Character } from './scene/Character.js';
import { Planet } from './scene/Planet.js';
import { disposeObject } from './dispose.js';

type BalloonImgData = {
    canvas: HTMLCanvasElement;
    usedTextureWidth: number;
    usedTextureHeight: number;
    margin: number;
    character: Character;
}

const resolution = 1;
const balloonAlphaMax = 0.75;
const blockSegments = 8; // must be even for a proper block stitching

let scene: THREE.Scene;
let pivot: THREE.Object3D;
let sun: THREE.DirectionalLight;
let ambient: THREE.AmbientLight;
let blockFaceBuffers: THREE.Uint16BufferAttribute[][];
let nodeToMeshMap = new Map<string, THREE.Mesh>();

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

export const View = {
    camera: null as PlayerCamera | null,
    renderer: null as THREE.WebGLRenderer | null,
    canvas: null as HTMLCanvasElement | null,
    addChild: undefined as ((node: Node | null, child: Node | null) => void) | undefined,
    removeChild: undefined as ((node: Node | null, child: Node | null) => void) | undefined,
    addNeighbors: undefined as ((node: Node, neighbors: Node[]) => void) | undefined,
    removeNeighbors: undefined as ((node: Node, neighbors: Node[]) => void) | undefined,
    init(container?: HTMLElement) {
        if (!container)
            container = document.body;

        scene = new THREE.Scene();

        const width = container.clientWidth;
        const height = container.clientHeight;
        View.camera = new PlayerCamera(width, height);

        const renderer = new THREE.WebGLRenderer();
        View.renderer = renderer;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        window.onresize = () => {
            renderer.setSize(
                resolution * width,
                resolution * height);
            View.camera!.aspect = width / height;
            View.camera!.updateProjectionMatrix();
        };
        window.onresize(new UIEvent(''));
        renderer.setClearColor(0x7EC0EE, 1);
        View.canvas = renderer.domElement;
        View.canvas.style.display = 'block';
        container.appendChild(View.canvas);

        pivot = new THREE.Object3D();
        pivot.add(View.camera);
        pivot.rotation.x = View.camera.elevation - 0.5 * Math.PI;

        // lighting
        sun = new THREE.DirectionalLight(0xffffff, 1);
        sun.shadow.camera.near = .1;
        sun.castShadow = true;
        sun.shadow.camera.left = -16;
        sun.shadow.camera.right = 16;
        sun.shadow.camera.top = 16;
        sun.shadow.camera.bottom = -16;
        scene.add(sun);

        ambient = new THREE.AmbientLight(0x000420);
        scene.add(ambient);

        // create 9 face buffers with different combinations of special borders
        // The special borders are designed so that blocks stitch seamlessly with
        // neighbors with lower LOD.
        // iBuf and jBuf define which special borders to use
        blockFaceBuffers = [];
        const segments = blockSegments;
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
    },

    onPlayerSetup(player: Character) {
        player.model.add(pivot);
        pivot.position.y = player.eyeAltitude - player.size.height / 2;
        sun.target = player.model;
    },

    // sqrUvBounds = [uMin, vMin, uMax, vMax]
    makeBlock(
        square: number[],
        sqrUvBounds: number[],
        planet: Planet,
        name: string
    ) {
        const geometry = new THREE.BufferGeometry();
        const segments = blockSegments;
        const uExtent = sqrUvBounds[2] - sqrUvBounds[0];
        const vExtent = sqrUvBounds[3] - sqrUvBounds[1];

        // vertices and their texture UVs
        const positions: number[] = [];
        const uvs: number[] = [];
        const debug = false;
        for (let iVert = 0; iVert <= segments; iVert++) {
            let uSquare = sqrUvBounds[0] + uExtent * iVert / segments;
            const u = 2 * uSquare - 1;
            for (let jVert = 0; jVert <= segments; jVert++) {

                // vertex
                let vSquare = sqrUvBounds[1] + vExtent * jVert / segments;
                const v = 2 * vSquare - 1;
                const altitude = Game.getAltitudeFromUv(
                    [uSquare, vSquare], [square[0], square[1]], planet);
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
        geometry.setIndex(blockFaceBuffers[1][1]);

        // normals
        geometry.computeVertexNormals();

        const model = new THREE.Mesh(geometry, planet.material);
        model.receiveShadow = true;
        model.castShadow = true;
        model.name = name;
        nodeToMeshMap.set(name, model);
    },

    addBlock(block: Node) {
        const mesh = nodeToMeshMap.get(block.name);
        if (!mesh) {
            console.error('Block mesh was not found');
            return;
        }
        scene.add(mesh);
    },

    updateBlockFaceBuffer(block: Node) {
        const mesh = nodeToMeshMap.get(block.name);
        if (!mesh) {
            console.error('Block mesh was not found');
            return;
        }
        const geometry = mesh.geometry as THREE.BufferGeometry;

        // use the appropriate face buffer template
        const fbi = block.faceBufferInd;
        geometry.setIndex(blockFaceBuffers[fbi[0]][fbi[1]]);

        // normals depend on the triangles
        geometry.computeVertexNormals();
    },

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
        const model = new THREE.Mesh(geometry, material);
        model.receiveShadow = true;
        const boxGeometry = new THREE.BoxGeometry(width / 2, height, .1);
        const invisibleMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0 });
        const box = new THREE.Mesh(boxGeometry, invisibleMaterial);
        model.add(box);
        box.castShadow = true;
        model.rotation.order = 'ZXY';
        scene.add(model);
        return model;
    },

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
    },

    hide(node: Node) {
        const mesh = nodeToMeshMap.get(node.name);
        if (mesh)
            View.removeModel(mesh);
    },

    remove(node: Node) {
        View.hide(node);
        const mesh = nodeToMeshMap.get(node.name);
        if (mesh) {
            // the index attribute is a template shared between blocks: clearing it
            // keeps dispose from deleting the GL buffer the other blocks still use
            mesh.geometry.index = null;
            mesh.geometry.dispose();
        }
        nodeToMeshMap.delete(node.name);
    },

    removeModel(model: THREE.Object3D) {
        scene.remove(model);
    },

    isShown(node: Node) {
        return nodeToMeshMap.get(node.name)?.parent === scene;
    },

    update() {
        const player = Scene.player!;
        for (let i in Scene.objects!) {
            const character = Scene.objects![i];

            // +.5 for each coordinate because of the way of constructing the planet
            // should be removed afterwards
            character.model.position.x =
                (Scene.planet!.radius + character.altitude + .5) *
                Math.sin(character.sphericalPosition.theta) *
                Math.sin(character.sphericalPosition.phi);
            character.model.position.y =
                -(Scene.planet!.radius + character.altitude + .5) *
                Math.sin(character.sphericalPosition.theta) *
                Math.cos(character.sphericalPosition.phi);
            character.model.position.z =
                (Scene.planet!.radius + character.altitude + .5)
                * Math.cos(character.sphericalPosition.theta);

            // +PI/2 because of the way the plane is created
            character.model.rotation.z = character.sphericalPosition.phi;
            character.model.rotation.x = character.sphericalPosition.theta + Math.PI / 2;
            character.model.rotation.y = -character.bearing;

            character.updateBalloon(character.currentActions['talk']);
            if (character.balloonModel) {
                character.balloonModel.rotation.y =
                    player.model.rotation.y - character.model.rotation.y;
                character.balloonModel.rotation.x = pivot.rotation.x;

                // calculate distance between character and player
                const charDist =
                    character.model.position.distanceTo(player.model.position);

                // distance value for which the maximum alpha is reached
                const dDef = PlayerCamera.defaultDistance;
                const dNear = 1; // minimum distance for which a balloon is still visible
                const dFar = 12; // maximum distance for which a balloon is still visible
                const d = charDist + View.camera!.distance;

                // This formula yields an opacity of balloonAlphaMax when d == dDef,
                // and a null opacity when d == dNear or dFar
                // So balloons are more transparent when too close or too far from camera
                const dLim = d <= dDef ? dNear : dFar;
                const deltaRatio = (d - dDef) / (dLim - dDef);
                (character.balloonModel.material as THREE.Material).opacity =
                    balloonAlphaMax * (1 - deltaRatio * deltaRatio);
            }
        }

        sun.position.x = player.model.position.x + 4;
        sun.position.y = player.model.position.y;
        sun.position.z = player.model.position.z;

        View.camera!.applyActions();
        View.camera!.position.z = View.camera!.distance;

        View.renderer!.render(scene, View.camera!);
    },

    hasMesh(node: Node) {
        return nodeToMeshMap.has(node.name);
    }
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
        opacity: balloonAlphaMax
    });

    if (data.character.balloonModel)
        disposeObject(data.character.balloonModel);

    data.character.balloonModel = new THREE.Mesh(geometry, material);
    data.character.balloonModel.rotation.order = 'YXZ';
    const balloonScale = data.character.balloonModel.scale;
    balloonScale.x = balloonScale.y = balloonScale.z = 0.12;
    data.character.balloonModel.position.y = 0.5 + 0.3 * balloonScale.x;

    data.character.model.add(data.character.balloonModel);
}
