import * as THREE from "three";
import { Node } from "./scene/Scene.js";
import { Planet } from "./scene/Planet.js";
import { disposeObject } from "./dispose.js";
import { TreeView, initRenderer } from './View.js';

// debug view: shows the block tree as boxes and the neighbor/child links as lines
export class DebugView implements TreeView {
    camera: THREE.PerspectiveCamera | null = null;
    canvas: HTMLCanvasElement | null = null;
    renderer: THREE.WebGLRenderer | null = null;
    scene!: THREE.Scene;
    ambient!: THREE.AmbientLight;
    nodeToMeshMap = new Map<string, THREE.Mesh>();
    camAngle = 0;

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

        this.camAngle = 0;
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
        this.camAngle += 0.03;
        const camera = this.camera!;
        camera.position.z = 0.1 * Math.cos(0.45 * this.camAngle);
        camera.position.y = 0.1 * Math.sin(this.camAngle);
        camera.lookAt(0, 0, 0);
        this.renderer!.render(this.scene, camera);
    }
}
