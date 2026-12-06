# Reflex iOS templates

One Swift package, `ios/Package.swift`, holds Core and the CLI; the Xcode app target depends on the `Core` library. The example screen is `Counter`. Everything is `@MainActor`: ViewModels are UI state, and the CLI runs on the main actor too.

## `ios/Package.swift`

```swift
// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "AppCore",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [
        .library(name: "Core", targets: ["Core"]),
        .executable(name: "reflex", targets: ["CLI"]),
    ],
    targets: [
        // Core imports Foundation only: no UIKit, SwiftUI or anything device-specific.
        .target(name: "Core", path: "Core/Sources"),
        .testTarget(name: "CoreTests", dependencies: ["Core"], path: "Core/Tests"),
        .executableTarget(name: "CLI", dependencies: ["Core"], path: "CLI/Sources"),
    ]
)
```

## `ios/Core/Sources/Reflex/ViewModel.swift`

```swift
import Foundation

public enum Wrapped<Action, Message> {
    case viewAction(Action)
    case message(Message)
}

/// Effects run outside update and send messages back: the only place services are called.
public typealias Effect<Action, Message> = @MainActor (_ send: @escaping @MainActor (Wrapped<Action, Message>) -> Void) async -> Void

/// The base every ViewModel extends. State changes only in update; views and the CLI read state and call send.
@MainActor
open class ViewModel<State, Action, Message> {
    public private(set) var state: State {
        didSet { listeners.values.forEach { $0() } }
    }
    private var listeners: [UUID: () -> Void] = [:]
    private var running = 0
    private var idle: [CheckedContinuation<Void, Never>] = []

    public init(state: State) {
        self.state = state
    }

    public func send(_ action: Action) {
        dispatch(.viewAction(action))
    }

    /// Override: the reducer. Return the new state and the effects to run.
    open func update(_ state: State, _ message: Wrapped<Action, Message>) -> (State, [Effect<Action, Message>]) {
        fatalError("update must be overridden")
    }

    private func dispatch(_ message: Wrapped<Action, Message>) {
        let (next, effects) = update(state, message)
        state = next
        for effect in effects {
            running += 1
            Task { @MainActor [weak self] in
                await effect { self?.dispatch($0) }
                guard let self else { return }
                self.running -= 1
                if self.running == 0 { self.idle.forEach { $0.resume() }; self.idle = [] }
            }
        }
    }

    @discardableResult
    public func subscribe(_ listener: @escaping () -> Void) -> UUID {
        let id = UUID()
        listeners[id] = listener
        return id
    }

    public func unsubscribe(_ id: UUID) { listeners[id] = nil }

    /// Resolves when no effect is running (the CLI's `settle`).
    public func settled() async {
        if running == 0 { return }
        await withCheckedContinuation { idle.append($0) }
    }
}
```

## `ios/Core/Sources/Reflex/Node.swift`

```swift
import Foundation

public struct NodeAction {
    public let name: String
    public let input: [String: Any]?
    public let run: @MainActor (_ input: Data?) throws -> Void

    public init(_ name: String, input: [String: Any]? = nil, run: @escaping @MainActor (Data?) throws -> Void) {
        self.name = name
        self.input = input
        self.run = run
    }
}

/// How a ViewModel looks from outside. The app never calls this; the CLI and journeys do.
@MainActor
public protocol IntrospectionNode {
    var name: String { get }
    func state() -> Any
    func actions() -> [NodeAction]
    func child() -> IntrospectionNode?
    func lends() -> [NodeAction]
    func settled() async
}

public extension IntrospectionNode {
    func child() -> IntrospectionNode? { nil }
    func lends() -> [NodeAction] { [] }
}

/// Decodes an action's JSON input; a bad payload throws with the field name.
public func decodeInput<T: Decodable>(_ type: T.Type, _ data: Data?) throws -> T {
    try JSONDecoder().decode(T.self, from: data ?? Data("{}".utf8))
}

/// State to JSON-ready values. Unlike JSONEncoder, a nil optional becomes null instead of disappearing,
/// so every platform produces the same JSON.
public func reflexJSON(_ value: Any) -> Any {
    let mirror = Mirror(reflecting: value)
    if mirror.displayStyle == .optional {
        guard let wrapped = mirror.children.first?.value else { return NSNull() }
        return reflexJSON(wrapped)
    }
    switch value {
    case let v as String: return v
    case let v as Bool: return v
    case let v as Int: return v
    case let v as Double: return v
    case let v as Decimal: return "\(v)"
    case let v as Date: return ISO8601DateFormatter().string(from: v)
    case let v as [Any]: return v.map(reflexJSON)
    case let v as [String: Any]: return v.mapValues(reflexJSON)
    default: break
    }
    if mirror.displayStyle == .enum { return "\(value)" }
    var object: [String: Any] = [:]
    for child in mirror.children { if let key = child.label { object[key] = reflexJSON(child.value) } }
    return object
}
```

