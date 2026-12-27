#include "shapes.hpp"

namespace geo {

// Twice the value.
double scale(double value);

double scale(double value) {
    return value * 2;
}

class Shape {
    int width_ = 0;
    int height_ = 0;

public:
    void resize(int side);
    void resize(int width, int height);
};

void Shape::resize(int side) {
    resize(side, side);
}

void Shape::resize(int width, int height) {
    width_ = width;
    height_ = height;
}

class Circle {
    double radius_;

public:
    Circle() : radius_(1) {}
    explicit Circle(double radius);

    friend bool operator==(const Circle& a, const Circle& b) {
        return a.radius_ == b.radius_;
    }
    friend void swap(Circle& a, Circle& b) {
        std::swap(a.radius_, b.radius_);
    }
};

void Grid::Cell::clear() {
    value = 0;
}

namespace metric {
double unit() { return 1.0; }
}

namespace imperial {
double unit() { return 0.3048; }
}

}  // namespace geo

void geo::reset() {}
