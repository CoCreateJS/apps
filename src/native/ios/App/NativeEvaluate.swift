import CoreFoundation
import Foundation

struct NativeMethodInspection {
    let requestedType: String
    let declaringType: String
    let receiverCompatible: Bool
    let argumentCount: Int
}

struct NativeInvocationFailure: Error {
    let code: Int
}

protocol NativeInvocationRuntime: Sendable {
    func publicSurface(for receiver: Any, authorizedTypes: [String]) -> String?
    func containsPublicClass(named className: String) -> Bool
    func inspect(typeName: String, selector: String, classMethod: Bool, receiver: Any?) throws -> NativeMethodInspection
    func invoke(typeName: String, selector: String, classMethod: Bool, receiver: Any?, arguments: [Any],
                expectedDeclaringType: String) throws -> Any?
}

#if canImport(ObjectiveC)
private struct ObjectiveCInvocationRuntime: NativeInvocationRuntime, Sendable {
    func publicSurface(for receiver: Any, authorizedTypes: [String]) -> String? {
        NativeInvocationAdapter.publicSurface(forReceiver: receiver as AnyObject, authorizedClassNames: authorizedTypes)
    }

    func containsPublicClass(named className: String) -> Bool {
        NativeInvocationAdapter.containsPublicClass(named: className)
    }

    func inspect(typeName: String, selector: String, classMethod: Bool, receiver: Any?) throws -> NativeMethodInspection {
        let maybeMetadata: [String: Any]?
        do {
            maybeMetadata = try NativeInvocationAdapter.inspect(
                classNamed: typeName, selectorName: selector, classMethod: classMethod,
                receiver: receiver.map { $0 as AnyObject }
            )
        } catch let error as NSError {
            throw NativeInvocationFailure(code: error.code)
        }
        guard let metadata = maybeMetadata,
              let requestedType = metadata["requestedPublicType"] as? String,
              let declaringType = metadata["declaringPublicType"] as? String,
              let receiverCompatible = metadata["receiverCompatible"] as? Bool,
              let argumentEncodings = metadata["argumentEncodings"] as? [String] else {
            throw NativeInvocationFailure(code: 5)
        }
        return NativeMethodInspection(requestedType: requestedType, declaringType: declaringType,
                                      receiverCompatible: receiverCompatible, argumentCount: argumentEncodings.count)
    }

    func invoke(typeName: String, selector: String, classMethod: Bool, receiver: Any?, arguments: [Any],
                expectedDeclaringType: String) throws -> Any? {
        do {
            let result: Any? = try NativeInvocationAdapter.invoke(
                classNamed: typeName, selectorName: selector, classMethod: classMethod,
                receiver: receiver.map { $0 as AnyObject }, arguments: arguments,
                expectedDeclaringType: expectedDeclaringType
            )
            return result
        } catch let error as NSError {
            throw NativeInvocationFailure(code: error.code)
        }
    }
}
#endif

private func defaultInvocationRuntime() -> NativeInvocationRuntime? {
    #if canImport(ObjectiveC)
    return ObjectiveCInvocationRuntime()
    #else
    return nil
    #endif
}

