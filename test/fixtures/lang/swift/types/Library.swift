/// A place that keeps loaded items.
public protocol Store: AnyObject, Sendable {
    associatedtype Item: Hashable
    associatedtype Failure: Error = Never

    typealias Completion = (Result<Item, Failure>) -> Void

    func insert(_ item: Item, then completion: Completion?)
}

open class BaseStore<Item: Hashable> {
    fileprivate var items: Set<Item> = []

    public init() {}
}

public final class MemoryStore<Item: Hashable>: BaseStore<Item>, Store, @unchecked Sendable {
    public typealias Failure = Never

    public func insert(_ item: Item, then completion: Completion?) {
        items.insert(item)
        completion?(.success(item))
    }
}

struct Page: Swift.Hashable {
    struct Size {
        enum Unit {
            case point
        }

        let unit: Unit
    }

    class Layout {}

    let number: Int
}

struct Token: Codable & Sendable {
    let value: String
}

/// Counts downloads.
actor DownloadCounter: CustomStringConvertible {
    private var total = 0

    nonisolated var description: String { "DownloadCounter" }

    func add(_ amount: Int) {
        total += amount
    }
}

typealias Pair<T> = (first: T, second: T)

struct Marker {}