## A screen: `ios/Core/Sources/Screens/Counter/CounterViewModel.swift`

```swift
import Foundation

public struct CounterState: Equatable {
    public var count: Int
    public var canDecrement: Bool
    public var saving: Bool
    public var error: String?

    static func at(_ count: Int) -> CounterState {
        CounterState(count: count, canDecrement: count > 0, saving: false, error: nil)
    }

    /// A new count and what derives from it. Only that: a save in flight keeps `saving` until it answers.
    func counted(_ count: Int) -> CounterState {
        CounterState(count: count, canDecrement: count > 0, saving: saving, error: nil)
    }
}

public enum CounterAction {
    case increment, decrement, setCount(Int), save
}

public enum CounterMessage {
    case saved, saveFailed(String)
}

public final class CounterViewModel: ViewModel<CounterState, CounterAction, CounterMessage> {
    private let store: CounterStore

    public init(store: CounterStore, initial: Int = 0) {
        self.store = store
        super.init(state: .at(initial))
    }

    override public func update(_ s: CounterState, _ message: Wrapped<CounterAction, CounterMessage>) -> (CounterState, [Effect<CounterAction, CounterMessage>]) {
        switch message {
        case .viewAction(.increment): return (s.counted(s.count + 1), [])
        case .viewAction(.decrement): return s.canDecrement ? (s.counted(s.count - 1), []) : (s, [])
        case .viewAction(.setCount(let n)):
            if n < 0 { var e = s; e.error = "Count can't be negative"; return (e, []) }
            return (s.counted(n), [])
        case .viewAction(.save):
            var next = s
            next.saving = true
            next.error = nil
            let store = self.store
            let count = s.count
            return (next, [{ send in
                do { try await store.save(count); send(.message(.saved)) }
                catch { send(.message(.saveFailed(error.localizedDescription))) }
            }])
        case .message(.saved):
            var next = s; next.saving = false; return (next, [])
        case .message(.saveFailed):
            var next = s; next.saving = false; next.error = "Couldn't save. Try again."; return (next, [])
        }
    }
}
```

## Its node: `ios/Core/Sources/Screens/Counter/CounterViewModel+Introspection.swift`

```swift
import Foundation

/// Every action, always, no conditionals: whether Decrement does anything is the ViewModel's call.
public struct CounterNode: IntrospectionNode {
    let vm: CounterViewModel
    public let name = "Counter"

    public func state() -> Any { reflexJSON(vm.state) }

    public func actions() -> [NodeAction] {
        struct SetCountInput: Decodable { let count: Int }
        return [
            NodeAction("Increment") { _ in vm.send(.increment) },
            NodeAction("Decrement") { _ in vm.send(.decrement) },
            NodeAction("SetCount", input: ["type": "object", "properties": ["count": ["type": "integer"]], "required": ["count"]]) {
                vm.send(.setCount(try decodeInput(SetCountInput.self, $0).count))
            },
            NodeAction("Save") { _ in vm.send(.save) },
        ]
    }

    public func settled() async { await vm.settled() }
}

public extension CounterViewModel {
    var node: CounterNode { CounterNode(vm: self) }
}
```

## Services: `ios/Core/Sources/Services/`

```swift
// CounterStore.swift: an app service, behind a protocol
public protocol CounterStore: Sendable {
    func save(_ count: Int) async throws
}
```

