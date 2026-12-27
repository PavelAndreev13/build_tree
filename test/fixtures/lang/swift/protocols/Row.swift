/// Something that can be shown as one row of a list.
public protocol Row: CustomStringConvertible {
    var title: String { get }
    var isSelected: Bool { get set }
    static var height: Int { get }

    init(title: String)

    /// Stops the work started by the row.
    func cancel()
    func render(width: Int) -> String
    mutating func toggle()
    func load(id: Int) async throws -> Self
    func load(name: String) async throws -> Self
    subscript(column: Int) -> String { get }
}

extension Row {
    public var title: String { "Untitled" }

    func cancel() {}

    /// Cuts the title to the given width.
    public func render(width: Int) -> String {
        let cut = title.prefix(width)
        return String(cut)
    }

    var isWide: Bool { Self.height > 44 }
}

protocol RowDelegate: AnyObject {
    func rowDidAppear()
}
