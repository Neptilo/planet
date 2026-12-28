import * as THREE from "three";
import { Debug } from './Debug.js';

// One terrain type of the map legend: the colour map.png paints it with and the
// tileable textures drawn where that colour appears. Several textures per type
// are picked per world cell by a hash, so adding a variant is only a path here.
type TerrainType = {
    name: string;
    color: [number, number, number];
    textures: string[];
};

// map.png palette
export const TERRAIN_TYPES: TerrainType[] = [
    { name: 'seaBed', color: [0, 212, 180], textures: ['img/terrain/coast_sand_01.jpg'] },
    { name: 'forest', color: [0, 128, 0], textures: ['img/terrain/dry_decay_leaves.jpg'] },
    { name: 'grass', color: [120, 200, 60], textures: ['img/terrain/grass.jpg'] },
    { name: 'rock', color: [128, 128, 128], textures: ['img/terrain/rocks_ground_04.jpg'] },
    { name: 'sand', color: [244, 240, 127], textures: ['img/terrain/sand_01.jpg'] },
    { name: 'snow', color: [185, 255, 246], textures: ['img/terrain/snow.jpg'] }
];
// texture drawn where no palette colour is close enough (chessboard test platform)
const FALLBACK_TYPE = 'rock';
// world size of one texture tile, in world units: the tile count across a square
// follows the planet radius, so the grain stays the same whatever the planet size
const TILE_WORLD_SIZE = 4;
// distance in 0..1 channels under which a map colour blends its nearest palette colours
const BLEND_BAND = 20 / 255;
// world size of the cells that pick a texture variant within a type
const VARIANT_CELL_SIZE = 4 * TILE_WORLD_SIZE;

function glslVec3(color: [number, number, number]) {
    return `vec3(${color.map(c => (c / 255).toFixed(4)).join(', ')})`;
}

// terrain material: three's Lambert lighting, shadows and tone mapping stay in place,
// while the map colour selects a palette type whose tileable textures are blended in
export function createTerrainMaterial(planetRadius: number) {
    const colorMapFileName = Debug.enabled ? 'img/map_debug.png' : 'img/map.png';
    const colorMap = new THREE.TextureLoader().load(colorMapFileName);
    const textures: THREE.Texture[][] = TERRAIN_TYPES.map(type =>
        type.textures.map(path => {
            const texture = new THREE.TextureLoader().load(path);
            texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
            return texture;
        }));

    const material = new THREE.MeshLambertMaterial({ map: colorMap });
    // the renderer tone-maps the sky's HDR output; terrain colours stay as authored
    material.toneMapped = false;

    // a square spans a quarter of a great circle of the sphere; map u covers three
    // squares and v covers two, matching the 3x2 layout of map.png
    const tilesPerSquare = Math.PI / 2 * planetRadius / TILE_WORLD_SIZE;
    const tileScale = new THREE.Vector2(3 * tilesPerSquare, 2 * tilesPerSquare);

    const iFallback = TERRAIN_TYPES.findIndex(type => type.name == FALLBACK_TYPE);
    // when the fallback type has several textures, its first one stands in
    const fallbackIndex = [iFallback, 0];

    material.onBeforeCompile = shader => {
        shader.uniforms['terrainTileScale'] = { value: tileScale };
        const uniformDeclarations = ['uniform vec2 terrainTileScale;'];
        TERRAIN_TYPES.forEach((type, iType) => type.textures.forEach((_, iVariant) => {
            const name = `terrainTex_${iType}_${iVariant}`;
            const texture = textures[iType][iVariant];
            texture.anisotropy = 8;
            shader.uniforms[name] = { value: texture };
            uniformDeclarations.push(`uniform sampler2D ${name};`);
        }));

        const weightCode: string[] = [];
        TERRAIN_TYPES.forEach((type, iType) => {
            weightCode.push(
                `float terrainD${iType} = distance( terrainMapColor, ${glslVec3(type.color)} );`);
        });
        // GLSL min takes two arguments only: fold the distances pairwise
        let minExpression = 'terrainD0';
        for (let i = 1; i < TERRAIN_TYPES.length; i++)
            minExpression = `min( ${minExpression}, terrainD${i} )`;
        weightCode.push(`float terrainDMin = ${minExpression};`);
        weightCode.push('vec3 terrainColor = vec3( 0.0 );');
        weightCode.push('float terrainWeightSum = 0.0;');
        TERRAIN_TYPES.forEach((type, iType) => {
            weightCode.push(
                `float terrainW${iType} = clamp( ( terrainDMin + ${BLEND_BAND.toFixed(6)} - terrainD${iType} )`
                + ` / ${BLEND_BAND.toFixed(6)}, 0.0, 1.0 );`);
            // texture samples stay outside any branch: mipmap derivatives of a
            // texture2D call inside a dynamic branch are undefined in WebGL2
            const variantCount = type.textures.length;
            const variantWeights: string[] = [];
            for (let iVariant = 0; iVariant < variantCount; iVariant++) {
                const sample = `texture2D( terrainTex_${iType}_${iVariant}, terrainUv ).rgb`;
                if (variantCount == 1) {
                    variantWeights.push(sample);
                } else {
                    const lowerBound = (iVariant / variantCount).toFixed(4);
                    const upperBound = ((iVariant + 1) / variantCount).toFixed(4);
                    variantWeights.push(
                        `( step( ${lowerBound}, terrainVariant )`
                        + ` * ( 1.0 - step( ${upperBound}, terrainVariant ) ) * ${sample} )`);
                }
            }
            weightCode.push(
                `terrainColor += terrainW${iType} * ( ${variantWeights.join(' + ')} );`);
            weightCode.push(`terrainWeightSum += terrainW${iType};`);
        });
        weightCode.push(
            `vec3 terrainFallback = texture2D( terrainTex_${fallbackIndex[0]}_${fallbackIndex[1]},`
            + ` terrainUv ).rgb;`);
        weightCode.push(
            `diffuseColor.rgb *= terrainWeightSum > 0.0 ? terrainColor / terrainWeightSum : terrainFallback;`);

        shader.vertexShader = shader.vertexShader
            .replace('#include <common>',
                '#include <common>\nvarying vec3 terrainWorldPosition;')
            .replace('#include <begin_vertex>',
                '#include <begin_vertex>\n'
                + 'terrainWorldPosition = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');

        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>',
                `#include <common>\nvarying vec3 terrainWorldPosition;\n`
                + uniformDeclarations.join('\n') + '\n'
                + `float terrainHash( vec3 p ) {\n`
                + `    return fract( sin( dot( p, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );\n}\n`)
            .replace('#include <map_fragment>',
                `vec3 terrainMapColor = texture2D( map, vUv ).rgb;\n`
                + `vec2 terrainUv = vUv * terrainTileScale;\n`
                + `float terrainVariant = terrainHash( floor( terrainWorldPosition`
                + ` / ${VARIANT_CELL_SIZE.toFixed(1)} ) );\n`
                + weightCode.join('\n'));
    };

    return material;
}
