/// Keeps a number inside a range.
@propertyWrapper
struct Clamped {
    private var value = 0
    var wrappedValue: Int {
        get { value }
        set { value = min(max(newValue, 0), 100) }
    }
}

@MainActor
@dynamicMemberLookup
public class Player {
    @Clamped var volume: Int
    @Clamped
    private(set) var balance: Int
    static let shared = Player()
    class var defaultName: String { "Player" }
    weak var parent: Player?
    let id: Int
    var speed = 1.0, pitch = 0.5
    var (left, right) = (0, 0)

    /// The title on screen.
    var title: String = "" {
        didSet {
            let changed = title != oldValue
            if changed { redraw() }
        }
    }

    lazy var queue: [Int] = {
        var result: [Int] = []
        func fill() { result.append(1) }
        fill()
        return result
    }()

    var duration: Double {
        get {
            let base = Double(queue.count)
            return base * speed
        }
        set(seconds) { speed = seconds }
    }

    init(id: Int = 0) {
        let start = id
        self.id = start
    }

    convenience init?(name: String) {
        guard let id = Int(name) else { return nil }
        self.init(id: id)
    }

    deinit {
        print("closed")
    }

    subscript(dynamicMember key: String) -> Int {
        get { queue.count }
        set { queue = [newValue] }
    }

    @discardableResult
    public final func play(at index: Int) -> Bool {
        struct Step { let index: Int }
        enum Mode { case once }
        typealias Steps = [Step]
        func run(_ steps: Steps) -> Bool { !steps.isEmpty }
        return run([Step(index: index)])
    }

    private func redraw() {}

    static func reset() {}
}
