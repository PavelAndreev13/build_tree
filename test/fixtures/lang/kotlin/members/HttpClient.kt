package com.acme.http

const val DEFAULT_PORT = 443
private val defaultHost: String = "localhost"
var requestCount: Int = 0
    private set

class HttpClient @Inject internal constructor(
    @Named("base") val baseUrl: String,
    private val engine: Engine = CioEngine(),
    internal var retries: Int = 3, vararg labels: String,
) : Closeable {
    val tags: List<String> = labels.toList()
    lateinit var cookies: CookieJar
        private set

    val isSecure: Boolean
        get() = baseUrl.startsWith("https")

    var timeout: Long = 30_000
        set(value) {
            val checked = maxOf(value, 1)
            field = checked
        }

    private val parser by lazy {
        class Local(val depth: Int)
        Parser(Local(2).depth)
    }

    val listener = object : Listener {
        override fun onClose() { requestCount-- }
    }

    init {
        val started = System.nanoTime()
        engine.warmUp(started)
    }

    constructor(port: Int) : this("https://$defaultHost:$port") {
        retries = 0
    }

    suspend operator fun get(path: String): Response {
        fun url() = baseUrl + path
        val attempt: (Int) -> Response = { n -> engine.call(url(), n) }
        return attempt(retries)
    }

    private inline fun <reified T> decode(body: String): T =
        parser.parse(body, T::class)

    external fun nativeVersion(): Int

    infix fun through(proxy: Proxy): HttpClient = HttpClient(baseUrl, ProxyEngine(engine, proxy))

    /** Escapes a path segment. */
    protected fun String.escaped(): String = replace(" ", "%20")

    override fun close() = engine.close()

    companion object {
        const val AGENT = "acme"

        @JvmStatic fun local(): HttpClient = HttpClient(DEFAULT_PORT)
    }
}

class Pool(size: Int) {
    private val clients = List(size) { HttpClient.local() }

    protected constructor() : this(4)
}

class Endpoint {
    constructor(path: String) {
        register(path)
    }
}
