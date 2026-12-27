package com.acme.platform

/** Opens the store of the platform. */
internal expect fun openStore(path: String): Store

expect val platformName: String

expect enum class Abi { ARM64, X64 }

expect object Clock {
    fun now(): Long
}

expect class FileHandle internal constructor(path: String) {
    val size: Long
    var position: Long

    constructor(descriptor: Int)

    fun read(count: Int): ByteArray
    fun close()

    companion object {
        val stdin: FileHandle
    }
}

@OptIn(ExperimentalForeignApi::class)
actual class Mutex actual constructor(name: String) {
    private val handle = createMutex(name)

    actual val isLocked: Boolean get() = isLocked(handle)

    actual fun lock() {
        lockMutex(handle)
    }
}

actual typealias AtomicRef<V> = kotlin.concurrent.AtomicReference<V>

actual fun currentThreadName(): String = threadName() ?: "main"
