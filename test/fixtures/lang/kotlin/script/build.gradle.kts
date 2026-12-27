import org.jetbrains.kotlin.gradle.tasks.KotlinCompile

plugins {
    kotlin("jvm") version "2.0.0"
    application
}

group = "com.acme"

val ktorVersion: String by project

// CI sets this variable.
val isCi = System.getenv("CI") != null
val (major, minor) = "1.4".split(".")
version = "$major.$minor"

dependencies {
    val slf4j = "2.0.9"
    implementation("io.ktor:ktor-server-core:$ktorVersion")
    runtimeOnly("org.slf4j:slf4j-simple:$slf4j")
}

/** Writes the version into a file. */
abstract class VersionTask : DefaultTask() {
    @get:OutputFile
    abstract val output: RegularFileProperty

    @TaskAction
    fun write() {
        output.get().asFile.writeText("1.4")
    }
}

fun Project.gitHash(): String {
    val process = ProcessBuilder("git", "rev-parse", "HEAD").start()
    return process.inputStream.bufferedReader().readText().trim()
}

if (isCi) {
    val marker = file("ci.txt")
    fun mark() = marker.writeText(gitHash())
    mark()
}

val writeVersion = tasks.register<VersionTask>("writeVersion") {
    val target = layout.buildDirectory.file("version.txt")
    output.set(target)
}

tasks.withType<KotlinCompile> {
    dependsOn(writeVersion)
}
