/*
 * Copyright 2025 Acme.
 */
package com.acme.geometry;

import java.io.Serializable;
import java.util.AbstractMap;

/**
 * A closed set of plane shapes.
 *
 * @param <U> unit of length
 */
public sealed interface Shape<U extends Comparable<U>> extends Serializable, Comparable<Shape<U>>
    permits Shape.Circle, Shape.Empty, Polygon {

  int MAX_POINTS = 1_000;

  double area();

  /** Area after scaling every side. */
  default double scaledArea(double factor) {
    return area() * factor * factor;
  }

  static <T extends Comparable<T>> Shape<T> nothing() {
    return new Empty<>();
  }

  private double rounded() { return Math.rint(area()); }

  @Override
  default int compareTo(Shape<U> other) {
    return Double.compare(rounded(), other.area());
  }

  /** Round shape. */
  record Circle<U extends Comparable<U>>(double radius, U unit) implements Shape<U> {
    static final double TAU = 2 * Math.PI;

    public Circle {
      if (radius < 0) throw new IllegalArgumentException("radius");
    }

    @Override
    public double area() { return TAU * radius * radius / 2; }
  }

  final class Empty<U extends Comparable<U>> implements Shape<U> {
    @Override public double area() { return 0; }
  }
}

record Origin() {}

abstract non-sealed class Polygon<U extends Comparable<U>>
    extends java.util.AbstractList<Polygon.Vertex>
    implements Shape<U>, Cloneable {

  enum Winding { CLOCKWISE, COUNTER_CLOCKWISE }

  interface Visitor<R> extends AutoCloseable {
    R visit(Vertex vertex);
  }

  static class Vertex {
    double x;

    class Handle {
      boolean visible;
    }
  }

  private static final class Side extends AbstractMap.SimpleEntry<Integer, Integer> {
    Side(int from, int to) {
      super(from, to);
    }
  }
}
