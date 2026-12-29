import * as THREE from "three";
import { Node } from "./scene/Scene.js";
import { Planet } from "./scene/Planet.js";
import { Debug } from "./Debug.js";
import { disposeObject } from "./dispose.js";
import { BLOCK_SEGMENTS, TreeView, initRenderer } from './View.js';

// radius of the seam-checking sphere: just inside the block boxes, so both stay
// visible; its shape and texture follow the user view exactly
const DEBUG_SPHERE_RADIUS = 0.57;
// radians of camera rotation per pixel dragged
const DRAG_RADIANS_PER_PIXEL = 0.01;
const HALF_PI = Math.PI / 2;

// debug view: shows the block tree as boxes and the neighbor/child links as lines
export class DebugView implements TreeView {
    camera: THREE.PerspectiveCamera | null = null;
    canvas: HTMLCanvasElement | null = null;
    renderer: THREE.WebGLRenderer | null = null;
    scene!: THREE.Scene;
    ambient!: THREE.AmbientLight;
    nodeToMeshMap = new Map<string, THREE.Mesh>();
    // the base-level cube-sphere, kept apart from the block meshes
    sphereGroup = new THREE.Group();
    // mouse-drag orbit state: yaw around the vertical axis, pitch toward the poles
    yaw = 0;
    pitch = 0;
    dragging = false;
    dragX = 0;
    dragY = 0;

    init(container: HTMLElement) {
        this.scene = new THREE.Scene();

        const width = container.clientWidth;
        const height = container.clientHeight;
        const camera = new THREE.PerspectiveCamera(45, width / height, .1, 100);
        this.camera = camera;
        this.scene.add(camera);
        camera.position.set(3, 0, 0);
        camera.lookAt(0, 0, 0);

        const { renderer, canvas } = initRenderer(container, camera, 0x000000);
        this.renderer = renderer;
        this.canvas = canvas;

        // lighting
        this.ambient = new THREE.AmbientLight(0x000420);
        this.scene.add(this.ambient);

        this.scene.add(this.sphereGroup);

        // the developer drives the orbit: dragging turns the camera around the
        // sphere, and nothing moves when the mouse is released
        canvas.addEventListener('pointerdown', event => {
            this.dragging = true;
            this.dragX = event.clientX;
            this.dragY = event.clientY;
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (!this.dragging)
                return;
            this.yaw -= (event.clientX - this.dragX) * DRAG_RADIANS_PER_PIXEL;
            this.pitch += (event.clientY - this.dragY) * DRAG_RADIANS_PER_PIXEL;
            // keep the view from turning over the poles
            this.pitch = Math.max(-HALF_PI, Math.min(HALF_PI, this.pitch));
            this.dragX = event.clientX;
            this.dragY = event.clientY;
        });
        canvas.addEventListener('pointerup', event => {
            this.dragging = false;
            canvas.releasePointerCapture(event.pointerId);
        });
    }

    // the planet's altitude map is loaded asynchronously: build the sphere from it
    // once the scene is up, and only when the base-level shape is representative
    setPlanet(planet: Planet) {
        this.sphereGroup.clear();
        this.addSeamSphere(planet);
    }

    // A whole-planet sphere built like the user view's terrain at the base level:
    // each cube face is subdivided into one block grid and the texture uses the
    // same 3x2 UV mapping. The radius stays constant, unlike the user view where
    // the altitude map moves each vertex: here the shape is a plain sphere, so any
    // break in the surface comes from the map and not from the geometry. No
    // refinement either: this shows the base level only.
    addSeamSphere(planet: Planet) {
        const segments = BLOCK_SEGMENTS;
        const material = new THREE.MeshBasicMaterial({ map: this.altitudeTexture() });
        // the planet's own radius is in world units of the user view; the debug
        // scene is a unit-sized model, so scale the sphere to sit inside the boxes
        this.sphereGroup.scale.setScalar(DEBUG_SPHERE_RADIUS / planet.radius);
        for (let squareI = 0; squareI < 3; squareI++)
            for (let squareJ = 0; squareJ < 2; squareJ++) {
                const square = [squareI, squareJ];
                const positions: number[] = [];
                const uvs: number[] = [];
                for (let iVert = 0; iVert <= segments; iVert++) {
                    const uSquare = iVert / segments;
                    const u = 2 * uSquare - 1;
                    for (let jVert = 0; jVert <= segments; jVert++) {
                        const vSquare = jVert / segments;
                        const v = 2 * vSquare - 1;
                        const fac = planet.radius / Math.sqrt(1 + u * u + v * v);
                        const vtx = planet.getUnorientedCoordinates(
                            [fac * u, fac * v, fac], square);
                        positions.push(vtx[0], vtx[1], vtx[2]);
                        // same convention as the user view (View.ts): vSquare 0 at
                        // a face's bottom, and the loader's flip brings the map's
                        // last row there, exactly as the altitude sampler reads it
                        uvs.push((squareI + uSquare) / 3, (squareJ + vSquare) / 2);
                    }
                }
                // the grid is filled row by row over (iVert, jVert) as in the user
                // view; the triangle order is reversed so the faces point outwards
                // and the sphere reads as a solid
                const index: number[] = [];
                for (let iVert = 0; iVert < segments; iVert++)
                    for (let jVert = 0; jVert < segments; jVert++) {
                        const a = (segments + 1) * iVert + jVert;
                        const b = a + 1;
                        const c = a + segments + 1;
                        const d = c + 1;
                        index.push(a, d, b, a, c, d);
                    }
                const geometry = new THREE.BufferGeometry();
                geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
                geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
                geometry.setIndex(index);
                geometry.computeVertexNormals();
                this.sphereGroup.add(new THREE.Mesh(geometry, material));
            }
    }

