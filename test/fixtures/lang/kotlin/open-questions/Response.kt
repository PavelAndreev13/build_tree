package com.acme.wire

class Response(
    @get:JvmName("code") val code: Int,
    @get:JvmName("message") val message: String = "OK",
) {
    @JvmName("-deprecated_code")
    fun code(): Int = code

    @JvmName("-deprecated_message")
    fun message(): String = message
}

interface Logger {
    /** Writes one line. */
    fun log(text: String)

    fun log(text: String, cause: Throwable) {
        log("$text: ${cause.message}")
    }
}

interface Job {
    fun cancel()
}

/** Makes a job that belongs to the given one. */
fun Job(parent: Job? = null): Job = ChildJob(parent)

class ChartView : View, Refreshable {
    constructor(context: Context) : super(context)
}

expect class WireException(message: String) : Exception

fun Color.Companion.parse(text: String): Color = Color(text.toInt(16))

fun Shade.Companion.parse(text: String): Shade = Shade(text.toFloat())

inline fun <T : Any> T.applyIf(condition: Boolean, block: T.() -> Unit): T {
    if (condition) block()
    return this
}
