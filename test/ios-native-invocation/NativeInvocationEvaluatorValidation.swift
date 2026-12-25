import Foundation

@main
struct NativeInvocationEvaluatorValidation {
    static func main() async throws {
        try await staticAndChainedCalls()
        try await authorizationAndInheritedSurface()
        try await nativePropertyAccess()
        try await objectIdentityAndErrors()
        print("NativeInvocationEvaluatorValidation passed: 4 scenario groups")
    }

    private static func staticAndChainedCalls() async throws {
        let authorization = try NativeAuthorization(entries: [
            "NSString", "NSString.stringWithString:", "NSString.length", "NSString.stringByAppendingString:"
        ])
        let evaluator = NativeEvaluate(authorization: authorization)
        let direct = try await evaluator.evaluate(#"{"$NSString.stringWithString:":["native"]}"#)
        require((direct as? NSString) == "native", "authorized static factory invocation")

        let result = try await evaluator.evaluate(#"{"text":{"$NSString.stringWithString:":["native"]},"length":"$text.length","appended":{"$text.stringByAppendingString:":[" call"]}}"#)
        guard let object = result as? [String: Any],
              (object["length"] as? NSNumber)?.intValue == 6,
              (object["appended"] as? NSString) == "native call" else {
            fatalError("Named native intermediates and chained instance calls must resolve")
        }
    }

    private static func authorizationAndInheritedSurface() async throws {
        let denied = NativeEvaluate(authorization: try NativeAuthorization(entries: ["NSString"]))
        try await expectError("NATIVE_AUTHORIZATION") {
            try await denied.evaluate(#"{"$NSString.stringWithString:":["blocked"]}"#)
        }

        let object = NSObject()
        let authorization = try NativeAuthorization(entries: ["NSObject", "NSObject.description"])
        let evaluator = NativeEvaluate(authorization: authorization)
        let description = try await evaluator.evaluate(#""$object.description""#, initialBindings: ["object": object])
        require(description is NSString, "inherited NSObject method is authorized on its public declaration")
    }

    private static func nativePropertyAccess() async throws {
        let components = NSURLComponents()
        let authorization = try NativeAuthorization(entries: [
            "NSURLComponents", "NSURLComponents.scheme", "NSURLComponents.setScheme:"
        ])
        let evaluator = NativeEvaluate(authorization: authorization)
        let result = try await evaluator.evaluate(
            #"{"components":"$native","$components.scheme":"https","scheme":"$components.scheme"}"#,
            initialBindings: ["native": components]
        )
        require((result as? [String: Any])?["scheme"] as? String == "https" && components.scheme == "https",
                "getter and setter selectors use separate grants")

        let getterOnly = NativeEvaluate(authorization: try NativeAuthorization(entries: ["NSString", "NSString.length"]))
        let string = NSString(string: "read only")
        try await expectError("NATIVE_AUTHORIZATION") {
            _ = try await getterOnly.evaluate(#"{"value":"$native","$value.length":9}"#, initialBindings: ["native": string])
        }
    }

    private static func objectIdentityAndErrors() async throws {
        let authorization = try NativeAuthorization(entries: [
            "NSArray", "NSArray.arrayWithObject:",
            "NSMutableArray", "NSMutableArray.array", "NSMutableArray.addObject:",
            "NSString", "NSString.stringWithFormat:"
        ])
        let evaluator = NativeEvaluate(authorization: authorization)
        let object = NSObject()
        let array = try await evaluator.evaluate(#"{"$return":{"$NSArray.arrayWithObject:":["$native"]}}"#,
                                                 initialBindings: ["native": object])
        require(((array as? NSArray)?.firstObject as? NSObject) === object,
                "native object arguments preserve identity through Foundation collections")

        try await expectError("UNSUPPORTED_SIGNATURE") {
            _ = try await evaluator.evaluate(#"{"$NSString.stringWithFormat:":["%d",1]}"#)
        }
        try await expectError("NATIVE_INVOCATION_EXCEPTION") {
            _ = try await evaluator.evaluate(#"{"array":{"$NSMutableArray.array":[]},"$array.addObject:":[null]}"#)
        }
        try await expectError("UNSUPPORTED_CONSTRUCTOR") {
            _ = try await evaluator.evaluate(#"{"$NSString":[]}"#)
        }
    }

    private static func require(_ condition: @autoclosure () -> Bool, _ message: String) {
        if !condition() { fatalError(message) }
    }

    private static func expectError(_ code: String, operation: () async throws -> Any?) async throws {
        do {
            _ = try await operation()
            fatalError("Expected (code)")
        } catch let error as NativeExecutionError {
            require(error.code == code, "Expected (code), got (error.code ?? "none")")
        }
    }
}
