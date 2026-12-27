module;

#include <cstddef>

export module geo.shapes;

import std;
import <vector>;
import "legacy/units.h";
import geo.math;
import :detail;
export import geo.core;
export import :point;

namespace geo {

// A closed polygon.
export class Polygon {
public:
    explicit Polygon(std::vector<Point> points);
    double area() const;

private:
    std::vector<Point> points_;
};

export {
    // Number of vertices a polygon may have.
    inline constexpr std::size_t kMaxVertices = 1024;

    double perimeter(const Polygon& polygon);
}

// Module linkage: visible inside geo.shapes only.
double cross(Point a, Point b);

}  // namespace geo
