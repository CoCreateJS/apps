import CoreFoundation
import Foundation

@MainActor
final class NativeRequests {
    typealias Executor = @Sendable (String) async throws -> Any?

    private struct Key: Hashable, Sendable {
        let connection: String
        let uuid: String
    }

    private final class Pending {
        let identifier = UUID()
        var task: Task<Void, Never>?
    }

    private let capabilities: Set<String>
    private let executor: Executor?
    private let send: @MainActor (String, String) -> Void
    private var connections = Set<String>()
    private var active: [Key: Pending] = [:]
    private var stopped = false

    init(capabilities: Set<String>, executor: Executor?, send: @escaping @MainActor (String, String) -> Void) {
        self.capabilities = capabilities
        self.executor = executor
        self.send = send
    }

    func openConnection(_ identifier: String) {
        guard !stopped else { return }
        connections.insert(identifier)
    }

    func receive(_ serialized: String, on connection: String) {
        guard !stopped, connections.contains(connection),
              let data = serialized.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data),
              let request = parsed as? [String: Any],
              let uuid = request["uuid"] as? String, !uuid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let key = Key(connection: connection, uuid: uuid)

        if isTrue(request["cancel"]) {
            cancel(key)
            return
        }

        let context = NativeRequestContext(
            uuid: uuid,
            execute: request["execute"] as? String,
            clientId: request["clientId"] as? String,
            frameId: request["frameId"] as? String
        )
        guard active[key] == nil else { return }
        if isTrue(request["response"]) ||
            (request.keys.contains("clientId") && !(request["clientId"] is String)) ||
            (request.keys.contains("frameId") && !(request["frameId"] is String)) {
            reject(context, NativeExecutionError("TypeError", "Invalid native request envelope", "INVALID_REQUEST"), on: connection)
            return
        }
        guard let execute = context.execute,
              ["apps.android", "apps.windows", "apps.ios"].contains(execute) else {
            reject(context, NativeExecutionError("TypeError", "Invalid native request envelope", "INVALID_REQUEST"), on: connection)
            return
        }
        let platform = String(execute.dropFirst("apps.".count))
        guard request.keys.contains(platform) else {
            reject(context, NativeExecutionError("TypeError", "Invalid native request envelope", "INVALID_REQUEST"), on: connection)
            return
        }
        guard execute == "apps.ios" else {
            reject(context, NativeExecutionError("NotSupportedError", "iOS execution is unavailable", "UNSUPPORTED_PLATFORM"), on: connection)
            return
        }
        guard capabilities.contains(execute) else {
            reject(context, NativeExecutionError("NotAllowedError", "iOS execution is not authorized", "CAPABILITY_DENIED"), on: connection)
            return
        }
        guard let executor else {
            reject(context, NativeExecutionError("NotSupportedError", "iOS evaluator is unavailable", "UNSUPPORTED_PLATFORM"), on: connection)
            return
        }

        let pending = Pending()
        active[key] = pending
        let identifier = pending.identifier
        pending.task = Task.detached(priority: .userInitiated) { [weak self] in
            guard !Task.isCancelled else { return }
            do {
                let result = try await executor(serialized)
                let response: String
                do {
                    response = try NativeResponse.resolve(context, result)
                } catch {
                    response = (try? NativeResponse.reject(context,
                        NativeExecutionError("TypeError", "Native result is not JSON serializable", "INVALID_NATIVE_RESULT"))) ?? ""
                }
                await self?.finish(response, key: key, identifier: identifier)
            } catch is CancellationError {
                return
            } catch let error as NativeExecutionError {
                let response = (try? NativeResponse.reject(context, error)) ?? ""
                await self?.finish(response, key: key, identifier: identifier)
            } catch {
                let response = (try? NativeResponse.reject(context,
                    NativeExecutionError("Error", "Native execution failed", "NATIVE_ERROR"))) ?? ""
                await self?.finish(response, key: key, identifier: identifier)
            }
        }
    }

    func closeConnection(_ identifier: String) {
        connections.remove(identifier)
        let keys = active.keys.filter { $0.connection == identifier }
        for key in keys { cancel(key) }
    }

    func tearDown() {
        guard !stopped else { return }
        stopped = true
        connections.removeAll()
        let tasks = active.values.compactMap(\.task)
        active.removeAll()
        for task in tasks { task.cancel() }
    }

    private func cancel(_ key: Key) {
        guard let pending = active.removeValue(forKey: key) else { return }
        pending.task?.cancel()
    }

    private func finish(_ response: String, key: Key, identifier: UUID) {
        guard !stopped, connections.contains(key.connection), active[key]?.identifier == identifier else { return }
        active.removeValue(forKey: key)
        guard !response.isEmpty else { return }
        send(key.connection, response)
    }

    private func reject(_ request: NativeRequestContext, _ error: NativeExecutionError, on connection: String) {
        if let response = try? NativeResponse.reject(request, error) { send(connection, response) }
    }

    private func isTrue(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return false }
        return CFGetTypeID(number) == CFBooleanGetTypeID() && number.boolValue
    }
}
