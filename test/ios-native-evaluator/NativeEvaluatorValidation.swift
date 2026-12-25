import Foundation

@main
struct NativeEvaluatorValidation {
    static func main() async throws {
        try decoderPreservesOrderAndValues()
        try await evaluatorResolvesOrderedBindings()
        try await evaluatorPreservesExternalIdentityAndReturn()
        try await evaluatorReportsStructuredErrors()
        try await evaluatorChecksCancellation()
        try await concurrentEvaluationsHaveIndependentScopes()
        print("NativeEvaluatorValidation passed: 6 scenario groups")
    }

    private static func decoderPreservesOrderAndValues() throws {
        let ast = try NativeASTDecoder.decode(#"{"first":1,"nested":{"text":"A\n😀\uD83D\uDE80","yes":true,"none":null},"second":false,"first":3}"#)
        guard case .object(let entries) = ast else { fatalError("Expected ordered object") }
        require(entries.map(\.key) == ["first", "nested", "second"], "duplicate members keep first position")
        guard case .number(let duplicateValue) = entries[0].value, duplicateValue.intValue == 3,
              case .object(let nested) = entries[1].value,
              case .string("A\n😀🚀") = nested[0].value,
              case .boolean(true) = nested[1].value,
              case .null = nested[2].value,
              case .boolean(false) = entries[2].value else {
            fatalError("String escapes, Unicode, booleans, numbers, and null must retain their types")
        }
        guard case .array(let emptyArray) = try NativeASTDecoder.decode("[]"), emptyArray.isEmpty,
              case .object(let emptyObject) = try NativeASTDecoder.decode("{}"), emptyObject.isEmpty else {
            fatalError("Empty collections must decode")
        }
        for malformed in ["", "{", "[1,]", "01", "true false", #""unterminated"#] {
            do {
                _ = try NativeASTDecoder.decode(malformed)
                fatalError("Malformed JSON must reject: \(malformed)")
            } catch let error as NativeExecutionError {
                require(error.code == "INVALID_AST", "malformed JSON has a structured AST error")
            }
        }
    }

    private static func evaluatorResolvesOrderedBindings() async throws {
        let evaluator = NativeEvaluate()
        let value = try await evaluator.evaluate(#"{"first":4,"nested":{"parent":"$first"},"second":"$nested.parent","items":[1,null,3]}"#)
        guard let object = value as? [String: Any],
              object["first"] as? Double == 4,
              let nested = object["nested"] as? [String: Any], nested["parent"] as? Double == 4,
              object["second"] as? Double == 4,
              let items = object["items"] as? [Any], items.count == 3,
              items[0] as? Double == 1, items[1] is NSNull, items[2] as? Double == 3 else {
            fatalError("Sequential object bindings, parent scopes, arrays, and null must evaluate")
        }

        let assigned = try await evaluator.evaluate(#"{"count":2,"$count":3,"result":"$count"}"#)
        guard let assignment = assigned as? [String: Any],
              assignment["count"] as? Double == 2,
              assignment["$count"] as? Double == 3,
              assignment["result"] as? Double == 3 else {
            fatalError("Assignments update the existing local binding for subsequent expressions")
        }

        let nestedReference = try await evaluator.evaluate(#"{"data":{"items":[5,8]},"result":"$data.items[1]"}"#)
        require((nestedReference as? [String: Any])?["result"] as? Double == 8,
                "object and array references resolve through JSON values")
    }

    private static func evaluatorPreservesExternalIdentityAndReturn() async throws {
        let evaluator = NativeEvaluate()
        let object = NSObject()
        let result = try await evaluator.evaluate(#""$native""#, initialBindings: ["native": object])
        require((result as? NSObject) === object, "initial native bindings preserve object identity")

        let returned = try await evaluator.evaluate(#"{"before":7,"$return":"$before","$missing":1}"#)
        require(returned as? Double == 7, "return evaluates in scope and stops later entries")
        let nestedReturn = try await evaluator.evaluate(#"{"nested":{"$return":["done",null]},"$missing":1}"#)
        guard let returnedArray = nestedReturn as? [Any], returnedArray.count == 2,
              returnedArray[0] as? String == "done", returnedArray[1] is NSNull else {
            fatalError("nested return propagates its structured value to the evaluation entry")
        }
        let returnedNull = try await evaluator.evaluate(#"{"$return":null}"#)
        require(returnedNull == nil, "explicit top-level null return remains null")
    }

    private static func evaluatorReportsStructuredErrors() async throws {
        let evaluator = NativeEvaluate()
        try await expectError("INVALID_REFERENCE") {
            try await evaluator.evaluate(#""$missing""#)
        }
        try await expectError("UNSUPPORTED_OPERATION") {
            try await evaluator.evaluate(#"{"$System.Math.Max":[1,2]}"#)
        }
        try await expectError("INVALID_ASSIGNMENT") {
            try await evaluator.evaluate(#"{"$":1}"#)
        }
    }

    private static func evaluatorChecksCancellation() async throws {
        let source = "[" + Array(repeating: "0", count: 250_000).joined(separator: ",") + "]"
        let task = Task<Void, Error> {
            _ = try await NativeEvaluate().evaluate(source)
        }
        await Task.yield()
        task.cancel()
        do {
            _ = try await task.value
            fatalError("Cancelled evaluation must stop cooperatively")
        } catch is CancellationError {}
    }

    private static func concurrentEvaluationsHaveIndependentScopes() async throws {
        let evaluator = NativeEvaluate()
        async let first = evaluator.evaluate(#"{"value":"first","read":"$value"}"#)
        async let second = evaluator.evaluate(#"{"value":"second","read":"$value"}"#)
        let (left, right) = try await (first, second)
        require((left as? [String: Any])?["read"] as? String == "first", "first root scope stays isolated")
        require((right as? [String: Any])?["read"] as? String == "second", "second root scope stays isolated")
    }

    private static func require(_ condition: @autoclosure () -> Bool, _ message: String) {
        if !condition() { fatalError(message) }
    }

    private static func expectError(_ code: String, operation: () async throws -> Any?) async throws {
        do {
            _ = try await operation()
            fatalError("Expected structured evaluator error \(code)")
        } catch let error as NativeExecutionError {
            require(error.code == code, "Expected error \(code), got \(error.code ?? "none")")
        }
    }
}
