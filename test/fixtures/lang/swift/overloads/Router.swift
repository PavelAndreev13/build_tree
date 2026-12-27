final class Router {
    private var path: [String]

    init() {
        path = []
    }

    init(path: [String]) {
        self.path = path
    }

    func move(to screen: String) {
        path.append(screen)
    }

    func move(by steps: Int) {
        path.removeLast(steps)
    }

    func open(_ screen: String) {
        move(to: screen)
    }

    func value(for key: String) -> String? {
        path.first { $0 == key }
    }

    func value(for key: String) -> Int? {
        path.firstIndex(of: key)
    }

    static func make() -> Router { Router() }

    func make() -> [String] { path }

    subscript(index: Int) -> String { path[index] }

    subscript(name name: String) -> Bool { path.contains(name) }
}

extension Router {
    convenience init(single: String) {
        self.init(path: [single])
    }

    func move(along route: [String]) {
        path += route
    }
}

/// Prints one line.
func log(_ message: String) {
    print(message)
}

func log(_ message: String, level: Int) {
    print(level, message)
}
