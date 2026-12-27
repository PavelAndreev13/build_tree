/*
 * Copyright 2026 Acme
 */
@file:JvmName("SessionFixtures")
@file:Suppress("unused")

package com.acme.`in`.session

import com.acme.auth.Role
import com.acme.auth.Role.*
import com.acme.auth.Role.Companion.fromHeader
import com.acme.auth.Token as AuthToken
import com.acme.auth.model.*
import com.acme.config.Defaults.timeout; import com.acme.text.shout
import com.acme.`object`.Key
import java.util.Map.Entry
import kotlin.math.max // the larger of two
import org.mockito.Mockito.`when` as whenever

typealias RoleEntry = Entry<String, Role>

// import com.acme.legacy.Session

fun readerToken(name: String): AuthToken {
    val source = "import com.acme.fake.Token"
    val length = max(name.length, source.length)
    return AuthToken(name.shout(), length, Reader)
}

fun stub(sessions: Sessions, key: Key) {
    whenever(sessions.find(key)).thenReturn(Session(timeout, fromHeader("admin")))
}
