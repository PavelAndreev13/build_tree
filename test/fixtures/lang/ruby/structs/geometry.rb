module Geometry
  # A point on the plane.
  Point = Struct.new(:x, :y) do
    include Comparable

    # Distance to the origin.
    def norm
      Math.sqrt(x**2 + y**2)
    end

    def self.origin
      new(0, 0)
    end
  end

  Size = Struct.new(:width, :height, keyword_init: true)
  Span = Data.define(:from, :to)

  Error = Class.new(StandardError)
  ParseError = Class.new(Geometry::Error) do
    def line
      message[/\d+/].to_i
    end
  end

  Angles = Module.new do
    def degrees(radians)
      radians * 180 / Math::PI
    end
  end

  class Unbounded < Error; end

  class Rect < Struct.new(:corner, :size)
    def area
      size.width * size.height
    end
  end

  class CreateShapes < ActiveRecord::Migration[7.1]
    def change
      create_table :shapes
    end
  end

  class PointProxy < DelegateClass(Point)
  end

  module Marker; end

  module Units
    refine Numeric do
      def meters
        self * 1.0
      end
    end
  end

  module Functions
    module_function

    # Limits a value to a range.
    def clamp(value, low, high)
      [[value, low].max, high].min
    end
  end

  UNIT = Point.new(1, 0)
  ROUND = ->(value) { value.round }
  private_constant :UNIT
end
