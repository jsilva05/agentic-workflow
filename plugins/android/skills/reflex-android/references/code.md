# Reflex Android templates

One Gradle build in `android/` with three modules: `:core` (Kotlin/JVM), `:cli` (Kotlin/JVM application) and `:app` (Android, Compose). Core and the CLI build with a JDK alone; only `:app` needs the Android SDK. The example screen is `Counter`. Versions are examples: use the latest stable ones (Renovate keeps them current).

## `android/gradle/libs.versions.toml`

```toml
[versions]
kotlin = "2.5.0"
coroutines = "1.11.0"
serialization = "1.13.0"

[libraries]
coroutines-core = { module = "org.jetbrains.kotlinx:kotlinx-coroutines-core", version.ref = "coroutines" }
coroutines-test = { module = "org.jetbrains.kotlinx:kotlinx-coroutines-test", version.ref = "coroutines" }
serialization-json = { module = "org.jetbrains.kotlinx:kotlinx-serialization-json", version.ref = "serialization" }

[plugins]
kotlin-jvm = { id = "org.jetbrains.kotlin.jvm", version.ref = "kotlin" }
kotlin-serialization = { id = "org.jetbrains.kotlin.plugin.serialization", version.ref = "kotlin" }
```

## `android/settings.gradle.kts` and `android/build.gradle.kts`

```kotlin
rootProject.name = "app"

pluginManagement { repositories { gradlePluginPortal(); google(); mavenCentral() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }

include(":core", ":cli")
// include(":app")  // the Android app; needs the Android SDK (Android Studio)
```

```kotlin
plugins {
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}
```

## `android/core/build.gradle.kts`

```kotlin
// Core is a plain JVM module: no android.* anywhere, so it builds and runs without the Android SDK.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

kotlin { jvmToolchain(21) }

dependencies {
    api(libs.coroutines.core)
    api(libs.serialization.json)
    testImplementation(kotlin("test"))
    testImplementation(libs.coroutines.test)
}
```

## `android/core/src/main/kotlin/core/reflex/ViewModel.kt`

```kotlin
package core.reflex

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch

sealed interface Wrapped<out A, out M> {
    data class ViewAction<A>(val action: A) : Wrapped<A, Nothing>
    data class Message<M>(val message: M) : Wrapped<Nothing, M>
}

/** Effects run outside update and send messages back: the only place services are called. */
typealias Effect<A, M> = suspend (send: (Wrapped<A, M>) -> Unit) -> Unit

/**
 * The base every ViewModel extends. State changes only in update; views and the CLI read
 * state and call send. The host passes the scope effects run in (the app's main scope, or the CLI's).
 */
abstract class ViewModel<S, A, M>(initial: S, private val scope: CoroutineScope) {
    private val current = MutableStateFlow(initial)
    val state: StateFlow<S> = current
    private val running = mutableSetOf<Job>()

    fun send(action: A) = dispatch(Wrapped.ViewAction(action))

    protected abstract fun update(state: S, message: Wrapped<A, M>): Pair<S, List<Effect<A, M>>>

    private fun dispatch(message: Wrapped<A, M>) {
        val (next, effects) = update(current.value, message)
        current.value = next
        for (effect in effects) {
            val job = scope.launch { effect { dispatch(it) } }
            running += job
            job.invokeOnCompletion { running -= job }
        }
    }

    /** Returns when no effect is running (the CLI's `settle`). */
    suspend fun settled() {
        while (running.isNotEmpty()) running.toList().joinAll()
    }
}
```

## `android/core/src/main/kotlin/core/reflex/Node.kt`

```kotlin
package core.reflex

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

class NodeAction(val name: String, val input: JsonObject? = null, val run: (JsonElement?) -> Unit)

/** How a ViewModel looks from outside. The app never calls this; the CLI and journeys do. */
interface IntrospectionNode {
    val name: String
    fun state(): JsonElement
    fun actions(): List<NodeAction>
    fun child(): IntrospectionNode? = null
    fun lends(): List<NodeAction> = emptyList()
    suspend fun settled()
}

/** Nulls are written, never dropped, so every platform produces the same JSON. */
val ReflexJson = Json { explicitNulls = true; encodeDefaults = true; ignoreUnknownKeys = false }
```

