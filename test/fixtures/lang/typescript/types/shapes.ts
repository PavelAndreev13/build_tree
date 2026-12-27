// Geometry contracts shared by the renderer and the editor.

export interface Named {
  readonly name: string;
  title?: string;
}

/** A drawable outline. */
export interface Shape<T = number>
  extends Named, Comparable<Shape<T>> {
  area(): T;
  onChange: (next: Shape<T>) => void;
  (scale: number): Shape<T>;
  [key: string]: unknown;
  move(dx: number): void;
  move(dx: number, dy: number): void;
}

export type Id = string;

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: Error };

/** A position on the canvas. */
type Point = {
  x: number;
  y: number;
};

export enum Color {
  Red,
  Green,
  Blue = 'blue',
}

declare const enum Flags {
  None,
}

export interface Settings {
  theme: Color;
}

export interface Settings {
  origin: Point;
}

export interface Registry {
  size: number;
}

export const Registry: Registry = {
  size: 0,
  reset() {},
};