```swift
// HttpClient.swift: the only way Core reaches the network
import Foundation

public struct HttpResponse: Sendable {
    public let status: Int
    public let body: Data
    public init(status: Int, body: Data) { self.status = status; self.body = body }
}

public protocol HttpClient: Sendable {
    func request(_ method: String, _ path: String, body: Data?) async throws -> HttpResponse
}
```

```swift
// HttpCounterStore.swift: real code over HttpClient, so the CLI only swaps HttpClient
import Foundation

public struct HttpCounterStore: CounterStore {
    let http: HttpClient
    public init(http: HttpClient) { self.http = http }
    public func save(_ count: Int) async throws {
        let body = try JSONSerialization.data(withJSONObject: ["count": count])
        let res = try await http.request("PUT", "/counter", body: body)
        if res.status >= 400 { throw URLError(.badServerResponse) }
    }
}
```

## Navigation and the root: `ios/Core/Sources/Reflex/Stack.swift`, `ios/Core/Sources/AppRoot.swift`

```swift
/// A stack navigator: its state is the list of routes; the top one is focused.
@MainActor
public final class Stack {
    public private(set) var routes: [IntrospectionNode]
    public init(_ first: IntrospectionNode) { routes = [first] }
    public func push(_ node: IntrospectionNode) { routes.append(node) }
    public func pop() { if routes.count > 1 { routes.removeLast() } }

    public var node: IntrospectionNode { StackNode(stack: self) }
}

struct StackNode: IntrospectionNode {
    let stack: Stack
    let name = "Stack"
    func state() -> Any { ["routes": stack.routes.map(\.name)] }
    func actions() -> [NodeAction] { [] }
    func lends() -> [NodeAction] { [NodeAction("GoBack") { _ in stack.pop() }] }
    func child() -> IntrospectionNode? { stack.routes.last }
    func settled() async { await stack.routes.last?.settled() }
}
```

```swift
/// Owns the services and the navigation. The iOS app and the CLI are hosts that construct it.
@MainActor
public final class AppRoot {
    public let stack: Stack

    public init(http: HttpClient) {
        stack = Stack(CounterViewModel(store: HttpCounterStore(http: http)).node)
    }

    public var node: IntrospectionNode { RootNode(root: self) }
}

struct RootNode: IntrospectionNode {
    let root: AppRoot
    let name = "App"
    func state() -> Any { [String: Any]() }
    func actions() -> [NodeAction] { [] }
    func child() -> IntrospectionNode? { root.stack.node }
    func settled() async { await root.stack.node.settled() }
}
```

## The CLI host: `ios/CLI/Sources/main.swift`

```swift
import Core
import Foundation

/// The whole session runs on the main actor, like the app: nothing crosses an actor boundary.
@MainActor
final class Session {
    /// `restart` builds a new root on the same fixture services: stored data survives, like a relaunch.
    let launch: () -> AppRoot
    var root: AppRoot
    let http: FixtureHttp

    init(http: FixtureHttp, launch: @escaping () -> AppRoot) {
        self.http = http
        self.launch = launch
        root = launch()
    }

    func out(_ object: [String: Any]) {
        let data = try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
        FileHandle.standardOutput.write(data + Data("\n".utf8))
    }

    func view(_ n: IntrospectionNode) -> [String: Any] {
        ["name": n.name, "state": n.state(), "actions": n.actions().map { a in a.input.map { ["name": a.name, "input": $0] } ?? ["name": a.name] }]
    }

    func tree(_ n: IntrospectionNode) -> [String: Any] {
        var t = view(n)
        if let c = n.child() { t["child"] = tree(c) }
        return t
    }

    func focus() -> (path: [IntrospectionNode], lent: [(action: NodeAction, from: String)]) {
        var path: [IntrospectionNode] = []
        var node: IntrospectionNode? = root.node
        while let n = node { path.append(n); node = n.child() }
        return (path, path.dropLast().flatMap { p in p.lends().map { (action: $0, from: p.name) } })
    }

    func respond() async {
        if let blocked = await http.takeBlocked() {
            return out(["ok": false, "error": ["code": "network_blocked", "message": blocked]])
        }
        let (path, lent) = focus()
        out(["ok": true, "path": path.map(\.name), "node": view(path.last!), "lent": lent.map { ["name": $0.action.name, "from": $0.from] }])
    }

    func handle(_ line: String) async {
        let parts = line.split(separator: " ", maxSplits: 2).map(String.init)
        switch parts[0] {
        case "ls": await respond()
        case "tree": out(["ok": true, "tree": tree(root.node)])
        case "settle": await root.node.settled(); await respond()
        case "restart": root = launch(); await respond()
        case "quit": exit(0)
        case "do" where parts.count > 1:
            let (path, lent) = focus()
            let all = path.last!.actions() + lent.map(\.action)
            guard let action = all.first(where: { $0.name == parts[1] }) else {
                return out(["ok": false, "error": ["code": "unknown_action", "message": "\(parts[1]) is not available on \(path.last!.name)", "available": all.map(\.name)]])
            }
            do {
                // No yield before answering: the response shows the state right after update,
                // before any effect runs, the same on every platform.
                try action.run(parts.count > 2 ? Data(parts[2].utf8) : nil)
            } catch {
                return out(["ok": false, "error": ["code": "invalid_input", "message": "\(error)"]])
            }
            await respond()
        default:
            out(["ok": false, "error": ["code": "unknown_command", "message": "Unknown command: \(parts[0])"]])
        }
    }
}

let args = CommandLine.arguments
let fixturePath = args.firstIndex(of: "--fixtures").map { args[$0 + 1] }
let http = FixtureHttp(fixture: fixturePath.flatMap { FileManager.default.contents(atPath: $0) })
let session = Session(http: http) { AppRoot(http: http) }

for try await line in FileHandle.standardInput.bytes.lines {
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    if !trimmed.isEmpty { await session.handle(trimmed) }
}
```

