package com.acme.shapes

/** Anything that has an area. */
sealed interface Shape : Comparable<Shape> {
    val area: Double

    override fun compareTo(other: Shape): Int = area.compareTo(other.area)

    data class Rect(val width: Double, val height: Double) : Shape {
        override val area: Double get() = width * height
    }

    data object Empty : Shape {
        override val area = 0.0
    }
}

fun interface Canvas {
    fun line(from: Double, to: Double)
}

abstract class Figure(protected val name: String) {
    abstract fun draw(canvas: Canvas)

    inner class Label(val text: String)

    companion object {
        const val MAX_LABELS = 8
    }
}

class Group<T>(
    private val items: List<T>,
    name: String = "group",
) : Figure(name), (Int) -> T, Iterable<T> by items where T : Shape, T : Any {
    override fun draw(canvas: Canvas) {
        class Cursor(val at: Double)
        items.forEach { canvas.line(Cursor(0.0).at, it.area) }
    }

    override fun invoke(index: Int): T = items[index]

    companion object Loader : kotlin.properties.ReadOnlyProperty<Any?, String> {
        override fun getValue(thisRef: Any?, property: kotlin.reflect.KProperty<*>) = property.name
    }
}

/** Length units. */
enum class Scale(val factor: Double) : Named {
    MILLI(0.001), CENTI(0.01),

    /** The base unit. */
    METER(1.0) {
        override val title: String get() = "m"
        fun isBase() = true
    };

    override val title: String get() = name.lowercase()
}

interface Named { val title: String }

@Target(AnnotationTarget.CLASS)
annotation class Drawn(val tool: String = "pen")

@JvmInline
value class Meters(val value: Double)

object Origin : Figure("origin") {
    override fun draw(canvas: Canvas) = canvas.line(0.0, 0.0)
}

typealias Measure<S> = (S) -> Double
