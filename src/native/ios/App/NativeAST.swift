import Foundation

enum NativeASTValue {
    case null
    case boolean(Bool)
    case number(NSNumber)
    case string(String)
    case array([NativeASTValue])
    case object([NativeASTEntry])
}

struct NativeASTEntry {
    let key: String
    var value: NativeASTValue
}

enum NativeASTDecoder {
    static func decode(_ json: String) throws -> NativeASTValue {
        var parser = Parser(bytes: Array(json.utf8))
        let value = try parser.value()
        parser.whitespace()
        guard parser.isAtEnd else { throw malformed() }
        return value
    }

    private static func malformed() -> NativeExecutionError {
        NativeExecutionError("SyntaxError", "Malformed AST JSON", "INVALID_AST")
    }

    private struct Parser {
        let bytes: [UInt8]
        var index = 0

        var isAtEnd: Bool { index == bytes.count }

        mutating func whitespace() {
            while index < bytes.count && [0x20, 0x09, 0x0a, 0x0d].contains(bytes[index]) {
                index += 1
            }
        }

        mutating func value() throws -> NativeASTValue {
            whitespace()
            guard index < bytes.count else { throw NativeASTDecoder.malformed() }
            switch bytes[index] {
            case 0x6e: try literal("null"); return .null
            case 0x74: try literal("true"); return .boolean(true)
            case 0x66: try literal("false"); return .boolean(false)
            case 0x22: return .string(try string())
            case 0x5b: return try array()
            case 0x7b: return try object()
            case 0x2d, 0x30...0x39: return try number()
            default: throw NativeASTDecoder.malformed()
            }
        }

        mutating func literal(_ text: String) throws {
            let expected = Array(text.utf8)
            guard index + expected.count <= bytes.count,
                  Array(bytes[index..<(index + expected.count)]) == expected else {
                throw NativeASTDecoder.malformed()
            }
            index += expected.count
        }

        mutating func string() throws -> String {
            let start = index
            index += 1
            while index < bytes.count {
                if bytes[index] == 0x22 {
                    index += 1
                    let data = Data(bytes[start..<index])
                    guard let value = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as? String else {
                        throw NativeASTDecoder.malformed()
                    }
                    return value
                }
                if bytes[index] == 0x5c {
                    index += 1
                    guard index < bytes.count else { throw NativeASTDecoder.malformed() }
                }
                index += 1
            }
            throw NativeASTDecoder.malformed()
        }

        mutating func number() throws -> NativeASTValue {
            let start = index
            if bytes[index] == 0x2d { index += 1 }
            guard index < bytes.count else { throw NativeASTDecoder.malformed() }
            if bytes[index] == 0x30 {
                index += 1
                if index < bytes.count && (0x30...0x39).contains(bytes[index]) { throw NativeASTDecoder.malformed() }
            } else {
                guard (0x31...0x39).contains(bytes[index]) else { throw NativeASTDecoder.malformed() }
                while index < bytes.count && (0x30...0x39).contains(bytes[index]) { index += 1 }
            }
            if index < bytes.count && bytes[index] == 0x2e {
                index += 1
                let fraction = index
                while index < bytes.count && (0x30...0x39).contains(bytes[index]) { index += 1 }
                guard index > fraction else { throw NativeASTDecoder.malformed() }
            }
            if index < bytes.count && (bytes[index] == 0x65 || bytes[index] == 0x45) {
                index += 1
                if index < bytes.count && (bytes[index] == 0x2b || bytes[index] == 0x2d) { index += 1 }
                let exponent = index
                while index < bytes.count && (0x30...0x39).contains(bytes[index]) { index += 1 }
                guard index > exponent else { throw NativeASTDecoder.malformed() }
            }
            let data = Data(bytes[start..<index])
            guard let parsed = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as? NSNumber,
                  parsed.doubleValue.isFinite else {
                throw NativeASTDecoder.malformed()
            }
            return .number(parsed)
        }

        mutating func array() throws -> NativeASTValue {
            index += 1
            whitespace()
            if consume(0x5d) { return .array([]) }
            var values: [NativeASTValue] = []
            while true {
                values.append(try value())
                whitespace()
                if consume(0x5d) { return .array(values) }
                guard consume(0x2c) else { throw NativeASTDecoder.malformed() }
            }
        }

        mutating func object() throws -> NativeASTValue {
            index += 1
            whitespace()
            if consume(0x7d) { return .object([]) }
            var entries: [NativeASTEntry] = []
            while true {
                whitespace()
                guard index < bytes.count && bytes[index] == 0x22 else { throw NativeASTDecoder.malformed() }
                let key = try string()
                whitespace()
                guard consume(0x3a) else { throw NativeASTDecoder.malformed() }
                let value = try self.value()
                if let duplicate = entries.firstIndex(where: { $0.key == key }) {
                    entries[duplicate].value = value
                } else {
                    entries.append(NativeASTEntry(key: key, value: value))
                }
                whitespace()
                if consume(0x7d) { return .object(entries) }
                guard consume(0x2c) else { throw NativeASTDecoder.malformed() }
            }
        }

        mutating func consume(_ byte: UInt8) -> Bool {
            guard index < bytes.count && bytes[index] == byte else { return false }
            index += 1
            return true
        }
    }
}
