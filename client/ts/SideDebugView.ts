import { UserView, View, setView } from './View.js';
import { DebugView } from './DebugView.js';
import { Node } from './scene/Scene.js';
import { Character } from './scene/Character.js';
import { Planet } from "./scene/Planet.js";

// side-by-side user view and debug view, each in half of the page; acts as the
// View the rest of the client drives by forwarding to both
export class SideDebugView implements View {
    userView = new UserView();
    debugView = new DebugView();

    get camera() {
        return this.userView.camera;
    }

    get canvas() {
        return this.userView.canvas;
    }

    get renderer() {
        return this.userView.renderer;
    }

    get ready() {
        return this.userView.ready;
    }

    set ready(ready: boolean) {
        this.userView.ready = ready;
    }

    init() {
        const userContainer = document.createElement('div');
        const debugContainer = document.createElement('div');
        userContainer.style.height = '100%';
        userContainer.style.flex = '50%';
        debugContainer.style.height = '100%';
        debugContainer.style.flex = '50%';
        document.body.appendChild(userContainer);
        document.body.appendChild(debugContainer);
        document.body.style.display = 'flex';
        this.userView.init(userContainer);
        this.debugView.init(debugContainer);
    }

    onPlayerSetup(player: Character) {
        this.userView.onPlayerSetup(player);
    }

    makeBlock(
        square: number[],
        sqrUvBounds: number[],
        planet: Planet,
        name: string
    ) {
        this.userView.makeBlock(square, sqrUvBounds, planet, name);
        this.debugView.makeBlock(square, sqrUvBounds, planet, name);
    }

    addBlock(block: Node) {
        this.userView.addBlock(block);
        this.debugView.addBlock(block);
    }

    updateBlockFaceBuffer(block: Node) {
        this.userView.updateBlockFaceBuffer(block);
    }

    addCharacter(width: number, height: number) {
        return this.userView.addCharacter(width, height);
    }

    makeBalloon(text: string, character: Character) {
        this.userView.makeBalloon(text, character);
    }

    addNeighbors(node: Node, neighbors: Node[]) {
        this.debugView.addNeighbors(node, neighbors);
    }

    removeNeighbors(node: Node, neighbors: Node[]) {
        this.debugView.removeNeighbors(node, neighbors);
    }

    setPlanet(planet: Planet) {
        this.debugView.setPlanet(planet);
    }

    addChild(node: Node | null, child: Node | null) {
        this.debugView.addChild(node, child);
    }

    removeChild(node: Node | null, child: Node | null) {
        this.debugView.removeChild(node, child);
    }

    hide(node: Node) {
        this.userView.hide(node);
        this.debugView.hide(node);
    }

    remove(node: Node) {
        this.userView.remove(node);
        this.debugView.remove(node);
    }

    isShown(node: Node) {
        return this.userView.isShown(node);
    }

    hasMesh(node: Node) {
        return this.userView.hasMesh(node);
    }

    update() {
        this.userView.update();
        this.debugView.update();
    }
}

setView(new SideDebugView());
