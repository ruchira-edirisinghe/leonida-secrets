// Map units (0..1024, x east, y south; 1 unit = 32 in-game metres) -> three.js world (x east, z south, y up),
// centred on Leonida. The ground (map tiles) lies at y = 0.
export const CX = 400;
export const CY = 488;
/** Pins sit just above the ground so their anchor point is the real spot from any camera angle. */
export const PIN_Y = 0.05;

export const toWorldX = (x: number) => x - CX;
export const toWorldZ = (y: number) => y - CY;
/** For THREE.Shape: shape y is -z so that rotateX(-PI/2) lays it flat with the right orientation. */
export const toShape = (x: number, y: number): [number, number] => [x - CX, -(y - CY)];
/** Height the pins float at. */
export const PIN_H = 2.7;
