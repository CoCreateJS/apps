import CoreFoundation
import Foundation

struct NativeRequestContext: Sendable {
    let uuid: String
    let execute: String?
    let clientId: String?
    let frameId: String?

    var envelope: [String: Any] {
        var value: [String: Any] = ["uuid": uuid, "response": true]
        if let execute { value["execute"] = execute }
        if let clientId { value["clientId"] = clientId }
        if let frameId { value["frameId"] = frameId }
        return value
    }
}

struct NativeExecutionError: Error, Sendable {
    let name: String
    let message: String
    let code: String?

    init(_ name: String, _ message: String, _ code: String? = nil) {
        self.name = name
        self.message = message
        self.code = code
    }
}

enum NativeResponse {
    static func resolve(_ request: NativeRequestContext, _ result: Any?) throws -> String {
        var response = request.envelope
        var active = Set<ObjectIdentifier>()
        response["ios"] = try normalize(result ?? NSNull(), active: &active)
        return try encode(response)
    }

    static func reject(_ request: NativeRequestContext, _ error: NativeExecutionError) throws -> String {
        var detail: [String: Any] = ["name": error.name, "message": error.message]
        if let code = error.code { detail["code"] = code }
        var response = request.envelope
        response["error"] = detail
        return try encode(response)
    }

    private static func normalize(_ value: Any, active: inout Set<ObjectIdentifier>) throws -> Any {
        if value is NSNull { return NSNull() }
        if let string = value as? String { return string }
        if let character = value as? Character { return String(character) }
        if let number = value as? NSNumber {
            if CFGetTypeID(number) != CFBooleanGetTypeID() && !number.doubleValue.isFinite {
                throw NativeExecutionError("TypeError", "Native result is not JSON serializable", "INVALID_NATIVE_RESULT")
            }
            return number
        }
        if let array = value as? NSArray {
            let identity = ObjectIdentifier(array)
            guard active.insert(identity).inserted else {
                throw NativeExecutionError("TypeError", "Native result is not JSON serializable", "INVALID_NATIVE_RESULT")
            }
            defer { active.remove(identity) }
            return try array.map { try normalize($0, active: &active) }
        }
        if let dictionary = value as? NSDictionary {
            let identity = ObjectIdentifier(dictionary)
            guard active.insert(identity).inserted else {
                throw NativeExecutionError("TypeError", "Native result is not JSON serializable", "INVALID_NATIVE_RESULT")
            }
            defer { active.remove(identity) }
            var result: [String: Any] = [:]
            for key in dictionary.allKeys {
                guard let key = key as? String, let item = dictionary.object(forKey: key) else {
                    throw NativeExecutionError("TypeError", "Native result object keys must be strings", "INVALID_NATIVE_RESULT")
                }
                result[key] = try normalize(item, active: &active)
            }
            return result
        }
        throw NativeExecutionError("TypeError", "Native result is not JSON serializable", "INVALID_NATIVE_RESULT")
    }

    private static func encode(_ value: [String: Any]) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: value)
        guard let result = String(data: data, encoding: .utf8) else {
            throw NativeExecutionError("TypeError", "Native response encoding failed", "INVALID_NATIVE_RESULT")
        }
        return result
    }
}
