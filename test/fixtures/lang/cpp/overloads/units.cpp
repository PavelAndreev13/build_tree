#include "units.hpp"

#include <cmath>
#include <ctime>

namespace units {

double round_to(double value, int digits = 2);

/// Rounds to the given number of decimal digits.
double round_to(double value, int digits) {
    const double factor = std::pow(10.0, digits);
    return std::round(value * factor) / factor;
}

int area(int side) { return side * side; }
int area(int width, int height) { return width * height; }

struct Length {
    double meters = 0;
    double& at(int) { return meters; }
    const double& at(int) const { return meters; }
};

Length operator+(Length a, Length b) { return {a.meters + b.meters}; }
Length operator-(Length a, Length b) { return {a.meters - b.meters}; }
Length operator-(Length a) { return {-a.meters}; }
bool operator==(const Length& a, const Length& b) { return a.meters == b.meters; }
Length operator""_km(long double value) { return {double(value) * 1000}; }

#ifdef _WIN32
using Handle = void*;

/// Measures time with the system counter.
struct Timer {
    long long start;
    void stop();
};
#else
using Handle = int;

struct Timer {
    timespec start;
    void stop();
};
#endif

#if defined(__APPLE__)
long ticks() { return static_cast<long>(clock()); }
#else
long ticks() { return static_cast<long>(time(nullptr)); }
#endif

std::vector<std::pair<std::string, double>> convert_measurements(
    const std::vector<std::pair<std::string, double>>& measurements,
    const std::map<std::string, double>& factors_by_unit_name,
    const std::string& fallback_unit_name,
    bool skip_unknown_units) {
    if (skip_unknown_units && factors_by_unit_name.empty()) return {};
    return measurements;
}

}  // namespace units