## A screen: `android/core/src/main/kotlin/core/screens/counter/CounterViewModel.kt`

```kotlin
package core.screens.counter

import core.reflex.Effect
import core.reflex.ViewModel
import core.reflex.Wrapped
import core.services.CounterStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.Serializable

@Serializable
data class CounterState(val count: Int, val canDecrement: Boolean, val saving: Boolean, val error: String?) {
    companion object {
        fun at(count: Int) = CounterState(count, canDecrement = count > 0, saving = false, error = null)
    }

    /** A new count and what derives from it. Only that: a save in flight keeps `saving` until it answers. */
    fun counted(count: Int) = copy(count = count, canDecrement = count > 0, error = null)
}

sealed interface CounterAction {
    data object Increment : CounterAction
    data object Decrement : CounterAction
    data class SetCount(val count: Int) : CounterAction
    data object Save : CounterAction
}

sealed interface CounterMessage {
    data object Saved : CounterMessage
    data class SaveFailed(val reason: String) : CounterMessage
}

class CounterViewModel(private val store: CounterStore, scope: CoroutineScope, initial: Int = 0) :
    ViewModel<CounterState, CounterAction, CounterMessage>(CounterState.at(initial), scope) {

    override fun update(state: CounterState, message: Wrapped<CounterAction, CounterMessage>): Pair<CounterState, List<Effect<CounterAction, CounterMessage>>> =
        when (message) {
            is Wrapped.ViewAction -> when (val a = message.action) {
                CounterAction.Increment -> state.counted(state.count + 1) to emptyList()
                CounterAction.Decrement -> (if (state.canDecrement) state.counted(state.count - 1) else state) to emptyList()
                is CounterAction.SetCount ->
                    (if (a.count < 0) state.copy(error = "Count can't be negative") else state.counted(a.count)) to emptyList()
                CounterAction.Save -> {
                    val count = state.count
                    state.copy(saving = true, error = null) to listOf<Effect<CounterAction, CounterMessage>> { send ->
                        try {
                            store.save(count)
                            send(Wrapped.Message(CounterMessage.Saved))
                        } catch (e: Exception) {
                            send(Wrapped.Message(CounterMessage.SaveFailed(e.message ?: "unknown")))
                        }
                    }
                }
            }
            is Wrapped.Message -> when (message.message) {
                CounterMessage.Saved -> state.copy(saving = false) to emptyList()
                is CounterMessage.SaveFailed -> state.copy(saving = false, error = "Couldn't save. Try again.") to emptyList()
            }
        }
}
```

## Its node: `android/core/src/main/kotlin/core/screens/counter/CounterNode.kt`

```kotlin
package core.screens.counter

import core.reflex.IntrospectionNode
import core.reflex.NodeAction
import core.reflex.ReflexJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import kotlinx.serialization.json.add

/** Every action, always, no conditionals: whether Decrement does anything is the ViewModel's call. */
class CounterNode(private val vm: CounterViewModel) : IntrospectionNode {
    @Serializable private data class SetCountInput(val count: Int)

    override val name = "Counter"
    override fun state() = ReflexJson.encodeToJsonElement(vm.state.value)
    override fun actions() = listOf(
        NodeAction("Increment") { vm.send(CounterAction.Increment) },
        NodeAction("Decrement") { vm.send(CounterAction.Decrement) },
        NodeAction("SetCount", input = buildJsonObject {
            put("type", "object")
            putJsonObject("properties") { putJsonObject("count") { put("type", "integer") } }
            putJsonArray("required") { add("count") }
        }) { input ->
            vm.send(CounterAction.SetCount(ReflexJson.decodeFromJsonElement(SetCountInput.serializer(), input ?: buildJsonObject {}).count))
        },
        NodeAction("Save") { vm.send(CounterAction.Save) },
    )
    override suspend fun settled() = vm.settled()
}

val CounterViewModel.node get() = CounterNode(this)
```

## Services: `android/core/src/main/kotlin/core/services/`

```kotlin
// CounterStore.kt: an app service, behind an interface
package core.services

interface CounterStore {
    suspend fun save(count: Int)
}
```

```kotlin
// HttpClient.kt: the only way Core reaches the network
package core.services

class HttpResponse(val status: Int, val body: String)

interface HttpClient {
    suspend fun request(method: String, path: String, body: String? = null): HttpResponse
}
```

