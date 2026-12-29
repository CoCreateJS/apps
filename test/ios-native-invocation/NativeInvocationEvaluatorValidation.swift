import Foundation

@main
struct NativeInvocationEvaluatorValidation {
    static func main() async throws {
        try await NativeEvaluate().withValidationIsolation { evaluator in
            try await staticAndChainedCalls(evaluator)
            try await authorizationAndInheritedSurface(evaluator)
            try await nativePropertyAccess(evaluator)
            try await objectIdentityAndErrors(evaluator)
        }
        print("NativeInvocationEvaluatorValidation passed: 4 scenario groups")
    }

    private static func staticAndChainedCalls(_ evaluator: isolated NativeEvaluate) async throws {
        let authorization = try NativeAuthorization(entries: [
            "NSString", "NSString.stringWithString:", "NSString.length", "NSString.stringByAppendingString:"
        ])
        let configured = NativeEvaluate(authorization: authorization)
        try await configured.withValidationIsolation { isolated in
            let direct = try await isolated.evaluate(#"{"$NSString.stringWithString:":["native"]}"#)
            require((direct as? NSString) == "native", "authorized static factory invocation")
            let result = try await isolated.evaluate(#"{"text":{"$NSString.stringWithString:":["native"]},"length":"$text.length","appended":{"$text.stringByAppendingString:":[" call"]}}"#)
            guard let object = result as? [String: Any],
                  (object["length"] as? NSNumber)?.intValue == 6,
                  (object["appended"] as? NSString) == "native call" else {
                fatalError("Named native intermediates and chained instance calls must resolve")
            }
        }
    }

    private static func authorizationAndInheritedSurface(_ evaluator: isolated NativeEvaluate) async throws {
        let denied = NativeEvaluate(authorization: try NativeAuthorization(entries: ["NSString"]))
        try await denied.withValidationIsolation { isolated in
            try await expectError("NATIVE_AUTHORIZATION", evaluator: isolated,
                                  source: #"{"$NSString.stringWithString:":["blocked"]}"#)
        }
        let authorized = NativeEvaluate(authorization: try NativeAuthorization(entries: ["NSObject", "NSObject.description"]))
        try await authorized.withValidationIsolation { isolated in
            let object = NSObject()
            let description = try await isolated.evaluate(#""$object.description""#, initialBindings: ["object": object])
            require(description is NSString, "inherited NSObject method is authorized on its public declaration")
        }
    }

    private static func nativePropertyAccess(_ evaluator: isolated NativeEvaluate) async throws {
        let authorization = try NativeAuthorization(entries: [
            "NSURLComponents", "NSURLComponents.scheme", "NSURLComponents.setScheme:"
        ])
        let configured = NativeEvaluate(authorization: authorization)
        try await configured.withValidationIsolation { isolated in
            let components = NSURLComponents()
            let result = try await isolated.evaluate(
                #"{"components":"$native","$components.scheme":"https","scheme":"$components.scheme"}"#,
                initialBindings: ["native": components]
            )
            require((result as? [String: Any])?["scheme"] as? String == "https" && components.scheme == "https",
                    "getter and setter selectors use separate grants")
        }
        let getterOnly = NativeEvaluate(authorization: try NativeAuthorization(entries: ["NSString", "NSString.length"]))
        try await getterOnly.withValidationIsolation { isolated in
            try await expectError("NATIVE_AUTHORIZATION", evaluator: isolated,
                                  source: #"{"value":"$native","$value.length":9}"#,
                                  initialBindings: ["native": NSString(string: "read only")])
        }
    }

    private static func objectIdentityAndErrors(_ evaluator: isolated NativeEvaluate) async throws {
        let authorization = try NativeAuthorization(entries: [
            "NSArray", "NSArray.arrayWithObject:",
            "NSMutableArray", "NSMutableArray.array", "NSMutableArray.addObject:",
            "NSString", "NSString.stringWithFormat:"
        ])
        let configured = NativeEvaluate(authorization: authorization)
        try await configured.withValidationIsolation { isolated in
            let object = NSObject()
            let array = try await isolated.evaluate(#"{"$return":{"$NSArray.arrayWithObject:":["$native"]}}"#,
                                                    initialBindings: ["native": object])
            require(((array as? NSArray)?.firstObject as? NSObject) === object,
                    "native object arguments preserve identity through Foundation collections")
            try await expectError("UNSUPPORTED_SIGNATURE", evaluator: isolated,
                                  source: #"{"$NSString.stringWithFormat:":["%d",1]}"#)
            try await expectError("NATIVE_INVOCATION_EXCEPTION", evaluator: isolated,
                                  source: #"{"array":{"$NSMutableArray.array":[]},"$array.addObject:":[null]}"#)
            try await expectError("UNSUPPORTED_CONSTRUCTOR", evaluator: isolated, source: #"{"$NSString":[]}"#)
        }
    }

    private static func require(_ condition: @autoclosure () -> Bool, _ message: String) {
        if !condition() { fatalError(message) }
    }

    private static func expectError(_ code: String, evaluator: isolated NativeEvaluate,
                                    source: String, initialBindings: [String: Any] = [:]) async throws {
        do {
            _ = try await evaluator.evaluate(source, initialBindings: initialBindings)
            fatalError("Expected \(code)")
        } catch let error as NativeExecutionError {
            require(error.code == code, "Expected \(code), got \(error.code ?? "none")")
        }
    }
}


extension NativeEvaluate {
    func withValidationIsolation<T: Sendable>(
        _ operation: @Sendable (isolated NativeEvaluate) async throws -> T
    ) async rethrows -> T {
        try await operation(self)
    }
}
