precedencegroup PowerPrecedence {
    higherThan: MultiplicationPrecedence
    associativity: right
}

infix operator **: PowerPrecedence
prefix operator √
postfix operator %%

/// Raises a number to a power.
func ** (base: Double, power: Int) -> Double {
    let factors = Array(repeating: base, count: power)
    return factors.reduce(1, *)
}

prefix func √ (value: Double) -> Double { value.squareRoot() }

let epsilon: Double = 1e-9
private(set) var evaluations = 0
var precision = 6
let (low, high) = (0.0, 1.0)
var tolerance: Double { epsilon * Double(precision) }

@freestanding(expression)
public macro stringify<T>(_ value: T) -> (T, String) = #externalMacro(module: "Macros", type: "Stringify")

struct Vector: Equatable {
    var x: Double
    var y: Double

    static func + (lhs: Vector, rhs: Vector) -> Vector {
        Vector(x: lhs.x + rhs.x, y: lhs.y + rhs.y)
    }

    static func * (lhs: Vector, rhs: Double) -> Vector {
        Vector(x: lhs.x * rhs, y: lhs.y * rhs)
    }

    static func * (lhs: Double, rhs: Vector) -> Vector { rhs * lhs }

    static prefix func - (value: Vector) -> Vector { value * -1 }

    #if DEBUG
    /// Prints the vector.
    func dump() {
        print(x, y)
    }
    #endif
}

#if arch(arm64)
typealias Lane = SIMD4<Double>

func laneCount() -> Int { 4 }
#else
typealias Lane = SIMD2<Double>

func laneCount() -> Int {
    2
}
#endif