```kotlin
// HttpCounterStore.kt: real code over HttpClient, so the CLI only swaps HttpClient
package core.services

class HttpCounterStore(private val http: HttpClient) : CounterStore {
    override suspend fun save(count: Int) {
        val res = http.request("PUT", "/counter", """{"count":$count}""")
        if (res.status >= 400) error("save failed: ${res.status}")
    }
}
```

## Navigation and the root: `android/core/src/main/kotlin/core/reflex/Stack.kt`, `android/core/src/main/kotlin/core/AppRoot.kt`

```kotlin
package core.reflex

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** A stack navigator: its state is the list of routes; the top one is focused. */
class Stack(first: IntrospectionNode) {
    var routes: List<IntrospectionNode> = listOf(first)
        private set

    fun push(node: IntrospectionNode) { routes = routes + node }
    fun pop() { if (routes.size > 1) routes = routes.dropLast(1) }

    val node: IntrospectionNode get() = object : IntrospectionNode {
        override val name = "Stack"
        override fun state() = JsonObject(mapOf("routes" to JsonArray(routes.map { JsonPrimitive(it.name) })))
        override fun actions() = emptyList<NodeAction>()
        override fun lends() = listOf(NodeAction("GoBack") { pop() })
        override fun child() = routes.last()
        override suspend fun settled() = routes.last().settled()
    }
}
```

```kotlin
package core

import core.reflex.IntrospectionNode
import core.reflex.NodeAction
import core.reflex.Stack
import core.screens.counter.CounterViewModel
import core.screens.counter.node
import core.services.HttpClient
import core.services.HttpCounterStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.json.JsonObject

/** Owns the services and the navigation. The Android app and the CLI are hosts that construct it. */
class AppRoot(http: HttpClient, scope: CoroutineScope) {
    val stack = Stack(CounterViewModel(HttpCounterStore(http), scope).node)

    val node: IntrospectionNode get() = object : IntrospectionNode {
        override val name = "App"
        override fun state() = JsonObject(emptyMap())
        override fun actions() = emptyList<NodeAction>()
        override fun child() = stack.node
        override suspend fun settled() = stack.node.settled()
    }
}
```

## The CLI: `android/cli/build.gradle.kts` and `android/cli/src/main/kotlin/cli/Main.kt`

```kotlin
plugins {
    alias(libs.plugins.kotlin.jvm)
    application
}

kotlin { jvmToolchain(21) }

dependencies { implementation(project(":core")) }

application {
    mainClass = "cli.MainKt"
    applicationName = "cli"
}
```

