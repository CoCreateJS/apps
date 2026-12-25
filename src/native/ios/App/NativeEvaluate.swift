import CoreFoundation
import Foundation

struct NativeEvaluate {
    func evaluate(_ json: String, initialBindings: [String: Any] = [:]) async throws -> Any? {
        try await evaluate(NativeASTDecoder.decode(json), initialBindings: initialBindings)
    }

    func evaluate(_ ast: NativeASTValue, initialBindings: [String: Any] = [:]) async throws -> Any? {
        var values: [String: NativeValue] = [:]
        for (name, value) in initialBindings { values[name] = NativeValue.wrap(value) }
        let root = Scope(parent: nil, values: values)
        return try await evaluateNode(ast, in: root).result.foundationValue
    }

    private func evaluateNode(_ ast: NativeASTValue, in scope: Scope) async throws -> EvaluationOutcome {
        try Task.checkCancellation()
        switch ast {
        case .null: return .value(.null)
        case .boolean(let value): return .value(.boolean(value))
        case .number(let value): return .value(.number(value))
        case .string(let value):
            return .value(value.first == "$" ? try scope.resolve(String(value.dropFirst())) : .string(value))
        case .array(let items):
            var values: [NativeValue] = []
            values.reserveCapacity(items.count)
            for item in items {
                let result = try await evaluateNode(item, in: scope)
                if case .returned = result { return result }
                values.append(result.result)
            }
            return .value(.array(values))
        case .object(let entries):
            return try await evaluateObject(entries, in: scope)
        }
    }

    private func evaluateObject(_ entries: [NativeASTEntry], in parent: Scope) async throws -> EvaluationOutcome {
        let local = Scope(parent: parent, values: [:])
        var result: [NativeRuntimeEntry] = []
        result.reserveCapacity(entries.count)
        for entry in entries {
            try Task.checkCancellation()
            if entry.key == "$return" {
                let returned = try await evaluateNode(entry.value, in: local)
                return returned.isReturn ? returned : .returned(returned.result)
            }
            if entry.key.first == "$" {
                let name = String(entry.key.dropFirst())
                guard !name.isEmpty else {
                    throw NativeExecutionError("TypeError", "Invalid assignment target", "INVALID_ASSIGNMENT")
                }
                guard let binding = local.binding(name) else {
                    throw NativeExecutionError("NotSupportedError", "Native operation is unavailable", "UNSUPPORTED_OPERATION")
                }
                let value = try await evaluateNode(entry.value, in: local)
                if case .returned = value { return value }
                binding.values[name] = value.result
                result.append(NativeRuntimeEntry(key: entry.key, value: value.result))
            } else {
                let value = try await evaluateNode(entry.value, in: local)
                if case .returned = value { return value }
                local.values[entry.key] = value.result
                result.append(NativeRuntimeEntry(key: entry.key, value: value.result))
            }
        }
        return .value(.object(result))
    }

    private final class Scope {
        let parent: Scope?
        var values: [String: NativeValue]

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

        func resolve(_ path: String) throws -> NativeValue {
            let parts = try Self.pathParts(path)
            guard let first = parts.first, case .key(let name) = first,
                  let owner = binding(name), let initial = owner.values[name] else {
                throw NativeExecutionError("ReferenceError", "Unknown scope reference", "INVALID_REFERENCE")
            }
            var value = initial
            for part in parts.dropFirst() {
                switch (value, part) {
                case (.object(let entries), .key(let key)):
                    guard let entry = entries.last(where: { $0.key == key }) else {
                        throw NativeExecutionError("ReferenceError", "Unknown scope reference", "INVALID_REFERENCE")
                    }
                    value = entry.value
                case (.array(let values), .index(let index)) where index < values.count:
                    value = values[index]
                case (.external, _):
                    throw NativeExecutionError("NotSupportedError", "Native member access is unavailable", "UNSUPPORTED_OPERATION")
                default:
                    throw NativeExecutionError("ReferenceError", "Invalid scope reference path", "INVALID_REFERENCE")
                }
            }
            return value
        }

        private enum PathPart {
            case key(String)
            case index(Int)
        }

        private static func pathParts(_ path: String) throws -> [PathPart] {
            let bytes = Array(path.utf8)
            var parts: [PathPart] = []
            var index = 0
            while index < bytes.count {
                let start = index
                while index < bytes.count && isIdentifier(bytes[index]) { index += 1 }
                guard index > start else {
                    throw NativeExecutionError("ReferenceError", "Invalid scope reference path", "INVALID_REFERENCE")
                }
                parts.append(.key(String(decoding: bytes[start..<index], as: UTF8.self)))
                while index < bytes.count && bytes[index] == 0x5b {
                    index += 1
                    let numberStart = index
                    while index < bytes.count && (0x30...0x39).contains(bytes[index]) { index += 1 }
                    guard index > numberStart, index < bytes.count, bytes[index] == 0x5d,
                          let value = Int(String(decoding: bytes[numberStart..<index], as: UTF8.self)) else {
                        throw NativeExecutionError("ReferenceError", "Invalid scope reference path", "INVALID_REFERENCE")
                    }
                    index += 1
                    parts.append(.index(value))
                }
                if index == bytes.count { break }
                guard bytes[index] == 0x2e else {
                    throw NativeExecutionError("ReferenceError", "Invalid scope reference path", "INVALID_REFERENCE")
                }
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

private struct NativeRuntimeEntry {
    let key: String
    let value: NativeValue
}

private indirect enum NativeValue {
    case null
    case boolean(Bool)
    case number(NSNumber)
    case string(String)
    case array([NativeValue])
    case object([NativeRuntimeEntry])
    case external(Any)

    static func wrap(_ value: Any) -> NativeValue {
        if value is NSNull { return .null }
        if let number = value as? NSNumber {
            return CFGetTypeID(number) == CFBooleanGetTypeID() ? .boolean(number.boolValue) : .number(number)
        }
        if let string = value as? String { return .string(string) }
        return .external(value)
    }

    var foundationValue: Any? { foundationValue(nested: false) }

    private func foundationValue(nested: Bool) -> Any? {
        switch self {
        case .null: return nested ? NSNull() : nil
        case .boolean(let value): return value
        case .number(let value): return value
        case .string(let value): return value
        case .array(let values): return values.map { $0.foundationValue(nested: true) ?? NSNull() }
        case .object(let entries):
            var object: [String: Any] = [:]
            object.reserveCapacity(entries.count)
            for entry in entries { object[entry.key] = entry.value.foundationValue(nested: true) ?? NSNull() }
            return object
        case .external(let value): return value
        }
    }
}
