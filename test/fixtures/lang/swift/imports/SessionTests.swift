// Copyright 2026 Example. All rights reserved.

import Foundation
import os.log
import struct Foundation.URL
import class Dispatch.DispatchQueue; import func Darwin.C.fputs
@testable import SessionKit
@_exported import SharedModels
@preconcurrency import LegacyNetworking
public import Metrics
@_spi(Testing) import SessionStorage

#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

@objc(SKSessionTests)
final class SessionTests: NSObject {
    let session = Session(url: URL(string: "https://example.com")!)

    @MainActor @objc(refreshWithCompletion:)
    func testRefresh() async throws {
        try await session.refresh()
        fputs("done\n", stderr)
    }
}

@objc protocol SessionObserver {
    @objc optional func sessionDidEnd()
}