actor NativeEvaluate {
    private let authorization: NativeAuthorization
    private let invocationRuntime: NativeInvocationRuntime?
    private var runs: [UUID: EvaluationRun] = [:]

    private final class EvaluationRun {
        let id = UUID()
        var cancelled = false
        var operations: [UUID: DeferredResult] = [:]
        var evaluationSteps = 0
    }

    fileprivate final class DeferredResult {
        fileprivate enum State {
            case pending
            case completed(Result<NativeValue, Error>)
        }

        fileprivate let id = UUID()
        fileprivate let runID: UUID
        fileprivate var state: State = .pending
        fileprivate var waiters: [UUID: CheckedContinuation<Void, Error>] = [:]
        fileprivate var task: Task<Void, Never>?

        fileprivate init(runID: UUID) { self.runID = runID }
    }

    fileprivate final class ASTFunction {
        fileprivate let parameters: [String]
        fileprivate let body: NativeASTValue
        fileprivate let asynchronous: Bool
        fileprivate weak var scope: Scope?
        fileprivate weak var context: EvaluationContext?
        fileprivate let receiver: NativeValue

        fileprivate init(parameters: [String], body: NativeASTValue, asynchronous: Bool, scope: Scope,
                         context: EvaluationContext?, receiver: NativeValue) {
            self.parameters = parameters
            self.body = body
            self.asynchronous = asynchronous
            self.scope = scope
            self.context = context
            self.receiver = receiver
        }
    }

    fileprivate final class EvaluationContext {
        fileprivate var capturedScopes: [Scope] = []
        fileprivate var retainedHandles: [NativeFunctionHandle] = []

        // Later assignments can link owners in both directions; ARC cannot collect those cycles.
        fileprivate func retainFunctions(in value: NativeValue) {
            switch value {
            case .function(let function):
                guard let scope = function.scope, let context = function.context, context !== self else { return }
                guard !retainedHandles.contains(where: { $0.function === function }) else { return }
                retainedHandles.append(NativeFunctionHandle(function: function, scope: scope, context: context))
            case .array(let values):
                for value in values { retainFunctions(in: value) }
            case .object(let entries):
                for entry in entries { retainFunctions(in: entry.value) }
            default:
                break
            }
        }
    }

    init(authorization: NativeAuthorization = .denyAll, invocationRuntime: NativeInvocationRuntime? = defaultInvocationRuntime()) {
        self.authorization = authorization
        self.invocationRuntime = invocationRuntime
    }

    func evaluateResponse(_ requestJSON: String, context: NativeRequestContext) async throws -> String {
        guard context.execute == "apps.ios",
              case .object(let entries) = try NativeASTDecoder.decode(requestJSON),
              let payload = entries.last(where: { $0.key == "ios" })?.value else {
            throw NativeExecutionError("TypeError", "Invalid native request payload", "INVALID_REQUEST")
        }
        let result = try await evaluate(payload)
        return try NativeResponse.resolve(context, result)
    }

    func evaluate(_ json: String, initialBindings: [String: Any] = [:]) async throws -> Any? {
        try await evaluate(NativeASTDecoder.decode(json), initialBindings: initialBindings)
    }

    func evaluate(_ ast: NativeASTValue, initialBindings: [String: Any] = [:]) async throws -> Any? {
        var run: EvaluationRun?
        var context: EvaluationContext?
        var values: [String: NativeValue] = [:]
        for (name, value) in initialBindings { values[name] = wrap(value, context: &context) }
        let root = Scope(parent: nil, values: values)
        do {
            let outcome = try await evaluateNode(ast, in: root, context: &context, run: &run)
            let resolved = try await resolveDeferred(outcome.result)
            let value = try resolved.foundationValue(context: context)
            finishRun(run)
            return value
        } catch {
            finishRun(run)
            throw error
        }
    }

    private func evaluateNode(_ ast: NativeASTValue, in scope: Scope, context: inout EvaluationContext?,
                              run: inout EvaluationRun?) async throws -> EvaluationOutcome {
        try Task.checkCancellation()
        if let activeRun = run, !activeRun.operations.isEmpty {
            activeRun.evaluationSteps += 1
            if activeRun.evaluationSteps.isMultiple(of: 64) {
                await Task.yield()
                try Task.checkCancellation()
            }
        }
        switch ast {
        case .null: return .value(.null)
        case .boolean(let value): return .value(.boolean(value))
        case .number(let value): return .value(.number(value))
        case .string(let value):
            return .value(value.first == "$" ? try await resolveReference(String(value.dropFirst()), in: scope) : .string(value))
        case .array(let items):
            var values: [NativeValue] = []
            values.reserveCapacity(items.count)
            for item in items {
                let result = try await evaluateNode(item, in: scope, context: &context, run: &run)
                if case .returned = result { return result }
                values.append(result.result)
            }
            for index in values.indices { values[index] = try await resolveDeferred(values[index]) }
            return .value(.array(values))
        case .object(let entries):
            return try await evaluateObject(entries, in: scope, context: &context, run: &run)
        }
    }

    private func evaluateObject(_ entries: [NativeASTEntry], in parent: Scope,
                                context: inout EvaluationContext?, run: inout EvaluationRun?) async throws -> EvaluationOutcome {
        if entries.count == 1, entries[0].key == "$function" {
            return try await createFunction(entries[0].value, in: parent, asynchronous: false,
                                            context: &context, run: &run)
        }
        if entries.count == 1, entries[0].key == "$async" {
            guard case .object(let nested) = entries[0].value, nested.count == 1,
                  nested[0].key == "$function" else { throw invalidFunctionDefinition() }
            return try await createFunction(nested[0].value, in: parent, asynchronous: true,
                                            context: &context, run: &run)
        }
        if entries.count == 1, entries[0].key == "$await" {
            let value = try await evaluateNode(entries[0].value, in: parent, context: &context, run: &run)
            if case .returned = value { return value }
            return .value(try await resolveDeferred(value.result))
        }
        let local = Scope(parent: parent, values: [:])
        var result: [NativeRuntimeEntry] = []
        result.reserveCapacity(entries.count)
        for entry in entries {
            try Task.checkCancellation()
            if entry.key == "$return" {
                let returned = try await evaluateNode(entry.value, in: local, context: &context, run: &run)
                return returned.isReturn ? returned : .returned(returned.result)
            }
            if entry.key.first == "$" {
                let path = String(entry.key.dropFirst())
                guard !path.isEmpty else {
                    throw NativeExecutionError("TypeError", "Invalid assignment target", "INVALID_ASSIGNMENT")
                }
                if let binding = local.binding(path) {
                    if case .function(let function)? = binding.values[path] {
                        let value = try await invoke(function, arguments: entry.value, in: local,
                                                     context: &context, run: &run)
                        if case .returned = value { return value }
                        if entries.count == 1 { return value }
                        result.append(NativeRuntimeEntry(key: entry.key,
                            value: try await resolveDeferred(value.result)))
                        continue
                    }
                    let value = try await evaluateNode(entry.value, in: local, context: &context, run: &run)
                    if case .returned = value { return value }
                    binding.context?.retainFunctions(in: value.result)
                    binding.values[path] = value.result
                    if entries.count == 1 { return .value(value.result) }
                    result.append(NativeRuntimeEntry(key: entry.key,
                        value: try await resolveDeferred(value.result)))
                } else if invocationRuntime?.containsPublicClass(named: path) == true {
                    guard authorization.allowsType(path) else { throw unauthorizedType() }
                    throw NativeExecutionError("NotSupportedError", "Native construction is unavailable", "UNSUPPORTED_CONSTRUCTOR")
                } else if path.contains(".") {
                    let value = try await evaluateNativeOperation(path, entry.value, in: local,
                                                                  context: &context, run: &run)
                    if case .returned = value { return value }
                    if entries.count == 1 { return value }
                    result.append(NativeRuntimeEntry(key: entry.key,
                        value: try await resolveDeferred(value.result)))
                } else {
                    throw NativeExecutionError("NotSupportedError", "Native operation is unavailable", "UNSUPPORTED_OPERATION")
                }
            } else {
                let value = try await evaluateNode(entry.value, in: local, context: &context, run: &run)
                if case .returned = value { return value }
                let resolved = try await resolveDeferred(value.result)
                local.context?.retainFunctions(in: resolved)
                local.values[entry.key] = resolved
                result.append(NativeRuntimeEntry(key: entry.key, value: resolved))
            }
        }
        return .value(.object(result))
    }

    private func createFunction(_ definition: NativeASTValue, in scope: Scope, asynchronous: Bool,
                                context: inout EvaluationContext?, run: inout EvaluationRun?) async throws -> EvaluationOutcome {
        guard case .object(let entries) = definition,
              let body = entries.last(where: { $0.key == "body" })?.value,
              !entries.contains(where: { $0.key == "async" }) else {
            throw invalidFunctionDefinition()
        }

        var parameters: [String] = []
        if let declaration = entries.last(where: { $0.key == "params" })?.value {
            switch declaration {
            case .null:
                break
            case .array(let values):
                for value in values {
                    guard case .string(var name) = value else { throw invalidFunctionDefinition() }
                    if name.first == "$" { name.removeFirst() }
                    parameters.append(name)
                }
            default:
                throw invalidFunctionDefinition()
            }
        }

        var receiver = NativeValue.null
        if let binding = entries.last(where: { $0.key == "bind" }) {
            let value = try await evaluateNode(binding.value, in: scope, context: &context, run: &run)
            if case .returned = value { return value }
            receiver = value.result
        }
        let owner = context ?? EvaluationContext()
        context = owner
        let function = ASTFunction(parameters: parameters, body: body, asynchronous: asynchronous, scope: scope,
                                   context: owner, receiver: receiver)
        scope.context = owner
        for value in scope.values.values { owner.retainFunctions(in: value) }
        owner.capturedScopes.append(scope)
        return .value(.function(function))
    }

    private func invoke(_ function: ASTFunction, arguments: NativeASTValue,
                        in callerScope: Scope, context: inout EvaluationContext?,
                        run: inout EvaluationRun?) async throws -> EvaluationOutcome {
        let evaluated = try await evaluateArguments(arguments, in: callerScope, context: &context, run: &run)
        if let returned = evaluated.returned { return .returned(returned) }

        if function.asynchronous {
            let deferred = try schedule(function, arguments: evaluated.values, context: context, run: &run)
            return .value(.deferred(deferred))
        }
        return .value(try await executeFunction(function, arguments: evaluated.values,
                                                context: context, run: &run))
    }

    private func executeFunction(_ function: ASTFunction, arguments: [NativeValue],
                                 context: EvaluationContext?, run: inout EvaluationRun?) async throws -> NativeValue {
        guard let capturedScope = function.scope else {
            throw NativeExecutionError("ReferenceError", "Function environment is unavailable", "INVALID_FUNCTION_SCOPE")
        }
        var bindings = ["this": function.receiver, "$this": function.receiver]
        for (index, parameter) in function.parameters.enumerated() {
            let value = index < arguments.count ? arguments[index] : .null
            bindings[parameter] = value
            bindings["$" + parameter] = value
        }
        var context = context
        let invocationScope = Scope(parent: capturedScope, values: bindings)
        return try await evaluateNode(function.body, in: invocationScope, context: &context, run: &run).result
    }

    private func schedule(_ function: ASTFunction, arguments: [NativeValue],
                          context: EvaluationContext?, run: inout EvaluationRun?) throws -> DeferredResult {
        try Task.checkCancellation()
        if run == nil {
            let created = EvaluationRun()
            run = created
            runs[created.id] = created
        }
        guard let activeRun = run, !activeRun.cancelled else { throw CancellationError() }
        let operation = DeferredResult(runID: activeRun.id)
        activeRun.operations[operation.id] = operation
        let ownerRunID = activeRun.id
        let task = Task {
            do {
                var taskRun = self.runs[ownerRunID]
                guard taskRun != nil else { throw CancellationError() }
                let result = try await self.executeFunction(function, arguments: arguments,
                                                            context: context, run: &taskRun)
                self.completeOperation(runID: ownerRunID, operationID: operation.id, result: .success(result))
            } catch {
                self.completeOperation(runID: ownerRunID, operationID: operation.id, result: .failure(error))
            }
        }
        operation.task = task
        return operation
    }

    private func resolveDeferred(_ initial: NativeValue) async throws -> NativeValue {
        var value = initial
        while case .deferred(let operation) = value {
            try Task.checkCancellation()
            value = try await awaitDeferred(operation)
        }
        return value
    }

    private func awaitDeferred(_ operation: DeferredResult) async throws -> NativeValue {
        let waiterID = UUID()
        let ownerRunID = operation.runID
        let operationID = operation.id
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                switch operation.state {
                case .pending:
                    operation.waiters[waiterID] = continuation
                case .completed:
                    continuation.resume()
                }
            }
        } onCancel: {
            Task { await self.cancelWaiter(runID: ownerRunID, operationID: operationID, waiterID: waiterID) }
        }
        guard case .completed(let result) = operation.state else { throw CancellationError() }
        return try result.get()
    }

    private func cancelWaiter(runID: UUID, operationID: UUID, waiterID: UUID) {
        guard let operation = runs[runID]?.operations[operationID],
              let continuation = operation.waiters.removeValue(forKey: waiterID) else { return }
        continuation.resume(throwing: CancellationError())
    }

    private func completeOperation(runID: UUID, operationID: UUID, result: Result<NativeValue, Error>) {
        guard let run = runs[runID], let operation = run.operations[operationID],
              case .pending = operation.state else { return }
        operation.state = .completed(result)
        operation.task = nil
        let waiters = operation.waiters.values
        operation.waiters.removeAll()
        for continuation in waiters { continuation.resume() }
        run.operations.removeValue(forKey: operationID)
    }

    private func cancelRun(_ runID: UUID) {
        guard let run = runs[runID], !run.cancelled else { return }
        run.cancelled = true
        let operations = Array(run.operations.values)
        for operation in operations {
            operation.task?.cancel()
            completeOperation(runID: runID, operationID: operation.id, result: .failure(CancellationError()))
        }
    }

    private func finishRun(_ run: EvaluationRun?) {
        guard let run, runs[run.id] === run else { return }
        cancelRun(run.id)
        runs.removeValue(forKey: run.id)
    }

    private func resolveReference(_ path: String, in scope: Scope) async throws -> NativeValue {
        let rootName = path.split(whereSeparator: { $0 == "." || $0 == "[" }).first.map(String.init) ?? path
        if scope.binding(rootName) != nil {
            let parts = try Scope.pathParts(path)
            guard let first = parts.first, case .key(let name) = first,
                  let owner = scope.binding(name), let initial = owner.values[name] else { throw invalidNativeReference() }
            var value = initial
            for part in parts.dropFirst() {
                value = try await resolveDeferred(value)
                switch (value, part) {
                case (.null, _):
                    return .string("$" + path)
                case (.object(let entries), .key(let key)):
                    guard let entry = entries.last(where: { $0.key == key }) else { return .string("$" + path) }
                    value = entry.value
                case (.object, .index):
                    return .string("$" + path)
                case (.array(let values), .index(let digits)):
                    guard let index = Scope.numericIndex(digits), index < values.count else { return .string("$" + path) }
                    value = values[index]
                case (.array(let values), .key(let key)):
                    guard let index = Scope.numericIndex(key), index < values.count else { return .string("$" + path) }
                    value = values[index]
                case (.external, .key(let key)), (.nativeType, .key(let key)):
                    value = try readNativeProperty(value, selector: key)
                default: throw invalidNativeReference()
                }
            }
            return value
        }
        guard path.contains(".") else { return try scope.resolve(path) { _, _ in throw invalidNativeReference() } }
        return try resolveStaticReference(path)
    }

    private func resolveStaticReference(_ path: String) throws -> NativeValue {
        guard let (typeName, remainder) = authorizedTypePrefix(path), !remainder.isEmpty else {
            throw unauthorizedType()
        }
        let members = remainder.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard members.allSatisfy({ !$0.isEmpty }) else { throw invalidNativeReference() }
        var value = try readNativeProperty(.nativeType(typeName), selector: members[0])
        for member in members.dropFirst() { value = try readNativeProperty(value, selector: member) }
        return value
    }

    private func evaluateNativeOperation(_ path: String, _ argumentAST: NativeASTValue,
                                         in scope: Scope, context: inout EvaluationContext?,
                                         run: inout EvaluationRun?) async throws -> EvaluationOutcome {
        let target = try await nativeTarget(path, in: scope)
        let writesProperty = !target.selector.contains(":") && !isArgumentArray(argumentAST)
        let selector = writesProperty ? setterSelector(target.selector) : target.selector
        let argumentCount = writesProperty ? 1 : (isArgumentArray(argumentAST) ? arrayCount(argumentAST) : 1)
        let prepared = try prepare(target, selector: selector, argumentCount: argumentCount)
        let arguments: [NativeValue]
        if writesProperty {
            let value = try await evaluateNode(argumentAST, in: scope, context: &context, run: &run)
            if case .returned = value { return value }
            arguments = [value.result]
        } else {
            let values = try await evaluateArguments(argumentAST, in: scope, context: &context, run: &run)
            if let returned = values.returned { return .returned(returned) }
            arguments = values.values
        }
        let result = try invoke(prepared, arguments: arguments, context: &context)
        return .value(writesProperty ? arguments[0] : result)
    }

    private func evaluateArguments(_ ast: NativeASTValue, in scope: Scope, context: inout EvaluationContext?,
                                   run: inout EvaluationRun?) async throws -> (values: [NativeValue], returned: NativeValue?) {
        guard case .array(let items) = ast else {
            let value = try await evaluateNode(ast, in: scope, context: &context, run: &run)
            return (value.isReturn ? [] : [value.result], value.isReturn ? value.result : nil)
        }
        var values: [NativeValue] = []
        values.reserveCapacity(items.count)
        for item in items {
            let value = try await evaluateNode(item, in: scope, context: &context, run: &run)
            if case .returned(let returned) = value { return ([], returned) }
            values.append(value.result)
        }
        return (values, nil)
    }

    private func nativeTarget(_ path: String, in scope: Scope) async throws -> NativeTarget {
        let parts = path.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard parts.count >= 2, parts.allSatisfy({ !$0.isEmpty }) else { throw invalidNativeReference() }
        if let owner = scope.binding(parts[0]), let initial = owner.values[parts[0]] {
            var value = initial
            for member in parts.dropFirst().dropLast() {
                value = try await resolveDeferred(value)
                value = try readNativeProperty(value, selector: member)
            }
            value = try await resolveDeferred(value)
            guard case .external(let receiver, let publicType) = value, let publicType else {
                throw unauthorizedType()
            }
            return NativeTarget(typeName: publicType, selector: parts[parts.count - 1], classMethod: false, receiver: receiver)
        }
        guard let (typeName, remainder) = authorizedTypePrefix(path) else { throw unauthorizedType() }
        let members = remainder.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard let first = members.first, members.allSatisfy({ !$0.isEmpty }) else { throw invalidNativeReference() }
        if members.count == 1 {
            return NativeTarget(typeName: typeName, selector: first, classMethod: true, receiver: nil)
        }
        var value = try readNativeProperty(.nativeType(typeName), selector: first)
        for member in members.dropFirst().dropLast() { value = try readNativeProperty(value, selector: member) }
        guard case .external(let receiver, let publicType) = value, let publicType else { throw unauthorizedType() }
        return NativeTarget(typeName: publicType, selector: members[members.count - 1], classMethod: false, receiver: receiver)
    }

    private func authorizedTypePrefix(_ path: String) -> (String, String)? {
        authorization.authorizedTypeNames
            .filter { path.hasPrefix($0 + ".") }
            .filter { invocationRuntime?.containsPublicClass(named: $0) == true }
            .max(by: { $0.count < $1.count })
            .map { ($0, String(path.dropFirst($0.count + 1))) }
    }

    private func readNativeProperty(_ value: NativeValue, selector: String) throws -> NativeValue {
        let target: NativeTarget
        switch value {
        case .external(let receiver, let publicType):
            guard let publicType else { throw unauthorizedType() }
            target = NativeTarget(typeName: publicType, selector: selector, classMethod: false, receiver: receiver)
        case .nativeType(let typeName):
            target = NativeTarget(typeName: typeName, selector: selector, classMethod: true, receiver: nil)
        default:
            throw NativeExecutionError("NotSupportedError", "Native member access is unavailable", "UNSUPPORTED_OPERATION")
        }
        let prepared = try prepare(target, selector: selector, argumentCount: 0)
        var context: EvaluationContext?
        return try invoke(prepared, arguments: [], context: &context)
    }

    private func prepare(_ target: NativeTarget, selector: String, argumentCount: Int) throws -> PreparedNativeCall {
        guard let invocationRuntime else {
            throw NativeExecutionError("NotSupportedError", "Native invocation is unavailable on this platform", "UNSUPPORTED_OPERATION")
        }
        guard authorization.allowsMethod(requestedType: target.typeName, selector: selector, argumentCount: argumentCount) else {
            throw unauthorizedMember()
        }
        let inspection = try inspect(target, selector: selector, runtime: invocationRuntime)
        guard inspection.requestedType == target.typeName,
              inspection.receiverCompatible,
              inspection.argumentCount == argumentCount else {
            throw NativeExecutionError("TypeError", "Native method signature is invalid", "INVALID_NATIVE_SIGNATURE")
        }
        guard authorization.allowsMethod(requestedType: target.typeName, selector: selector,
                                         argumentCount: argumentCount, declaringType: inspection.declaringType) else {
            throw unauthorizedMember()
        }
        return PreparedNativeCall(target: target, selector: selector, inspection: inspection, runtime: invocationRuntime)
    }

    private func inspect(_ target: NativeTarget, selector: String,
                         runtime: NativeInvocationRuntime) throws -> NativeMethodInspection {
        do {
            return try runtime.inspect(typeName: target.typeName, selector: selector,
                                       classMethod: target.classMethod, receiver: target.receiver)
        } catch let failure as NativeInvocationFailure {
            throw invocationError(failure.code)
        } catch {
            throw NativeExecutionError("Error", "Native method inspection failed", "NATIVE_INVOCATION_ERROR")
        }
    }

    private func invoke(_ prepared: PreparedNativeCall, arguments: [NativeValue],
                        context: inout EvaluationContext?) throws -> NativeValue {
        try Task.checkCancellation()
        guard arguments.count == prepared.inspection.argumentCount else {
            throw NativeExecutionError("TypeError", "Native argument count is invalid", "INVALID_ARGUMENT_COUNT")
        }
        let values = try arguments.map { try $0.nativeArgument() }
        do {
            let result = try prepared.runtime.invoke(typeName: prepared.target.typeName,
                selector: prepared.selector, classMethod: prepared.target.classMethod,
                receiver: prepared.target.receiver, arguments: values,
                expectedDeclaringType: prepared.inspection.declaringType)
            try Task.checkCancellation()
            return wrap(result ?? NSNull(), context: &context)
        } catch is CancellationError {
            throw CancellationError()
        } catch let failure as NativeInvocationFailure {
            throw invocationError(failure.code)
        } catch {
            throw NativeExecutionError("Error", "Native invocation failed", "NATIVE_INVOCATION_ERROR")
        }
    }

    private func wrap(_ value: Any, context: inout EvaluationContext?) -> NativeValue {
        let wrapped = NativeValue.wrap(value, context: &context)
        guard case .external(let object, _) = wrapped else { return wrapped }
        let surface = invocationRuntime?.publicSurface(for: object, authorizedTypes: authorization.authorizedTypeNames)
        return .external(object, publicType: surface)
    }

    private func invocationError(_ code: Int) -> NativeExecutionError {
        switch code {
        case 1: return NativeExecutionError("ReferenceError", "Native class was not found", "NATIVE_CLASS_NOT_FOUND")
        case 2, 3: return NativeExecutionError("ReferenceError", "Native member was not found", "NATIVE_MEMBER_NOT_FOUND")
        case 4: return NativeExecutionError("TypeError", "Native receiver is invalid", "INVALID_NATIVE_RECEIVER")
        case 5: return NativeExecutionError("TypeError", "Native method signature is invalid", "INVALID_NATIVE_SIGNATURE")
        case 6: return NativeExecutionError("TypeError", "Native argument count is invalid", "INVALID_ARGUMENT_COUNT")
        case 7, 9, 10, 11: return NativeExecutionError("NotSupportedError", "Native signature is not supported", "UNSUPPORTED_SIGNATURE")
        case 8: return NativeExecutionError("TypeError", "Native argument conversion failed", "INVALID_ARGUMENT")
        case 12: return NativeExecutionError("Error", "Native invocation failed", "NATIVE_INVOCATION_EXCEPTION")
        default: return NativeExecutionError("Error", "Native invocation failed", "NATIVE_INVOCATION_ERROR")
        }
    }

    private func setterSelector(_ property: String) -> String {
        guard let first = property.first else { return "set:" }
        return "set" + first.uppercased() + property.dropFirst() + ":"
    }

    private func isArgumentArray(_ value: NativeASTValue) -> Bool {
        if case .array = value { return true }
        return false
    }

    private func arrayCount(_ value: NativeASTValue) -> Int {
        if case .array(let values) = value { return values.count }
        return 1
    }

    private func unauthorizedType() -> NativeExecutionError {
        NativeExecutionError("NotAllowedError", "Native type is not authorized", "NATIVE_AUTHORIZATION")
    }

    private func unauthorizedMember() -> NativeExecutionError {
        NativeExecutionError("NotAllowedError", "Native member is not authorized", "NATIVE_AUTHORIZATION")
    }

    fileprivate final class Scope {
        let parent: Scope?
        var values: [String: NativeValue]
        weak var context: EvaluationContext?

        init(parent: Scope?, values: [String: NativeValue]) {
            self.parent = parent
            self.values = values
        }

        func binding(_ path: String) -> Scope? {
            guard !path.isEmpty else { return nil }
            var current: Scope? = self
            while let scope = current {
                if scope.values[path] != nil { return scope }
                current = scope.parent
            }
            return nil
        }

        func resolve(_ path: String, nativeMember: (NativeValue, String) throws -> NativeValue) throws -> NativeValue {
            let parts = try Self.pathParts(path)
            guard let first = parts.first, case .key(let name) = first,
                  let owner = binding(name), let initial = owner.values[name] else { throw invalidNativeReference() }
            var value = initial
            for part in parts.dropFirst() {
                switch (value, part) {
                case (.object(let entries), .key(let key)):
                    guard let entry = entries.last(where: { $0.key == key }) else { throw invalidNativeReference() }
                    value = entry.value
                case (.array(let values), .index(let digits)):
                    guard let index = Self.numericIndex(digits), index < values.count else { throw invalidNativeReference() }
                    value = values[index]
                case (.external, .key(let key)):
                    value = try nativeMember(value, key)
                case (.nativeType, .key(let key)):
                    value = try nativeMember(value, key)
                default: throw invalidNativeReference()
                }
            }
            return value
        }

        fileprivate enum PathPart {
            case key(String)
            case index(String)
        }

        fileprivate static func numericIndex(_ digits: String) -> Int? {
            let significantDigits = digits.drop(while: { $0 == "0" })
            return significantDigits.isEmpty ? 0 : Int(significantDigits)
        }

        fileprivate static func pathParts(_ path: String) throws -> [PathPart] {
            let bytes = Array(path.utf8)
            var parts: [PathPart] = []
            var index = 0
            while index < bytes.count {
                let start = index
                while index < bytes.count && isIdentifier(bytes[index]) { index += 1 }
                guard index > start else { throw invalidNativeReference() }
                parts.append(.key(String(decoding: bytes[start..<index], as: UTF8.self)))
                while index < bytes.count && bytes[index] == 0x5b {
                    index += 1
                    let numberStart = index
                    while index < bytes.count && (0x30...0x39).contains(bytes[index]) { index += 1 }
                    guard index > numberStart, index < bytes.count, bytes[index] == 0x5d else { throw invalidNativeReference() }
                    let digits = String(decoding: bytes[numberStart..<index], as: UTF8.self)
                    index += 1
                    parts.append(.index(digits))
                }
                if index == bytes.count { break }
                guard bytes[index] == 0x2e else { throw invalidNativeReference() }
                index += 1
            }
            return parts
        }

        private static func isIdentifier(_ byte: UInt8) -> Bool {
            (0x41...0x5a).contains(byte) || (0x61...0x7a).contains(byte) ||
                (0x30...0x39).contains(byte) || byte == 0x5f || byte == 0x24 || byte == 0x2d
        }
    }
}