## Fixture HTTP: `ios/CLI/Sources/FixtureHttp.swift`

```swift
import Core
import Foundation

/// Answers from the fixture file, in order; anything unmatched is a blocked network call.
actor FixtureHttp: HttpClient {
    struct Canned: Sendable {
        let method: String, path: String, status: Int, body: Data
    }

    private var canned: [Canned]
    private var blocked: String?

    /// `fixture` is the whole fixture file; this reads its "http" list.
    init(fixture: Data?) {
        let root = fixture.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        canned = (root["http"] as? [[String: Any]] ?? []).map {
            Canned(method: $0["method"] as? String ?? "GET", path: $0["path"] as? String ?? "/", status: $0["status"] as? Int ?? 200,
                   body: (try? JSONSerialization.data(withJSONObject: $0["body"] ?? [String: Any](), options: [.fragmentsAllowed])) ?? Data())
        }
    }

    func request(_ method: String, _ path: String, body: Data?) async throws -> HttpResponse {
        guard let i = canned.firstIndex(where: { $0.method == method && $0.path == path }) else {
            blocked = "\(method) \(path)"
            throw URLError(.notConnectedToInternet)
        }
        let c = canned.remove(at: i)
        return HttpResponse(status: c.status, body: c.body)
    }

    func takeBlocked() -> String? {
        defer { blocked = nil }
        return blocked
    }
}
```

## SwiftUI: `ios/App/Reflex/Observed.swift` and a view

```swift
import Core
import SwiftUI

/// Re-renders a view when its ViewModel's state changes. Views never construct ViewModels.
@MainActor @Observable
final class Observed<State, Action, Message> {
    private(set) var state: State
    private let vm: ViewModel<State, Action, Message>

    init(_ vm: ViewModel<State, Action, Message>) {
        self.vm = vm
        state = vm.state
        vm.subscribe { [weak self] in self?.state = vm.state }
    }

    func send(_ action: Action) { vm.send(action) }
}
```

```swift
import Core
import SwiftUI

struct CounterView: View {
    @State var model: Observed<CounterState, CounterAction, CounterMessage>

    var body: some View {
        VStack(spacing: 16) {
            Text("Count: \(model.state.count)").font(.title)
            HStack {
                Button("−") { model.send(.decrement) }.disabled(!model.state.canDecrement)
                Button("+") { model.send(.increment) }
            }
            Button(model.state.saving ? "Saving…" : "Save") { model.send(.save) }.disabled(model.state.saving)
            if let error = model.state.error { Text(error).foregroundStyle(.red) }
        }
    }
}
```
