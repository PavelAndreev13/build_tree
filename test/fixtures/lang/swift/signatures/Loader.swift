// MARK: - Loader

struct Loader<Key,   Value>
    where Key: Hashable,
          Value: Sendable
{
    /**
     * Fallback used when nothing is found.
     *
     * Never stored.
     */
    var fallback: Value? = nil
    var retries: Int; var delay: Double = 0.5;
    var size = 0 // bytes
    var limit = 100

    /** Loads one value. */
    @available(macOS 13, *)
    @discardableResult
    func load(
        _ key: Key, // the key to look up
        /* seconds */
        timeout: Double = 1.5,
        transform: @escaping @Sendable (Value) -> Value
    ) async throws -> Value?
        where Value: Equatable {
        return fallback.map(transform)
    }

    // Plain comments count too.
    // Only the first line is kept.
    @inlinable public
    func clear(_ keys: Key...) -> [Key: Value] { [:] }

    /// Detached from the declaration below.

    func isEmpty() -> Bool { true }

    ///
    /// Builds a request from its parts.
    /// - Parameter host: The server name.
    static func makeRequest(host: String, path: String, query: [String: String], headers: [String: String], body: [UInt8]?, timeout: Double, retries: Int, allowsCellular: Bool, allowsCache: Bool, priority: Int, identifier: String, cookies: [String: String]) -> String {
        host + path
    }

    func makePair<First, Second>(
        first: First,
        second: Second
    ) -> (First, Second) where First: Sendable, Second: Sendable { (first, second) }
}

struct Panel<Content> {
    let content: Content

    init(
        title: String,
        @PanelBuilder content: () -> Content
    ) { self.content = content() }
}

@resultBuilder
enum PanelBuilder {
    static func buildBlock<Part>(_ part: Part) -> Part { part }
}