private func invalidNativeReference() -> NativeExecutionError {
    NativeExecutionError("ReferenceError", "Invalid native member path", "INVALID_REFERENCE")
}

private func invalidFunctionDefinition() -> NativeExecutionError {
    NativeExecutionError("TypeError", "Invalid AST function definition", "INVALID_FUNCTION")
}

fileprivate final class NativeFunctionHandle {
    let function: NativeEvaluate.ASTFunction
    let scope: NativeEvaluate.Scope
    let context: NativeEvaluate.EvaluationContext

    init(function: NativeEvaluate.ASTFunction, scope: NativeEvaluate.Scope,
         context: NativeEvaluate.EvaluationContext) {
        self.function = function
        self.scope = scope
        self.context = context
    }
}

private struct NativeTarget {
    let typeName: String
    let selector: String
    let classMethod: Bool
    let receiver: Any?
}

private struct PreparedNativeCall {
    let target: NativeTarget
    let selector: String
    let inspection: NativeMethodInspection
    let runtime: NativeInvocationRuntime
}

private enum EvaluationOutcome {
    case value(NativeValue)
    case returned(NativeValue)

    var result: NativeValue {
        switch self {
        case .value(let value), .returned(let value): return value
        }
    }

    var isReturn: Bool {
        if case .returned = self { return true }
        return false
    }
}

