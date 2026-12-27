package com.acme.money

/** Shouts. */
fun String.shout(): String = uppercase() + "!"

fun Money.Style.render(money: Money): String = symbol + money.cents

/** An amount in minor units. */
data class Money(val cents: Long) {
    class Style(val symbol: String)

    companion object

    fun negate(): Money = Money(-cents)
}

val Money.isZero: Boolean
    get() = cents == 0L

operator fun Money.plus(other: Money): Money = Money(cents + other.cents)

fun Money.Companion.parse(text: String): Money {
    fun String.digits() = filter(Char::isDigit)
    return Money(text.digits().toLong())
}

fun String?.orDash(): String = this ?: "-"

/** The second element. */
@get:JvmName("secondOf")
val <T> List<T>.second: T
    get() = this[1]

var kotlin.text.StringBuilder.tail: Char
    get() = this[length - 1]
    set(value) {
        setCharAt(length - 1, value)
    }

fun StringBuilder.comma() = append(", ")

fun <K, V : Any> Map.Entry<K, V?>.toPairOrNull(): Pair<K, V>? = value?.let { key to it }

fun (() -> Unit).twice() {
    this()
    this()
}

object Dimensions {
    fun Int.dp(): Float = this * 2f
}
