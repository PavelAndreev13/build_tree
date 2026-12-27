/// State of one request.
enum Status {
    case idle
    case queued, running(progress: Double), paused(reason: String?)
    /// The request ended with an error.
    case failed(
        code: Int,
        message: String
    )
    @available(*, deprecated)
    case cancelled

    var isFinal: Bool {
        switch self {
        case .failed, .cancelled:
            let answer = true
            return answer
        case .idle, .queued, .running, .paused:
            return false
        }
    }
}

enum HTTPCode: Int, CaseIterable {
    case ok = 200
    case notFound = 404, gone = 410

    static let fallback = HTTPCode.ok
}

indirect enum Expression {
    case number(Double)
    case sum(Expression, Expression)
}

enum Tree<Element> {
    case leaf(Element)
    indirect case branch(Tree, Tree)
}

public enum Theme: String {
    case light
    case `default`

    enum Accent { case blue, red }

    init?(index: Int) {
        guard index == 0 else { return nil }
        self = .light
    }
}

enum Constants {
    static let retries = 3
}