```kotlin
package cli

import core.AppRoot
import core.reflex.IntrospectionNode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import java.io.File
import java.util.concurrent.Executors

/** One thread for the app, like a UI thread; stdin is read on another so effects run while we wait. */
private val appThread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()

fun main(args: Array<String>) = runBlocking {
    val fixturePath = args.indexOf("--fixtures").takeIf { it >= 0 }?.let { args[it + 1] }
    val http = FixtureHttp(fixturePath?.let { File(it).readText() })
    // `restart` builds a new root on the same fixture services: stored data survives, like a relaunch.
    val session = withContext(appThread) { Session(http) { AppRoot(http, CoroutineScope(SupervisorJob() + appThread)) } }
    while (true) {
        val line = withContext(Dispatchers.IO) { readlnOrNull() } ?: break
        if (line.isBlank()) continue
        if (!withContext(appThread) { session.handle(line.trim()) }) break
    }
    appThread.close()
}

private class Session(val http: FixtureHttp, val launch: () -> AppRoot) {
    var root = launch()
    fun out(obj: JsonElement) = println(Json.encodeToString(JsonElement.serializer(), obj))
    fun obj(vararg pairs: Pair<String, JsonElement>) = JsonObject(mapOf(*pairs))
    fun str(s: String) = JsonPrimitive(s)
    fun err(code: String, message: String, vararg extra: Pair<String, JsonElement>) =
        out(obj("ok" to JsonPrimitive(false), "error" to obj("code" to str(code), "message" to str(message), *extra)))

    fun view(n: IntrospectionNode) = obj(
        "name" to str(n.name),
        "state" to n.state(),
        "actions" to JsonArray(n.actions().map { a -> a.input?.let { obj("name" to str(a.name), "input" to it) } ?: obj("name" to str(a.name)) }),
    )

    fun tree(n: IntrospectionNode): JsonObject = n.child()?.let { JsonObject(view(n) + ("child" to tree(it))) } ?: view(n)

    fun focus(): Pair<List<IntrospectionNode>, List<Pair<core.reflex.NodeAction, String>>> {
        val path = generateSequence(root.node) { it.child() }.toList()
        return path to path.dropLast(1).flatMap { p -> p.lends().map { it to p.name } }
    }

    fun respond() {
        http.takeBlocked()?.let { return err("network_blocked", it) }
        val (path, lent) = focus()
        out(obj(
            "ok" to JsonPrimitive(true),
            "path" to JsonArray(path.map { str(it.name) }),
            "node" to view(path.last()),
            "lent" to JsonArray(lent.map { obj("name" to str(it.first.name), "from" to str(it.second)) }),
        ))
    }

    /** Returns false to end the session. */
    suspend fun handle(line: String): Boolean {
        val parts = line.split(" ", limit = 3)
        when (parts[0]) {
            "ls" -> respond()
            "tree" -> out(obj("ok" to JsonPrimitive(true), "tree" to tree(root.node)))
            "settle" -> { root.node.settled(); respond() }
            "restart" -> { root = launch(); respond() }
            "quit" -> return false
            "do" -> {
                val (path, lent) = focus()
                val all = path.last().actions() + lent.map { it.first }
                val action = all.firstOrNull { it.name == parts.getOrNull(1) }
                if (action == null) {
                    err("unknown_action", "${parts.getOrNull(1)} is not available on ${path.last().name}", "available" to JsonArray(all.map { str(it.name) }))
                } else {
                    try {
                        // No yield before answering: the response shows the state right after update,
                        // before any effect runs, the same on every platform.
                        action.run(parts.getOrNull(2)?.let { Json.parseToJsonElement(it) })
                        respond()
                    } catch (e: Exception) {
                        err("invalid_input", e.message ?: e.toString())
                    }
                }
            }
            else -> err("unknown_command", "Unknown command: ${parts[0]}")
        }
        return true
    }
}
```

## Fixture HTTP: `android/cli/src/main/kotlin/cli/FixtureHttp.kt`

```kotlin
package cli

import core.services.HttpClient
import core.services.HttpResponse
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Answers from the fixture file, in order; anything unmatched is a blocked network call. */
class FixtureHttp(fixture: String?) : HttpClient {
    private val canned = ((fixture?.takeIf { it.isNotBlank() }?.let { Json.parseToJsonElement(it).jsonObject["http"] } as? JsonArray) ?: JsonArray(emptyList()))
        .map { it.jsonObject }.toMutableList()
    private var blocked: String? = null

    override suspend fun request(method: String, path: String, body: String?): HttpResponse {
        val i = canned.indexOfFirst { it["method"]?.jsonPrimitive?.content == method && it["path"]?.jsonPrimitive?.content == path }
        if (i < 0) {
            blocked = "$method $path"
            error("network blocked: $method $path")
        }
        val c: JsonObject = canned.removeAt(i)
        return HttpResponse(c["status"]?.jsonPrimitive?.int ?: 200, c["body"]?.toString() ?: "{}")
    }

    fun takeBlocked(): String? = blocked.also { blocked = null }
}
```

## Compose: `android/app/src/main/kotlin/app/screens/CounterScreen.kt`

```kotlin
package app.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import core.screens.counter.CounterAction
import core.screens.counter.CounterViewModel

/** Reads state, calls send. ViewModels come from the navigator; views never construct one. */
@Composable
fun CounterScreen(vm: CounterViewModel) {
    val s by vm.state.collectAsState()
    Column {
        Text("Count: ${s.count}", style = MaterialTheme.typography.headlineMedium)
        Row {
            Button(onClick = { vm.send(CounterAction.Decrement) }, enabled = s.canDecrement) { Text("−") }
            Button(onClick = { vm.send(CounterAction.Increment) }) { Text("+") }
        }
        Button(onClick = { vm.send(CounterAction.Save) }, enabled = !s.saving) { Text(if (s.saving) "Saving…" else "Save") }
        s.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}
```