fileprivate struct NativeRuntimeEntry {
    let key: String
    let value: NativeValue
}

fileprivate indirect enum NativeValue {
    case null
    case boolean(Bool)
    case number(NSNumber)
    case string(String)
    case array([NativeValue])
    case object([NativeRuntimeEntry])
    case function(NativeEvaluate.ASTFunction)
    case deferred(NativeEvaluate.DeferredResult)
    case nativeType(String)
    case external(Any, publicType: String?)

    static func wrap(_ value: Any, context: inout NativeEvaluate.EvaluationContext?) -> NativeValue {
        if let handle = value as? NativeFunctionHandle {
            let owner = context ?? NativeEvaluate.EvaluationContext()
            context = owner
            owner.retainedHandles.append(handle)
            return .function(handle.function)
        }
        if let function = value as? NativeEvaluate.ASTFunction { return .function(function) }
        if value is NSNull { return .null }
        if let number = value as? NSNumber {
            return CFGetTypeID(number) == CFBooleanGetTypeID() ? .boolean(number.boolValue) : .number(number)
        }
        if Mirror(reflecting: value).displayStyle == .class { return .external(value, publicType: nil) }
        if let string = value as? String { return .string(string) }
        return .external(value, publicType: nil)
    }

    func nativeArgument() throws -> Any {
        switch self {
        case .null: return NSNull()
        case .boolean(let value): return NSNumber(value: value)
        case .number(let value): return value
        case .string(let value): return value as NSString
        case .array(let values): return try values.map { try $0.nativeArgument() }
        case .object(let entries):
            var result: [String: Any] = [:]
            result.reserveCapacity(entries.count)
            for entry in entries { result[entry.key] = try entry.value.nativeArgument() }
            return result
        case .function:
            throw NativeExecutionError("NotSupportedError", "Native callbacks are unavailable", "UNSUPPORTED_CALLBACK")
        case .deferred:
            throw NativeExecutionError("NotSupportedError", "Deferred values cannot be native arguments", "UNSUPPORTED_ASYNC_ARGUMENT")
        case .nativeType: return NSNull()
        case .external(let value, _): return value
        }
    }

    var foundationValue: Any? { try? foundationValue(nested: false, context: nil) }

    func foundationValue(context: NativeEvaluate.EvaluationContext?) throws -> Any? {
        try foundationValue(nested: false, context: context)
    }

    private func foundationValue(nested: Bool, context: NativeEvaluate.EvaluationContext?) throws -> Any? {
        switch self {
        case .null: return nested ? NSNull() : nil
        case .boolean(let value): return value
        case .number(let value): return value
        case .string(let value): return value
        case .array(let values): return try values.map { try $0.foundationValue(nested: true, context: context) ?? NSNull() }
        case .object(let entries):
            var object: [String: Any] = [:]
            object.reserveCapacity(entries.count)
            for entry in entries { object[entry.key] = try entry.value.foundationValue(nested: true, context: context) ?? NSNull() }
            return object
        case .function(let function):
            guard let scope = function.scope, let context else { return function }
            return NativeFunctionHandle(function: function, scope: scope, context: context)
        case .nativeType: return nil
        case .external(let value, _): return value
        case .deferred:
            throw NativeExecutionError("TypeError", "Deferred value was not resolved", "UNRESOLVED_ASYNC_RESULT")
        }
    }
}
