import * as THREE from "three";

// Detach an object from its parent and release the GPU resources it and its
// descendants own. Only pass objects whose resources are not shared with other
// objects: disposing a shared resource breaks every other user.
export function disposeObject(object: THREE.Object3D) {
    object.removeFromParent();
    for (const child of [...object.children])
        disposeObject(child);

    const mesh = object as THREE.Mesh;
    if (mesh.geometry)
        mesh.geometry.dispose();

    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
        if (!material)
            continue;
        const map = (material as THREE.MeshBasicMaterial).map;
        if (map)
            map.dispose();
        material.dispose();
    }
}
