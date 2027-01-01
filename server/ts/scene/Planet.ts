import Canvas from 'canvas'
import fs from 'fs'
import { dirname } from 'path';
import { DEBUG } from '../Debug.js';
import { DEFAULT_PLANET_RADIUS, PLANET_GRAVITY } from '#shared/Physics.js';

export type AltitudeMap = { width: number; height: number; data: number[]; };

// planet radius
const DEBUG_RADIUS = 100;
const RELEASE_RADIUS = DEFAULT_PLANET_RADIUS;
// altitude range as a fraction of the planet radius
const ALTITUDE_RATIO = .025;

export class Planet {
    radius = DEBUG ? DEBUG_RADIUS : RELEASE_RADIUS;
    seaLevel = 0;
    minAltitude = -ALTITUDE_RATIO * this.radius;
    maxAltitude = ALTITUDE_RATIO * this.radius;
    gravity = PLANET_GRAVITY;
    altitudeMap: AltitudeMap = { width: 0, height: 0, data: [] };

    constructor() {
        // altitude
        const planet = this;
        const serverDirName = dirname(process.argv[1]);
        const altitudeFile = DEBUG ? 'altitude_debug.png' : 'altitude.png';
        fs.readFile(serverDirName + '/../img/' + altitudeFile, (err, data) => {
            if (err) throw err;
            const img = new Canvas.Image;
            img.src = data;
            planet.setAltitudeMap(img);
            console.info('Altitude map loaded');
        });
    }

    setAltitudeMap(img: Canvas.Image | Canvas.Canvas) {
        const canvas = Canvas.createCanvas(img.width, img.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        this.altitudeMap.width = img.width;
        this.altitudeMap.height = img.height;

        // copy only red channel of img into altitudeMap
        const imgData = ctx.getImageData(0, 0, img.width, img.height).data;
        this.altitudeMap.data = [];
        for (let i = 0; i < imgData.length / 4; i++) {
            this.altitudeMap.data[i] = imgData[4 * i];
        }
    }
}