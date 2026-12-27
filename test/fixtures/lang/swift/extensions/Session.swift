protocol Describable {
    var summary: String { get }
}

/// A signed-in user.
struct Session {
    let user: String

    struct Token {
        let value: String
    }
}

// Two sessions are equal when the user is the same.
extension Session: Equatable {
    static func == (lhs: Session, rhs: Session) -> Bool {
        lhs.user == rhs.user
    }
}

@available(macOS 13, *)
extension Session: Describable, Swift.Hashable {
    enum Scope { case read }

    var summary: String { user }

    func hash(into hasher: inout Hasher) {
        hasher.combine(user)
    }
}

extension Session.Token: Describable {
    var summary: String { value }
}

/// Helpers for user names.
extension String {
    var isBlank: Bool { allSatisfy(\.isWhitespace) }
}

private extension String {
    func quoted() -> String { "\"\(self)\"" }
}

extension Array: Describable where Element == String {
    var summary: String { joined(separator: ", ") }
}

extension Int {}
