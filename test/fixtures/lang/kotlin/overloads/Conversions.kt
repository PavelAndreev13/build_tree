package com.acme.convert

interface Converter {
    fun convert(value: Int): String
    fun convert(value: String): Int
}

abstract class TextSource {
    /** Reads everything. */
    abstract fun read(): String
    abstract fun read(limit: Int): String
    open fun read(from: Int, to: Int): String = read(to).substring(from)
}

class Span(val from: Int, val to: Int) {
    constructor(to: Int) : this(0, to)

    constructor(text: String) : this(text.length) {
        require(text.isNotBlank())
    }

    operator fun contains(value: Int): Boolean = value in from..to

    operator fun contains(other: Span): Boolean {
        return other.from in this && other.to in this
    }

    fun shift(by: Int): Span = Span(from + by, to + by)
}

fun Span.shift(by: Long): Span = shift(by.toInt())

object Units {
    val Int.px: Float get() = toFloat()
    val Float.px: Float get() = this
}

fun List<Int>.total(): Int = fold(0) { sum, n -> sum + n }

@JvmName("totalOfLongs")
fun List<Long>.total(): Long = fold(0L) { sum, n -> sum + n }

fun <Source, Target, Key> List<Source>.convertGrouped(
    keySelector: (Source) -> Key,
    transform: suspend (key: Key, value: Source) -> Target,
    onFailure: (Source, Throwable) -> Unit = { _, _ -> },
    limit: Int = 100,
): Map<Key, List<Target>> where Source : Comparable<Source>, Target : Any, Key : Any {
    val limited = take(limit)
    return convertAll(limited, keySelector, transform, onFailure)
}