    // plain altitude map: what a seam looks like without the terrain shader
    altitudeTexture() {
        return new THREE.TextureLoader().load(
            Debug.enabled ? 'img/altitude_debug.png' : 'img/altitude.png');
    }

    makeBlock(
        square: number[],
        sqrUvBounds: number[],
        planet: Planet,
        name: string
    ) {
        const uSquare = 0.5 * (sqrUvBounds[0] + sqrUvBounds[2]);
        const vSquare = 0.5 * (sqrUvBounds[1] + sqrUvBounds[3]);
        const u = 2 * uSquare - 1;
        const v = 2 * vSquare - 1;
        const altitude = Math.log(1 / (sqrUvBounds[2] - sqrUvBounds[0]));
        const fac = (0.6 + 0.03 * altitude) / Math.sqrt(1 + u * u + v * v);
        const coords = [fac * u, fac * v, fac];
        const vtx = planet.getUnorientedCoordinates(coords, square);
        const geometry = new THREE.BoxGeometry(0.01, 0.01, 0.01);
        const color = new THREE.Color(1.4 - 0.4 * altitude, 0.2, 0.8);
        const material = new THREE.MeshBasicMaterial({ color: color });
        const model = new THREE.Mesh(geometry, material);
        model.name = name;
        model.position.set(vtx[0], vtx[1], vtx[2]);
        this.nodeToMeshMap.set(name, model);
    }

    addBlock(block: Node) {
        const mesh = this.nodeToMeshMap.get(block.name);
        if (!mesh) {
            console.error('Block mesh was not found');
            return;
        }
        this.scene.add(mesh);
    }

    // draw a line from nodeMesh toward otherMesh, under a name used by removeLink
    addLink(nodeMesh: THREE.Mesh, otherMesh: THREE.Mesh, name: string, color: number, lengthFactor: number) {
        const posDiff = otherMesh.position.clone().sub(nodeMesh.position);
        const geometry = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(), posDiff.multiplyScalar(lengthFactor)]);
        const material = new THREE.LineBasicMaterial({ color: color });
        const line = new THREE.Line(geometry, material);
        line.name = name; // to find it later
        nodeMesh.add(line);
    }

    removeLink(nodeMesh: THREE.Mesh, name: string) {
        const toRemove = nodeMesh.getObjectByName(name);
        if (!toRemove) return;
        disposeObject(toRemove);
    }

    addNeighbors(node: Node, neighbors: Node[]) {
        const nodeMesh = this.nodeToMeshMap.get(node.name);
        if (!nodeMesh) return;
        for (let iNei = 0; iNei < neighbors.length; ++iNei) {
            const neighbor = neighbors[iNei];
            const neighborMesh = this.nodeToMeshMap.get(neighbor.name);
            if (!neighborMesh) continue;
            this.addLink(nodeMesh, neighborMesh, 'n' + neighbor.name, 0xFF0000, .5);
        }
    }

    removeNeighbors(node: Node, neighbors: Node[]) {
        if (!neighbors) return;
        const nodeMesh = this.nodeToMeshMap.get(node.name);
        if (!nodeMesh) return;
        for (let iNei = 0; iNei < neighbors.length; ++iNei) {
            const neighbor = neighbors[iNei];
            this.removeLink(nodeMesh, 'n' + neighbor.name);
        }
    }

    addChild(node: Node | null, child: Node | null) {
        if (!node || !child) return;
        const nodeMesh = this.nodeToMeshMap.get(node.name);
        if (!nodeMesh) {
            console.error('Mesh to add a child to was not found');
            return;
        }
        const childMesh = this.nodeToMeshMap.get(child.name);
        if (!childMesh) return;
        this.addLink(nodeMesh, childMesh, 'c' + child.name, 0x00FF00, 1);
    }

    removeChild(node: Node | null, child: Node | null) {
        if (!node || !child) return;
        const nodeMesh = this.nodeToMeshMap.get(node.name);
        if (!nodeMesh) {
            console.error('Mesh to remove was not found');
            return;
        }
        this.removeLink(nodeMesh, 'c' + child.name);
    }

    hide(node: Node) {
        const mesh = this.nodeToMeshMap.get(node.name);
        if (mesh)
            this.scene.remove(mesh);
    }

    remove(node: Node) {
        this.hide(node);
        const mesh = this.nodeToMeshMap.get(node.name);
        if (!mesh) return;

        // the only children that should still be there are the tree edge representations,
        // the ones whose name start with a letter
        for (let child of mesh.children)
            if (!isNaN(Number(child.name[0])))
                console.error('Removing node mesh that still has node children');

        disposeObject(mesh);
        this.nodeToMeshMap.delete(node.name);
    }

    isShown(node: Node) {
        return this.nodeToMeshMap.get(node.name)?.parent === this.scene;
    }

    hasMesh(node: Node) {
        return this.nodeToMeshMap.has(node.name);
    }

    update() {
        const camera = this.camera!;
        // far enough to frame the whole seam sphere together with the block boxes,
        // which reach a little past the cube corners
        const distance = 3.4 * DEBUG_SPHERE_RADIUS;
        camera.position.x = distance * Math.cos(this.pitch) * Math.sin(this.yaw);
        camera.position.y = distance * Math.sin(this.pitch);
        camera.position.z = distance * Math.cos(this.pitch) * Math.cos(this.yaw);
        camera.lookAt(0, 0, 0);
        this.renderer!.render(this.scene, camera);
    }
}
