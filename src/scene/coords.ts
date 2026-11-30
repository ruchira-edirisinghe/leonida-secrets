// Open GTA 6 Map units (0..1024, x east, y south) -> three.js world (x east, z south, y up), centred on Leonida.
export const CX = 400;
export const CY = 488;
export const LAND_H = 0.5;
export const PIN_H = LAND_H + 2.2;

export const toWorldX = (x: number) => x - CX;
export const toWorldZ = (y: number) => y - CY;
/** For THREE.Shape: shape y is -z so that rotateX(-PI/2) lays it flat with the right orientation. */
export const toShape = (x: number, y: number): [number, number] => [x - CX, -(y - CY)];
