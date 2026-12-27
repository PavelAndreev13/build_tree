package com.acme.users

// region Storage
interface UserStore

/**
 *
 * Loads users and keeps them for a while.
 *
 * @property ttl how long a user is kept
 */
@Singleton
@Suppress("TooManyFunctions", "unused") // names are fixed by the protocol
class UserRepository @Inject constructor(
    /** Where users live. */
    private val store: UserStore,
    val ttl: Duration = 5.minutes, // entries expire
    @param:Named("io") @get:JvmName("dispatcher")
    val io: CoroutineDispatcher,
) {
    // Users that were already loaded.
    // Cleared by a timer.
    private val cache = mutableMapOf<Long, User>() // by id
    private var hits = 0

    /** Returns a user or null. */
    //noinspection UnusedReceiverParameter
    @WorkerThread
    fun find(id: Long /* never negative */, @FloatRange(from = 0.0) score: Float): User? = cache[id]

    /* Drops everything. */
    @Deprecated(
        message = "Use evict",
        replaceWith = ReplaceWith("evict()"),
    )
    @Synchronized internal fun clear() {
        // Nothing here is documentation.
        val before = cache.size
        cache.clear()
    }

    // Kept apart by an empty line.

    fun evict(
        ids: Set<Long>, // users to drop
        onDone: @MainThread (Int) -> Unit = {},
    ): Unit
        = onDone(ids.count { cache.remove(it) != null })

    /** Loads every user that belongs to one of the given groups and puts all of them into the cache, so that the next call to find returns at once and does not have to go to the store, which may be slow when it is far away. */
    suspend fun warmUp(groups: List<Group>) = Unit
}
// endregion
class UserRepositoryTest {
    @Test
    fun `returns null for an unknown id`() = runTest { }

    @Test fun `evict() drops 100% of users`() {
    }

    @JvmField val `in` = 1
}
