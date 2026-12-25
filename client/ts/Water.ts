import * as THREE from "three";
import { Planet } from './scene/Planet.js';

// radial displacement of the water surface by the vertex waves, relative to the planet radius
const WATER_WAVE_AMPLITUDE = 0.03;

// the transparent sea: one water mesh per terrain block node, built with the block's
// square patch, grid and face buffer so water and terrain refine and stitch together
export class Water {
    meshes = new Map<string, THREE.Mesh>();
    private material: THREE.ShaderMaterial;
    private scene: THREE.Scene;
    private segments: number;
    private time = 0;

    constructor(scene: THREE.Scene, sunDirection: THREE.Vector3, segments: number) {
        this.scene = scene;
        this.segments = segments;
        this.material = this.buildMaterial(sunDirection);
    }

    // shared by every water tile: a ripple-normal lookup over the cube-mapped UVs,
    // shaded by the sky's sun direction and a deep-water tint. The normal map can be
    // swapped for any tileable water normal map; the time uniform drives both the
    // scrolling of the ripples and the vertex wave displacement.
    buildMaterial(sunDirection: THREE.Vector3) {
        const normalMap = new THREE.TextureLoader().load("img/waternormals.jpg");
        normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
        const material = new THREE.ShaderMaterial({
            uniforms: {
                normalMap: { value: normalMap },
                sunDirection: { value: sunDirection },
                time: { value: 0 },
                deepColor: { value: new THREE.Color(0.02, 0.14, 0.24) },
                skyColor: { value: new THREE.Color(0.55, 0.75, 0.95) },
                waveAmplitude: { value: WATER_WAVE_AMPLITUDE },
                rippleScale: { value: 0.06 }
            },
            vertexShader: `
                uniform float time;
                uniform float waveAmplitude;
                varying vec2 vUv;
                varying vec3 vNormal;
                varying vec3 vWorldPosition;
                void main() {
                    vUv = uv;
                    vec3 displaced = position;
                    vec3 n = normalize(position);
                    float wave = sin(dot(n, vec3(41.0, 67.0, 53.0)) + time * 1.7)
                        + 0.5 * sin(dot(n, vec3(97.0, 29.0, 71.0)) - time * 1.1);
                    displaced += n * wave * waveAmplitude;
                    vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
                    vWorldPosition = worldPosition.xyz;
                    vNormal = normalize(mat3(modelMatrix) * n);
                    gl_Position = projectionMatrix * viewMatrix * worldPosition;
                }
            `,
            fragmentShader: `
                uniform sampler2D normalMap;
                uniform vec3 sunDirection;
                uniform float time;
                uniform vec3 deepColor;
                uniform vec3 skyColor;
                uniform float rippleScale;
                varying vec2 vUv;
                varying vec3 vNormal;
                varying vec3 vWorldPosition;
                void main() {
                    vec2 rippleUv = vUv / rippleScale + vec2(time * 0.02, time * 0.013);
                    vec3 rippleNormal = texture2D(normalMap, rippleUv).xyz * 2.0 - 1.0;
                    vec3 normal = normalize(vNormal + vec3(rippleNormal.xy, 0.0) * 0.4);
                    vec3 viewDir = normalize(cameraPosition - vWorldPosition);
                    float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 3.0);
                    float diffuse = max(dot(normal, normalize(sunDirection)), 0.0);
                    float specular = pow(max(dot(reflect(-normalize(sunDirection), normal), viewDir), 0.0), 64.0);
                    vec3 color = mix(deepColor, skyColor, fresnel) * (0.25 + 0.75 * diffuse) + vec3(specular);
                    gl_FragColor = vec4(color, 0.72);
                }
            `,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide
        });
        material.toneMapped = false;
        return material;
    }

    // build a water mesh covering the same square patch and grid as its terrain block,
    // at the planet radius plus sea level. It shares the terrain block's face buffer
    // template so both refine and unrefine together.
    makeTile(
        square: number[],
        sqrUvBounds: number[],
        planet: Planet,
        name: string,
        faceBuffer: THREE.Uint16BufferAttribute
    ) {
        const geometry = new THREE.BufferGeometry();
        const segments = this.segments;
        const uExtent = sqrUvBounds[2] - sqrUvBounds[0];
        const vExtent = sqrUvBounds[3] - sqrUvBounds[1];
        const positions: number[] = [];
        const uvs: number[] = [];
        for (let iVert = 0; iVert <= segments; iVert++) {
            const uSquare = sqrUvBounds[0] + uExtent * iVert / segments;
            const u = 2 * uSquare - 1;
            for (let jVert = 0; jVert <= segments; jVert++) {
                const vSquare = sqrUvBounds[1] + vExtent * jVert / segments;
                const v = 2 * vSquare - 1;
                const fac = (planet.radius + planet.seaLevel) / Math.sqrt(1 + u * u + v * v);
                const coords = [fac * u, fac * v, fac];
                const vtx = planet.getUnorientedCoordinates(coords, square);
                positions.push(vtx[0], vtx[1], vtx[2]);
                const uTex = (square[0] + uSquare) / 3;
                const vTex = (square[1] + vSquare) / 2;
                uvs.push(uTex, vTex);
            }
        }
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geometry.setIndex(faceBuffer);

        const model = new THREE.Mesh(geometry, this.material);
        model.receiveShadow = true;
        model.name = name;
        this.meshes.set(name, model);
    }

    show(name: string) {
        const mesh = this.meshes.get(name);
        if (mesh)
            this.scene.add(mesh);
    }

    hide(name: string) {
        const mesh = this.meshes.get(name);
        if (mesh)
            this.scene.remove(mesh);
    }

    remove(name: string) {
        this.hide(name);
        const mesh = this.meshes.get(name);
        if (mesh) {
            // the index attribute is a template shared between blocks: clearing it
            // keeps dispose from deleting the GL buffer the other blocks still use
            mesh.geometry.index = null;
            mesh.geometry.dispose();
            this.meshes.delete(name);
        }
    }

    setFaceBuffer(name: string, faceBuffer: THREE.Uint16BufferAttribute) {
        const mesh = this.meshes.get(name);
        if (mesh)
            (mesh.geometry as THREE.BufferGeometry).setIndex(faceBuffer);
    }

    update(deltaTime: number) {
        this.time += deltaTime;
        this.material.uniforms['time'].value = this.time;
    }
}
