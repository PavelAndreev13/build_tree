import type { Theme } from './theme';

declare const VERSION: string;

declare module 'legacy-lib' {
  export function init(): void;
}

declare global {
  interface Window {
    appVersion: string;
  }
}

/** Geometry helpers. */
export namespace Geometry {
  export const ORIGIN = { x: 0, y: 0 };

  // Distance from the origin.
  export function length(x: number, y: number): number {
    const square = x * x + y * y;
    return Math.sqrt(square);
  }

  export namespace Units {
    export const toRadians = (deg: number) => (deg * Math.PI) / 180;
    export type Angle = number;
  }
}

export namespace Geometry {
  export class Circle {
    radius = 0;
  }
}

module Legacy {
  let counter = 0;
}

export const Polygon = class extends mixin(Base) {
  sides = 4;
};

const registry = new Map<string, Theme>();

export default registry;
