import Foundation

@main
struct NativeEvaluatorValidation {
    static func main() async throws {
        guard CommandLine.arguments.count == 2 else {
            fatalError("Expected shared native AST conformance fixture path")
        }
        try await runSharedConformance(at: URL(fileURLWithPath: CommandLine.arguments[1]))
        try await NativeEvaluate().withValidationIsolation { evaluator in
            try decoderPreservesOrderAndValues()
            try await evaluatorResolvesOrderedBindings(evaluator)
            try await evaluatorResolvesNumericIndexBoundaries(evaluator)
            try await evaluatorPreservesExternalIdentityAndReturn(evaluator)
            try await evaluatorReportsStructuredErrors(evaluator)
            try await evaluatorDispatchesAuthorizedNativeCalls(evaluator)
            try await evaluatorAuthorizesDeclaringTypesAndProperties(evaluator)
            try await evaluatorChecksCancellation(evaluator)
            try await concurrentEvaluationsHaveIndependentScopes(evaluator)
            try await evaluatorCreatesFunctionsWithoutRunningTheirBodies(evaluator)
            try await evaluatorValidatesFunctionDeclarations(evaluator)
            try await evaluatorBindsFunctionArgumentsAndEvaluatesThemInOrder(evaluator)
            try await evaluatorPreservesLexicalClosuresAndCapturedUpdates(evaluator)
            try await evaluatorSupportsNestedAndEscapingClosures(evaluator)
            try await evaluatorBindsReceiversAndPreservesIdentity(evaluator)
            try await evaluatorContainsFunctionReturns(evaluator)
            try await evaluatorInvokesAuthorizedNativeMethodsFromFunctions(evaluator)
            try await evaluatorRejectsFunctionsAtNativeAndResponseBoundaries(evaluator)
            try await evaluatorReleasesUnreachableClosuresAndPreservesEscapes(evaluator)
            try await evaluatorChecksCancellationInsideFunctionBodies(evaluator)
            try await concurrentFunctionEvaluationsHaveIndependentScopes(evaluator)
            try await evaluatorSupportsRecursiveInvocation(evaluator)
            try await evaluatorValidatesAndInvokesAsyncFunctions(evaluator)
            try await evaluatorResolvesNestedAndRepeatedDeferredValues(evaluator)
            try await evaluatorPreservesAsyncScopeReceiverAndIdentity(evaluator)
            try await evaluatorResolvesAsyncArraysAndObjects(evaluator)
            try await evaluatorPropagatesAsyncErrorsAndAuthorization(evaluator)
            try await evaluatorCancelsOwnedAsyncWork(evaluator)
            try await evaluatorSupportsConcurrentAsyncRootsAndResponses(evaluator)
        }
        print("NativeEvaluatorValidation passed: 22 existing and 7 asynchronous scenario groups")
    }

    private static func runSharedConformance(at url: URL) async throws {
        let source = try String(contentsOf: url, encoding: .utf8)
        try await NativeEvaluate().withValidationIsolation { evaluator in
            guard case .object(let fixture) = try NativeASTDecoder.decode(source),
                  case .string("cocreate-native-ast-conformance/v1")? = fixture.last(where: { $0.key == "format" })?.value,
                  case .array(let cases)? = fixture.last(where: { $0.key == "cases" })?.value,
                  case .array(let proposed)? = fixture.last(where: { $0.key == "proposedStructuredReferences" })?.value else {
                fatalError("Invalid shared native AST conformance fixture")
            }
            for item in cases {
                guard case .object(let fields) = item,
                      case .string(let name)? = fields.last(where: { $0.key == "id" })?.value,
                      let ast = fields.last(where: { $0.key == "ast" })?.value else {
                    fatalError("Invalid shared conformance case")
                }
                if let errorObject = fields.last(where: { $0.key == "expectedError" })?.value {
                    guard case .object(let errors) = errorObject,
                          case .string(let expectedCode)? = errors.last(where: { $0.key == "ios" })?.value else {
                        fatalError("Invalid shared error expectation: \(name)")
                    }
                    do {
                        _ = try await evaluator.evaluate(ast)
                        fatalError("Expected \(expectedCode): shared fixture \(name)")
                    } catch let error as NativeExecutionError {
                        require(error.code == expectedCode, "shared conformance \(name) error classification")
                    }
                    continue
                }
                guard let expected = fields.last(where: { $0.key == "expected" })?.value else {
                    fatalError("Missing expected result: \(name)")
                }
                let bindings = fields.last(where: { $0.key == "initialBindings" })?.value
                let actual = try await evaluator.evaluate(ast, initialBindings: fixtureBindings(bindings))
                require(fixtureMatches(actual, expected), "shared conformance \(name)")
            }

            var expectedDifferences = 0
            for item in proposed {
                guard case .object(let fields) = item,
                      case .string(let name)? = fields.last(where: { $0.key == "id" })?.value,
                      let ast = fields.last(where: { $0.key == "ast" })?.value else {
                    fatalError("Invalid proposed structured reference case")
                }
                if let expectedError = fields.last(where: { $0.key == "expectedError" })?.value {
                    guard case .object(let errors) = expectedError,
                          case .string(let expectedCode)? = errors.last(where: { $0.key == "ios" })?.value else {
                        fatalError("Invalid proposed error expectation: \(name)")
                    }
                    do {
                        _ = try await evaluator.evaluate(ast)
                        fatalError("Expected \(expectedCode): proposed structured reference \(name)")
                    } catch let error as NativeExecutionError {
                        require(error.code == expectedCode, "proposed structured reference \(name) error classification")
                    }
                } else if case .string(let expectedCode)? = fields.last(where: { $0.key == "iosExpectedFailure" })?.value {
                    do {
                        _ = try await evaluator.evaluate(ast)
                        fatalError("Expected current iOS difference \(expectedCode): proposed structured reference \(name)")
                    } catch let error as NativeExecutionError {
                        require(error.code == expectedCode, "proposed structured reference \(name) current iOS classification")
                        expectedDifferences += 1
                    }
                } else if let expected = fields.last(where: { $0.key == "expected" })?.value {
                    let actual = try await evaluator.evaluate(ast)
                    require(fixtureMatches(actual, expected), "proposed structured reference \(name)")
                } else {
                    fatalError("Proposed structured reference has no expectation: \(name)")
                }
            }
            print("Shared AST fixture passed: \(cases.count) current cases; \(proposed.count - expectedDifferences) proposed cases matched; " +
                  "\(expectedDifferences) documented missing-reference differences reproduced")
        }
    }

    private static func fixtureBindings(_ value: NativeASTValue?) -> [String: Any] {
        guard case .object(let entries)? = value else { return [:] }
        return Dictionary(uniqueKeysWithValues: entries.map { ($0.key, fixtureObject($0.value)) })
    }

    private static func fixtureObject(_ value: NativeASTValue) -> Any {
        switch value {
        case .null: return NSNull()
        case .boolean(let value): return value
        case .number(let value): return value
        case .string(let value): return value
        case .array(let values): return values.map(fixtureObject)
        case .object(let entries):
            return Dictionary(uniqueKeysWithValues: entries.map { ($0.key, fixtureObject($0.value)) })
        }
    }

    private static func fixtureMatches(_ actual: Any?, _ expected: NativeASTValue) -> Bool {
        switch expected {
        case .null: return actual == nil || actual is NSNull
        case .boolean(let value):
            guard let number = actual as? NSNumber else { return false }
            return CFGetTypeID(number) == CFBooleanGetTypeID() && number.boolValue == value
        case .number(let value): return (actual as? NSNumber)?.doubleValue == value.doubleValue
        case .string(let value): return actual as? String == value
        case .array(let values):
            guard let actualValues = actual as? [Any], actualValues.count == values.count else { return false }
            return zip(actualValues, values).allSatisfy { fixtureMatches($0.0, $0.1) }
        case .object(let entries):
            guard let actualValues = actual as? [String: Any], actualValues.count == entries.count else { return false }
            return entries.allSatisfy { fixtureMatches(actualValues[$0.key], $0.value) }
        }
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

    private static func evaluatorResolvesOrderedBindings(_ evaluator: isolated NativeEvaluate) async throws {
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

        let dottedArrayIndex = try await evaluator.evaluate(
            #"{"items":["zero","one"],"result":"$items.0","$return":"$result"}"#
        )
        require(dottedArrayIndex as? String == "zero", "numeric dotted array indexes resolve like bracket indexes")

        let nullRoot = try await evaluator.evaluate(#""$data""#, initialBindings: ["data": NSNull()])
        require(nullRoot == nil, "a direct null root reference remains null")
        let nullRootIndex = try await evaluator.evaluate(#""$data[0]""#, initialBindings: ["data": NSNull()])
        require(nullRootIndex as? String == "$data[0]", "a null root with an array path remains unresolved")

        let nullShadow = try await evaluator.evaluate(
            #"{"value":{"name":"parent"},"nested":{"value":null,"result":"$value.name"}}"#
        )
        let shadowObject = nullShadow as? [String: Any]
        let nestedShadow = shadowObject?["nested"] as? [String: Any]
        require(nestedShadow?["result"] as? String == "$value.name",
                "a local null binding shadows a non-null parent while preserving the unresolved path")
    }

    private static func evaluatorResolvesNumericIndexBoundaries(_ evaluator: isolated NativeEvaluate) async throws {
        func returnedPath(_ path: String, items: NativeASTValue = .array([.number(NSNumber(value: 10)), .number(NSNumber(value: 20))])) throws -> NativeASTValue {
            .object([
                NativeASTEntry(key: "items", value: items),
                NativeASTEntry(key: "$return", value: .string(path))
            ])
        }

        let maxIndex = String(Int.max)
        let oversizedIndex = String(repeating: "9", count: 80)
        let longLeadingZeroIndex = String(repeating: "0", count: 80) + "1"
        let indexZero = try await evaluator.evaluate(returnedPath("$items[0]"))
        require((indexZero as? NSNumber)?.intValue == 10, "numeric reference index zero resolves")
        let lastIndex = try await evaluator.evaluate(returnedPath("$items[1]"))
        require((lastIndex as? NSNumber)?.intValue == 20, "last valid numeric reference index resolves")
        let outOfRange = try await evaluator.evaluate(returnedPath("$items[2]"))
        require(outOfRange as? String == "$items[2]", "representable out-of-range bracket index remains unresolved")
        let intMaxIndex = try await evaluator.evaluate(returnedPath("$items[\(maxIndex)]"))
        require(intMaxIndex as? String == "$items[\(maxIndex)]", "Int.max bracket index remains unresolved")
        let hugeBracketIndex = try await evaluator.evaluate(returnedPath("$items[\(oversizedIndex)]"))
        require(hugeBracketIndex as? String == "$items[\(oversizedIndex)]", "oversized bracket index remains unresolved")
        let hugeDottedIndex = try await evaluator.evaluate(returnedPath("$items.\(oversizedIndex)"))
        require(hugeDottedIndex as? String == "$items.\(oversizedIndex)", "oversized dotted array index remains unresolved")
        let leadingZeroIndex = try await evaluator.evaluate(returnedPath("$items[0001]"))
        require((leadingZeroIndex as? NSNumber)?.intValue == 20, "representable leading-zero bracket index resolves")
        let longLeadingZeroBracketIndex = try await evaluator.evaluate(returnedPath("$items[\(longLeadingZeroIndex)]"))
        require((longLeadingZeroBracketIndex as? NSNumber)?.intValue == 20,
                "long leading-zero bracket index resolves by numeric value")
        let longLeadingZeroDottedIndex = try await evaluator.evaluate(returnedPath("$items.\(longLeadingZeroIndex)"))
        require((longLeadingZeroDottedIndex as? NSNumber)?.intValue == 20,
                "long leading-zero dotted index resolves by numeric value")

        let numericObjectKey = "object.\(oversizedIndex)"
        let numericKeyAST = NativeASTValue.object([
            NativeASTEntry(key: "object", value: .object([
                NativeASTEntry(key: oversizedIndex, value: .string("preserved"))
            ])),
            NativeASTEntry(key: "$return", value: .string("$\(numericObjectKey)"))
        ])
        let numericKeyResult = try await evaluator.evaluate(numericKeyAST)
        require(numericKeyResult as? String == "preserved", "oversized dotted numeric object key remains a key")

        let nestedItems = NativeASTValue.array([.array([.number(NSNumber(value: 4))])])
        let nestedReference = try returnedPath("$items[0][\(oversizedIndex)]", items: nestedItems)
        let nestedResult = try await evaluator.evaluate(nestedReference)
        require(nestedResult as? String == "$items[0][\(oversizedIndex)]",
                "nested oversized index preserves the complete original reference")

        for malformed in ["$items[]", "$items[1x]", "$items[-1]"] {
            do {
                _ = try await evaluator.evaluate(returnedPath(malformed))
                fatalError("Malformed numeric reference index must reject: \(malformed)")
            } catch let error as NativeExecutionError {
                require(error.code == "INVALID_REFERENCE", "malformed numeric reference index classification")
            }
        }
    }

    private static func evaluatorPreservesExternalIdentityAndReturn(_ evaluator: isolated NativeEvaluate) async throws {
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

    private static func evaluatorReportsStructuredErrors(_ evaluator: isolated NativeEvaluate) async throws {
        try await expectError("INVALID_REFERENCE", evaluator: evaluator, source: #""$missing""#)
        try await expectError("NATIVE_AUTHORIZATION", evaluator: evaluator, source: #""$native.value""#,
                              initialBindings: ["native": NSDictionary(object: NSNumber(value: 7), forKey: "value" as NSString)])
        try await expectError("INVALID_REFERENCE", evaluator: evaluator, source: #""$native[0]""#,
                              initialBindings: ["native": NSArray(object: NSNumber(value: 7))])
        try await expectError("NATIVE_AUTHORIZATION", evaluator: evaluator, source: #"{"$System.Math.Max":[1,2]}"#)
        let fixtureRuntime = NativeEvaluate(invocationRuntime: InvocationFixtureRuntime())
        try await fixtureRuntime.withValidationIsolation { isolated in
            try await expectError("NATIVE_AUTHORIZATION", evaluator: isolated, source: #"{"$Fixture.Tools":[]}"#)
        }
        try await expectError("INVALID_ASSIGNMENT", evaluator: evaluator, source: #"{"$":1}"#)
    }

    private static func evaluatorDispatchesAuthorizedNativeCalls(_ evaluator: isolated NativeEvaluate) async throws {
        let authorization = try NativeAuthorization(entries: [
            "Fixture.Tools", "Fixture.Tools.echo:",
            "Fixture.Box", "Fixture.Box.name", "Fixture.Box.setName:", "Fixture.Box.child"
        ])
        let configured = NativeEvaluate(authorization: authorization, invocationRuntime: InvocationFixtureRuntime())
        try await configured.withValidationIsolation { evaluator in
        let box = InvocationFixtureObject(name: "before")
        let child = InvocationFixtureObject(name: "child")
        box.child = child
        let staticResult = try await evaluator.evaluate(#"{"$Fixture.Tools.echo:":["value"]}"#)
        require(staticResult as? String == "value",
                "authorized static method uses the existing native operation path")

        let chained = try await evaluator.evaluate(#""$box.child.name""#, initialBindings: ["box": box])
        require(chained as? String == "child", "instance getter chaining retains the approved native surface")
        let assigned = try await evaluator.evaluate(
            #"{"box":"$native","$box.name":"after","value":"$box.name"}"#,
            initialBindings: ["native": box]
        )
        require((assigned as? [String: Any])?["value"] as? String == "after" && box.name == "after",
                "property assignment uses its separately authorized setter and returns the assigned value")

        try await expectError("NATIVE_AUTHORIZATION", evaluator: evaluator,
                              source: #""$object.name""#, initialBindings: ["object": NSObject()])

        let identity = try await evaluator.evaluate(#"{"$return":{"$Fixture.Tools.echo:":["$native"]}}"#, initialBindings: ["native": box])
        require((identity as? InvocationFixtureObject) === box,
                "native method arguments and results preserve object identity")
        }
    }

    private static func evaluatorAuthorizesDeclaringTypesAndProperties(_ evaluator: isolated NativeEvaluate) async throws {
        let getterOnly = try NativeAuthorization(entries: ["Fixture.Box", "Fixture.Box.name"])
        let deniedSetter = NativeEvaluate(authorization: getterOnly, invocationRuntime: InvocationFixtureRuntime())
        try await deniedSetter.withValidationIsolation { isolated in
            try await expectError("NATIVE_AUTHORIZATION", evaluator: isolated,
                                  source: #"{"box":"$native","$box.name":"blocked"}"#,
                                  initialBindings: ["native": InvocationFixtureObject(name: "safe")])
        }
        let readOnly = try NativeAuthorization(entries: ["Fixture.ReadOnly", "Fixture.ReadOnly.name"])
        let readOnlyEvaluator = NativeEvaluate(authorization: readOnly, invocationRuntime: InvocationFixtureRuntime())
        try await readOnlyEvaluator.withValidationIsolation { isolated in
            try await expectError("NATIVE_AUTHORIZATION", evaluator: isolated,
                                  source: #"{"object":"$native","$object.name":"blocked"}"#,
                                  initialBindings: ["native": InvocationFixtureObject(name: "safe")])
        }
        let absentSetterGrant = try NativeAuthorization(entries: [
            "Fixture.ReadOnly", "Fixture.ReadOnly.name", "Fixture.ReadOnly.setName:"
        ])
        let missingSetter = NativeEvaluate(authorization: absentSetterGrant, invocationRuntime: InvocationFixtureRuntime())
        try await missingSetter.withValidationIsolation { isolated in
            try await expectError("NATIVE_MEMBER_NOT_FOUND", evaluator: isolated,
                                  source: #"{"object":"$native","$object.name":"blocked"}"#,
                                  initialBindings: ["native": InvocationFixtureObject(name: "safe")])
        }

        let inherited = try NativeAuthorization(entries: [
            "Fixture.Child", "Fixture.Child.label", "Fixture.Base", "Fixture.Base.label"
        ])
        let inheritedEvaluator = NativeEvaluate(authorization: inherited, invocationRuntime: InvocationFixtureRuntime())
        try await inheritedEvaluator.withValidationIsolation { isolated in
            let box = InvocationFixtureObject(name: "safe")
            let label = try await isolated.evaluate(#""$object.label""#, initialBindings: ["object": box])
            require(label as? String == "inherited", "inherited invocation checks requested and declaring grants")
        }
        let missingDeclaring = try NativeAuthorization(entries: ["Fixture.Child", "Fixture.Child.label"])
        let deniedInherited = NativeEvaluate(authorization: missingDeclaring, invocationRuntime: InvocationFixtureRuntime())
        try await deniedInherited.withValidationIsolation { isolated in
            try await expectError("NATIVE_AUTHORIZATION", evaluator: isolated,
                                  source: #""$object.label""#,
                                  initialBindings: ["object": InvocationFixtureObject(name: "safe")])
        }
        let construction = NativeEvaluate(authorization: getterOnly, invocationRuntime: InvocationFixtureRuntime())
        try await construction.withValidationIsolation { isolated in
            try await expectError("UNSUPPORTED_CONSTRUCTOR", evaluator: isolated, source: #"{"$Fixture.Box":[]}"#)
        }
        let invocationFailure = NativeEvaluate(
            authorization: try NativeAuthorization(entries: ["Fixture.Tools", "Fixture.Tools.fail"]),
            invocationRuntime: InvocationFixtureRuntime()
        )
        try await invocationFailure.withValidationIsolation { isolated in
            try await expectError("NATIVE_INVOCATION_EXCEPTION", evaluator: isolated, source: #"{"$Fixture.Tools.fail":[]}"#)
        }
    }

    private static func evaluatorChecksCancellation(_ evaluator: isolated NativeEvaluate) async throws {
        let body = "[" + Array(repeating: "0", count: 1_000_000).joined(separator: ",") + "]"
        let context = NativeRequestContext(uuid: "cancel-root", execute: "apps.ios", clientId: nil, frameId: nil)
        let request = #"{"uuid":"cancel-root","execute":"apps.ios","ios":\#(body)}"#
        let task = Task.detached(priority: .userInitiated) {
            _ = try await evaluator.evaluateResponse(request, context: context)
        }
        let cancellation = Task.detached {
            try? await Task.sleep(nanoseconds: 1_000_000)
            task.cancel()
        }
        do {
            _ = try await task.value
            fatalError("Cancelled evaluation must stop cooperatively")
        } catch is CancellationError {}
        await cancellation.value
    }

    private static func concurrentEvaluationsHaveIndependentScopes(_ evaluator: isolated NativeEvaluate) async throws {
        let firstContext = NativeRequestContext(uuid: "first", execute: "apps.ios", clientId: nil, frameId: nil)
        let secondContext = NativeRequestContext(uuid: "second", execute: "apps.ios", clientId: nil, frameId: nil)
        async let first = evaluator.evaluateResponse(
            #"{"uuid":"first","execute":"apps.ios","ios":{"value":"first","read":"$value"}}"#,
            context: firstContext
        )
        async let second = evaluator.evaluateResponse(
            #"{"uuid":"second","execute":"apps.ios","ios":{"value":"second","read":"$value"}}"#,
            context: secondContext
        )
        let (left, right) = try await (first, second)
        let firstResponse = try JSONSerialization.jsonObject(with: Data(left.utf8)) as? [String: Any]
        let secondResponse = try JSONSerialization.jsonObject(with: Data(right.utf8)) as? [String: Any]
        require(firstResponse?["uuid"] as? String == "first" && (firstResponse?["ios"] as? [String: Any])?["read"] as? String == "first",
                "first root scope and response correlation stay isolated")
        require(secondResponse?["uuid"] as? String == "second" && (secondResponse?["ios"] as? [String: Any])?["read"] as? String == "second",
                "second root scope and response correlation stay isolated")
    }

    private static func evaluatorCreatesFunctionsWithoutRunningTheirBodies(_ evaluator: isolated NativeEvaluate) async throws {
        let result = try await evaluator.evaluate(
            #"{"fn":{"$function":{"body":"$missing"}}}"#
        )
        require((result as? [String: Any])?["fn"] != nil,
                "function creation captures the body without evaluating it")
    }

    private static func evaluatorValidatesFunctionDeclarations(_ evaluator: isolated NativeEvaluate) async throws {
        for declaration in [
            #"{"$function":null}"#,
            #"{"$function":{"params":[]}}"#,
            #"{"$function":{"body":1,"params":"value"}}"#,
            #"{"$function":{"body":1,"params":["value",2]}}"#,
            #"{"$function":{"body":1,"async":false}}"#
        ] {
        try await expectError("INVALID_FUNCTION", evaluator: evaluator, source: declaration)
        }

        let nullParameters = try await evaluator.evaluate(
            #"{"fn":{"$function":{"params":null,"body":7}},"empty":{"$fn":[]},"single":{"$fn":3}}"#
        )
        require((nullParameters as? [String: Any])?["empty"] as? Double == 7 &&
                (nullParameters as? [String: Any])?["single"] as? Double == 7,
                "null parameter declarations are accepted like omitted parameters")
    }

    private static func evaluatorBindsFunctionArgumentsAndEvaluatesThemInOrder(_ evaluator: isolated NativeEvaluate) async throws {
        let arguments = try await evaluator.evaluate(
            #"{"fn":{"$function":{"params":["$first","second"],"body":{"$return":["$first","$second"]}}},"missing":{"$fn":[4]},"extra":{"$fn":[5,6,7]}}"#
        )
        guard let values = arguments as? [String: Any],
              let missing = values["missing"] as? [Any], missing.count == 2,
              missing[0] as? Double == 4, missing[1] is NSNull,
              let extra = values["extra"] as? [Any], extra.count == 2,
              extra[0] as? Double == 5, extra[1] as? Double == 6 else {
            fatalError("parameter aliases, missing null values, and ignored extra arguments must match native semantics")
        }

        let orderedEvaluator = NativeEvaluate(
            authorization: try NativeAuthorization(entries: [
                "Fixture.Box", "Fixture.Box.name", "Fixture.Box.setName:"
            ]),
            invocationRuntime: InvocationFixtureRuntime()
        )
        try await orderedEvaluator.withValidationIsolation { isolated in
            let box = InvocationFixtureObject(name: "initial")
            let ordered = try await isolated.evaluate(
                #"{"box":"$native","fn":{"$function":{"params":["first"],"body":"$first"}},"result":{"$fn":[{"$box.name":"one"},{"$box.name":"two"},{"$box.name":"three"}]}}"#,
                initialBindings: ["native": box]
            )
            require((ordered as? [String: Any])?["result"] as? String == "one" &&
                    box.changes == ["one", "two", "three"],
                    "arguments run left to right, including evaluated extra arguments")
        }
    }

    private static func evaluatorPreservesLexicalClosuresAndCapturedUpdates(_ evaluator: isolated NativeEvaluate) async throws {
        let result = try await evaluator.evaluate(
            #"{"value":"outer","read":{"$function":{"body":"$value"}},"shadow":{"$function":{"params":["value"],"body":"$value"}},"$value":"updated","captured":{"$read":[]},"inner":{"$shadow":["parameter"]},"outer":"$value"}"#
        )
        guard let value = result as? [String: Any],
              value["captured"] as? String == "updated",
              value["inner"] as? String == "parameter",
              value["outer"] as? String == "updated" else {
            fatalError("closures must observe captured updates while parameters shadow without changing them")
        }
    }

    private static func evaluatorSupportsNestedAndEscapingClosures(_ evaluator: isolated NativeEvaluate) async throws {
        let nested = try await evaluator.evaluate(
            #"{"make":{"$function":{"params":["captured"],"body":{"$return":{"$function":{"params":["arg"],"body":{"$return":["$captured","$arg"]}}}}}},"inner":{"$make":["outer"]},"result":{"$inner":["inner"]}}"#
        )
        guard let result = (nested as? [String: Any])?["result"] as? [Any],
              result.count == 2, result[0] as? String == "outer", result[1] as? String == "inner" else {
            fatalError("returned nested closures must retain their lexical environment")
        }

        let escaping = try await evaluator.evaluate(
            #"{"$return":{"$function":{"params":["value"],"body":"$value"}}}"#
        )
        let called = try await evaluator.evaluate(
            #"{"$fn":[9]}"#, initialBindings: ["fn": escaping as Any]
        )
        require(called as? Double == 9, "escaped functions can be rebound and called in a later evaluation")

        let passed = try await evaluator.evaluate(
            #"{"apply":{"$function":{"params":["fn","value"],"body":{"$return":{"$fn":["$value"]}}}},"target":{"$function":{"params":["x"],"body":"$x"}},"result":{"$apply":["$target",11]}}"#
        )
        require((passed as? [String: Any])?["result"] as? Double == 11,
                "function values can be passed between evaluator-defined functions")
    }

    private static func evaluatorBindsReceiversAndPreservesIdentity(_ evaluator: isolated NativeEvaluate) async throws {
        let configured = NativeEvaluate(
            authorization: try NativeAuthorization(entries: ["Fixture.Box", "Fixture.Box.name"]),
            invocationRuntime: InvocationFixtureRuntime()
        )
        try await configured.withValidationIsolation { isolated in
            let box = InvocationFixtureObject(name: "bound")
            let other = InvocationFixtureObject(name: "parameter")
            let result = try await isolated.evaluate(
                #"{"box":"$native","read":{"$function":{"bind":"$box","body":"$this.name"}},"identity":{"$function":{"bind":"$box","body":"$this"}},"parameter":{"$function":{"params":["$this"],"bind":"$box","body":"$this"}},"name":{"$read":[]},"same":{"$identity":[]},"override":{"$parameter":["$other"]}}"#,
                initialBindings: ["native": box, "other": other]
            )
            guard let value = result as? [String: Any],
                  value["name"] as? String == "bound",
                  (value["same"] as? InvocationFixtureObject) === box,
                  (value["override"] as? InvocationFixtureObject) === other else {
                fatalError("bound receivers, $this, parameter aliases, and native identity must be preserved")
            }

            let unbound = try await isolated.evaluate(
                #"{"fn":{"$function":{"body":"$this"}},"value":{"$fn":[]}}"#
            )
            require((unbound as? [String: Any])?["value"] is NSNull,
                    "an unbound receiver resolves to null")
        }
    }

    private static func evaluatorContainsFunctionReturns(_ evaluator: isolated NativeEvaluate) async throws {
        let result = try await evaluator.evaluate(
            #"{"fn":{"$function":{"body":{"before":1,"$return":{"nested":["returned",null]},"$missing":0}}},"called":{"$fn":[]},"after":2}"#
        )
        guard let value = result as? [String: Any],
              let returned = value["called"] as? [String: Any],
              let nested = returned["nested"] as? [Any], nested.count == 2,
              nested[0] as? String == "returned", nested[1] is NSNull,
              value["after"] as? Double == 2 else {
            fatalError("function-local returns stop the body, preserve structured values, and leave the caller running")
        }

        let null = try await evaluator.evaluate(
            #"{"fn":{"$function":{"body":{"$return":null}}},"result":{"$fn":[]}}"#
        )
        require((null as? [String: Any])?["result"] is NSNull,
                "explicit null function returns remain null in the caller")

        let implicit = try await evaluator.evaluate(
            #"{"fn":{"$function":{"params":["value"],"body":{"captured":"$value"}}},"result":{"$fn":[13]}}"#
        )
        require(((implicit as? [String: Any])?["result"] as? [String: Any])?["captured"] as? Double == 13,
                "a function without $return yields its body evaluation result")
    }

    private static func evaluatorInvokesAuthorizedNativeMethodsFromFunctions(_ evaluator: isolated NativeEvaluate) async throws {
        let authorization = try NativeAuthorization(entries: [
            "Fixture.Box", "Fixture.Box.name", "Fixture.Tools", "Fixture.Tools.echo:"
        ])
        let authorized = NativeEvaluate(authorization: authorization, invocationRuntime: InvocationFixtureRuntime())
        try await authorized.withValidationIsolation { isolated in
            let box = InvocationFixtureObject(name: "native")
            let result = try await isolated.evaluate(
                #"{"fn":{"$function":{"params":["object"],"body":{"$return":{"$Fixture.Tools.echo:":["$object"]}}}},"identity":{"$fn":["$native"]},"bound":{"$function":{"bind":"$native","body":"$this.name"}},"name":{"$bound":[]}}"#,
                initialBindings: ["native": box]
            )
            guard let value = result as? [String: Any],
                  (value["identity"] as? InvocationFixtureObject) === box,
                  value["name"] as? String == "native" else {
                fatalError("native methods in closures preserve captured arguments, receivers, and object identity")
            }
        }
        let denied = NativeEvaluate(authorization: try NativeAuthorization(entries: ["Fixture.Tools"]),
                                    invocationRuntime: InvocationFixtureRuntime())
        try await denied.withValidationIsolation { isolated in
            try await expectError("NATIVE_AUTHORIZATION", evaluator: isolated,
                                  source: #"{"fn":{"$function":{"body":{"$Fixture.Tools.echo:":["blocked"]}}},"result":{"$fn":[]}}"#)
        }
    }

    private static func evaluatorRejectsFunctionsAtNativeAndResponseBoundaries(_ evaluator: isolated NativeEvaluate) async throws {
        let configured = NativeEvaluate(
            authorization: try NativeAuthorization(entries: ["Fixture.Tools", "Fixture.Tools.echo:"]),
            invocationRuntime: InvocationFixtureRuntime()
        )
        try await configured.withValidationIsolation { isolated in
            try await expectError("UNSUPPORTED_CALLBACK", evaluator: isolated,
                                  source: #"{"$Fixture.Tools.echo:":[{"$function":{"body":1}}]}"#)
            let function = try await isolated.evaluate(#"{"$return":{"$function":{"body":1}}}"#)
            let request = NativeRequestContext(uuid: "function-result", execute: "apps.ios", clientId: nil, frameId: nil)
            do {
                _ = try NativeResponse.resolve(request, function)
                fatalError("function results must not be serialized as JSON")
            } catch let error as NativeExecutionError {
                require(error.code == "INVALID_NATIVE_RESULT", "function response failures are structured")
            }
        }
    }

    private static func evaluatorReleasesUnreachableClosuresAndPreservesEscapes(_ evaluator: isolated NativeEvaluate) async throws {
        let cases = [
            ("named", #"{"captured":"$native","fn":{"$function":{"body":"$captured"}}}"#),
            ("recursive", #"{"captured":"$native","fn":{"$function":{"body":{"$fn":[]}}}}"#),
            ("mutual", #"{"captured":"$native","first":{"$function":{"body":"$second"}},"second":{"$function":{"body":"$first"}}}"#),
            ("nested", #"{"captured":"$native","make":{"$function":{"body":{"$return":{"$function":{"body":"$captured"}}}}},"inner":{"$make":[]}}"#),
            ("assigned", #"{"captured":"$native","slot":null,"assign":{"$function":{"body":{"$slot":{"$function":{"body":"$captured"}}}}},"result":{"$assign":[]}}"#),
            ("collection", #"{"captured":"$native","functions":[{"$function":{"body":"$captured"}}]}"#),
            ("bound receiver", #"{"reader":{"$function":{"bind":"$native","body":"$this"}}}"#)
        ]
        for (name, source) in cases {
            let weakObject = try await discardedClosureCapture(evaluator, source: source)
            require(weakObject.value == nil, "unreachable \(name) closures release their captured native object")
        }
        let repeated = try await repeatedNamedClosureCaptures(evaluator)
        require(repeated.count == 300 && repeated.allSatisfy({ $0.value == nil }),
                "300 completed named-function evaluations release every captured object")

        let escaping = try await escapedNativeObjectClosure(evaluator)
        var result: Any? = try await evaluator.evaluate(
            #"{"$fn":[]}"#, initialBindings: ["fn": escaping.function!]
        )
        require((result as AnyObject?) === escaping.object.value,
                "an imported escaping closure preserves captured native object identity")
        require(escaping.object.value != nil, "an externally held closure retains its capture")
        result = nil
        escaping.function = nil
        require(escaping.object.value == nil, "releasing the exported handle releases its captured environment")

        try await evaluatorRetainsImportedOwnerChains(evaluator)

        let functions = try await multipleEscapingClosures(evaluator)
        require(functions.objects.allSatisfy { $0.value != nil },
                "multiple exported closures retain their required captured environments")
        functions.handles = nil
        require(functions.objects.allSatisfy { $0.value == nil },
                "all captured environments release after the last exported handle is dropped")

        let failed = try await failedClosureCapture(evaluator)
        require(failed.value == nil, "structured evaluation errors release captured scopes")

        let denied = try await deniedClosureCapture(evaluator)
        require(denied, "authorization failures release captured scopes")

        let cancelled = try await cancelledClosureCapture(evaluator)
        require(cancelled, "cancelled evaluation releases captured scopes")

        let nestedError = try await nestedFunctionErrorCapture(evaluator)
        require(nestedError.value == nil, "nested function errors release captured scopes")
    }

    private static func discardedClosureCapture(_ evaluator: isolated NativeEvaluate, source: String) async throws -> WeakLifetimeObject {
        let object = LifetimeFixtureObject()
        let weakObject = WeakLifetimeObject(object)
        _ = try await evaluator.evaluate(source, initialBindings: ["native": object])
        return weakObject
    }

    private static func failedClosureCapture(_ evaluator: isolated NativeEvaluate) async throws -> WeakLifetimeObject {
        let object = LifetimeFixtureObject()
        let weakObject = WeakLifetimeObject(object)
        do {
            _ = try await evaluator.evaluate(
                #"{"captured":"$native","fn":{"$function":{"body":"$captured"}},"fail":"$missing"}"#,
                initialBindings: ["native": object]
            )
            fatalError("invalid reference must fail evaluation")
        } catch let error as NativeExecutionError {
            require(error.code == "INVALID_REFERENCE", "evaluation errors remain structured")
        }
        return weakObject
    }

    private static func escapedNativeObjectClosure(_ evaluator: isolated NativeEvaluate) async throws -> EscapedLifetimeFunction {
        let object = LifetimeFixtureObject()
        let weakObject = WeakLifetimeObject(object)
        let function = try await evaluator.evaluate(
            #"{"$return":{"$function":{"body":"$captured"}}}"#,
            initialBindings: ["captured": object]
        )
        return EscapedLifetimeFunction(function, weakObject)
    }

    private static func evaluatorRetainsImportedOwnerChains(_ evaluator: isolated NativeEvaluate) async throws {
        let first = try await escapedNativeObjectClosure(evaluator)
        var secondFunction: Any? = try await evaluator.evaluate(
            #"{"copy":"$first","relay":{"$function":{"body":"$copy"}},"$return":"$relay"}"#,
            initialBindings: ["first": first.function!]
        )
        first.function = nil
        var forwarded: Any? = try await evaluator.evaluate(
            #"{"$relay":[]}"#, initialBindings: ["relay": secondFunction!]
        )
        var returned: Any? = try await evaluator.evaluate(
            #"{"$fn":[]}"#, initialBindings: ["fn": forwarded!]
        )
        require((returned as AnyObject?) === first.object.value,
                "a consuming owner retains imported closures through assigned bindings")
        returned = nil
        forwarded = nil
        secondFunction = nil
        require(first.object.value == nil,
                "an acyclic imported-owner chain releases after its last exported handle is dropped")

        try await evaluatorPreservesCrossOwnerAssignmentAndReportsOwnerCycles(evaluator)
    }

    private static func evaluatorPreservesCrossOwnerAssignmentAndReportsOwnerCycles(_ evaluator: isolated NativeEvaluate) async throws {
        let slots = try await makeFunctionSlots(evaluator)
        let weakObject = try await assignClosureIntoOlderOwner(evaluator, store: slots.store!)
        var returnedFunction: Any? = try await evaluator.evaluate(
            #"{"$read":[]}"#, initialBindings: ["read": slots.read!]
        )
        var returnedObject: Any? = try await evaluator.evaluate(
            #"{"$fn":[]}"#, initialBindings: ["fn": returnedFunction!]
        )
        require((returnedObject as AnyObject?) === weakObject.value,
                "a function assigned into an older captured scope keeps its environment callable")
        returnedFunction = nil
        returnedObject = nil
        slots.store = nil
        slots.read = nil
        require(weakObject.value != nil,
                "reciprocally retained evaluation owners can form an ARC cycle after external handles drop")
    }

    private static func makeFunctionSlots(_ evaluator: isolated NativeEvaluate) async throws -> FunctionSlots {
        let result = try await evaluator.evaluate(
            #"{"slot":null,"store":{"$function":{"params":["value"],"body":{"$slot":"$value"}}},"read":{"$function":{"body":"$slot"}}}"#
        ) as? [String: Any]
        return FunctionSlots(result?["store"], result?["read"])
    }

    private static func assignClosureIntoOlderOwner(_ evaluator: isolated NativeEvaluate, store: Any) async throws -> WeakLifetimeObject {
        let object = LifetimeFixtureObject()
        let weakObject = WeakLifetimeObject(object)
        _ = try await evaluator.evaluate(
            #"{"incoming":{"$function":{"body":"$native"}},"stored":{"$store":["$incoming"]}}"#,
            initialBindings: ["store": store, "native": object]
        )
        return weakObject
    }

    private static func repeatedNamedClosureCaptures(_ evaluator: isolated NativeEvaluate) async throws -> [WeakLifetimeObject] {
        let source = #"{"captured":"$native","fn":{"$function":{"body":"$captured"}}}"#
        var objects: [WeakLifetimeObject] = []
        for _ in 0..<300 {
            let object = LifetimeFixtureObject()
            objects.append(WeakLifetimeObject(object))
            _ = try await evaluator.evaluate(source, initialBindings: ["native": object])
        }
        return objects
    }

    private static func multipleEscapingClosures(_ evaluator: isolated NativeEvaluate) async throws -> EscapedLifetimeFunctions {
        let first = LifetimeFixtureObject()
        let second = LifetimeFixtureObject()
        let firstWeak = WeakLifetimeObject(first)
        let secondWeak = WeakLifetimeObject(second)
        let result = try await evaluator.evaluate(
            #"{"first":{"value":"$firstNative","read":{"$function":{"body":"$value"}}},"second":{"value":"$secondNative","read":{"$function":{"body":"$value"}}}}"#,
            initialBindings: ["firstNative": first, "secondNative": second]
        ) as? [String: Any]
        return EscapedLifetimeFunctions(result, [firstWeak, secondWeak])
    }

    private static func deniedClosureCapture(_ evaluator: isolated NativeEvaluate) async throws -> Bool {
        let denied = NativeEvaluate(authorization: .denyAll, invocationRuntime: InvocationFixtureRuntime())
        return try await denied.withValidationIsolation { isolated in
            var object: LifetimeFixtureObject? = LifetimeFixtureObject()
            let weakObject = WeakLifetimeObject(object!)
            try await expectError("NATIVE_AUTHORIZATION", evaluator: isolated,
                                  source: #"{"captured":"$native","fn":{"$function":{"body":"$captured"}},"$Fixture.Tools":[]}"#,
                                  initialBindings: ["native": object!])
            object = nil
            return weakObject.value == nil
        }
    }

    private static func nestedFunctionErrorCapture(_ evaluator: isolated NativeEvaluate) async throws -> WeakLifetimeObject {
        let object = LifetimeFixtureObject()
        let weakObject = WeakLifetimeObject(object)
        do {
            _ = try await evaluator.evaluate(
                #"{"captured":"$native","fail":{"$function":{"body":"$missing"}},"result":{"$fail":[]}}"#,
                initialBindings: ["native": object]
            )
            fatalError("nested function error must propagate")
        } catch let error as NativeExecutionError {
            require(error.code == "INVALID_REFERENCE", "nested function failures preserve their structured error")
        }
        return weakObject
    }

    private static func cancelledClosureCapture(_ evaluator: isolated NativeEvaluate) async throws -> Bool {
        let body = "[" + Array(repeating: "0", count: 1_000_000).joined(separator: ",") + "]"
        let source = #"{"captured":"$native","fn":{"$function":{"body":"$captured"}},"large":\#(body)}"#
        let task = Task.detached(priority: .userInitiated) {
            try await evaluator.withValidationIsolation { isolated in
                var object: LifetimeFixtureObject? = LifetimeFixtureObject()
                let weakObject = WeakLifetimeObject(object!)
                do {
                    _ = try await isolated.evaluate(source, initialBindings: ["native": object!])
                    fatalError("cancelled closure evaluation must observe cooperative cancellation")
                } catch is CancellationError {}
                object = nil
                return weakObject.value == nil
            }
        }
        let cancellation = Task.detached {
            try? await Task.sleep(nanoseconds: 1_000_000)
            task.cancel()
        }
        let released = try await task.value
        await cancellation.value
        return released
    }

    private static func evaluatorChecksCancellationInsideFunctionBodies(_ evaluator: isolated NativeEvaluate) async throws {
        let body = "[" + Array(repeating: "0", count: 1_000_000).joined(separator: ",") + "]"
        let context = NativeRequestContext(uuid: "cancel-function", execute: "apps.ios", clientId: nil, frameId: nil)
        let request = #"{"uuid":"cancel-function","execute":"apps.ios","ios":{"fn":{"$function":{"body":\#(body)}},"result":{"$fn":[]}}}"#
        let task = Task.detached(priority: .userInitiated) {
            _ = try await evaluator.evaluateResponse(request, context: context)
        }
        let cancellation = Task.detached {
            try? await Task.sleep(nanoseconds: 1_000_000)
            task.cancel()
        }
        do {
            _ = try await task.value
            fatalError("nested function evaluation must observe cooperative cancellation")
        } catch is CancellationError {}
        await cancellation.value
    }

    private static func concurrentFunctionEvaluationsHaveIndependentScopes(_ evaluator: isolated NativeEvaluate) async throws {
        let firstContext = NativeRequestContext(uuid: "function-first", execute: "apps.ios", clientId: nil, frameId: nil)
        let secondContext = NativeRequestContext(uuid: "function-second", execute: "apps.ios", clientId: nil, frameId: nil)
        async let first = evaluator.evaluateResponse(
            #"{"uuid":"function-first","execute":"apps.ios","ios":{"value":"first","read":{"$function":{"body":"$value"}},"result":{"$read":[]},"$return":"$result"}}"#,
            context: firstContext
        )
        async let second = evaluator.evaluateResponse(
            #"{"uuid":"function-second","execute":"apps.ios","ios":{"value":"second","read":{"$function":{"body":"$value"}},"result":{"$read":[]},"$return":"$result"}}"#,
            context: secondContext
        )
        let (left, right) = try await (first, second)
        let firstResponse = try JSONSerialization.jsonObject(with: Data(left.utf8)) as? [String: Any]
        let secondResponse = try JSONSerialization.jsonObject(with: Data(right.utf8)) as? [String: Any]
        require(firstResponse?["ios"] as? String == "first" &&
                secondResponse?["ios"] as? String == "second",
                "concurrent evaluator roots have independent closure scopes")
    }

    private static func evaluatorSupportsRecursiveInvocation(_ evaluator: isolated NativeEvaluate) async throws {
        let evaluator = NativeEvaluate(
            authorization: try NativeAuthorization(entries: [
                "Fixture.Box", "Fixture.Box.step"
            ]),
            invocationRuntime: InvocationFixtureRuntime()
        )
        try await evaluator.withValidationIsolation { isolated in
            let counter = InvocationFixtureObject(name: "counter")
            try await expectError("NATIVE_INVOCATION_EXCEPTION", evaluator: isolated,
                                  source: #"{"box":"$native","recurse":{"$function":{"body":{"$box.step":[],"$recurse":[]}}},"result":{"$recurse":[]}}"#,
                                  initialBindings: ["native": counter])
            require(counter.steps == 4,
                    "a closure can resolve and invoke its own named binding repeatedly")

            let asyncCounter = InvocationFixtureObject(name: "async counter")
            try await expectError("NATIVE_INVOCATION_EXCEPTION", evaluator: isolated,
                                  source: #"{"box":"$native","recurse":{"$async":{"$function":{"body":{"$box.step":[],"$recurse":[]}}}},"result":{"$await":{"$recurse":[]}}}"#,
                                  initialBindings: ["native": asyncCounter])
            require(asyncCounter.steps == 4,
                    "recursive async functions preserve their own return and error boundaries")
        }
    }

    private static func evaluatorValidatesAndInvokesAsyncFunctions(_ evaluator: isolated NativeEvaluate) async throws {
        let result = try await evaluator.evaluate(
            #"{"fn":{"$async":{"$function":{"params":["$value"],"body":{"$return":"$value"}}}},"$return":{"$await":{"$fn":[19,99]}}}"#
        )
        require((result as? NSNumber)?.intValue == 19,
                "async functions bind parameter aliases, ignore extra arguments, and preserve local return")

        let missing = try await evaluator.evaluate(
            #"{"fn":{"$async":{"$function":{"params":["value"],"body":"$value"}}},"$return":{"$await":{"$fn":[]}}}"#
        )
        require(missing == nil, "async functions bind missing arguments to null")
        let ordinary = try await evaluator.evaluate(#"{"$return":{"$await":7}}"#)
        require((ordinary as? NSNumber)?.intValue == 7, "$await preserves ordinary values")

        try await expectError("INVALID_FUNCTION", evaluator: evaluator,
                              source: #"{"$async":{"$function":{"body":1,"async":true}}}"#)
        try await expectError("INVALID_FUNCTION", evaluator: evaluator,
                              source: #"{"$async":{"body":1}}"#)
        try await expectError("INVALID_FUNCTION", evaluator: evaluator,
                              source: #"{"$function":{"body":1,"async":true}}"#)

        let calledBothWays = try await evaluator.evaluate(
            #"{"ordinary":{"$function":{"params":["value"],"body":"$value"}},"work":{"$async":{"$function":{"params":["value"],"body":{"$ordinary":["$value"]}}}},"$return":{"$await":{"$work":[23]}}}"#
        )
        require((calledBothWays as? NSNumber)?.intValue == 23,
                "async functions invoke ordinary functions through the existing lexical scope")

        let ordinaryCallsAsync = try await evaluator.evaluate(
            #"{"work":{"$async":{"$function":{"body":29}}},"ordinary":{"$function":{"body":{"$work":[]}}},"$return":{"$await":{"$ordinary":[]}}}"#
        )
        require((ordinaryCallsAsync as? NSNumber)?.intValue == 29,
                "ordinary functions can return an async invocation for explicit awaiting")
    }

    private static func evaluatorResolvesNestedAndRepeatedDeferredValues(_ evaluator: isolated NativeEvaluate) async throws {
        let nested = try await evaluator.evaluate(
            #"{"inner":{"$async":{"$function":{"body":31}}},"middle":{"$async":{"$function":{"body":{"$inner":[]}}}},"outer":{"$async":{"$function":{"body":{"$middle":[]}}}},"$return":{"$await":{"$outer":[]}}}"#
        )
        require((nested as? NSNumber)?.intValue == 31,
                "async functions can return nested deferred results that resolve repeatedly")

        let chained = try await evaluator.evaluate(
            #"{"make":{"$async":{"$function":{"body":{"answer":53}}}},"value":null,"$value":{"$make":[]},"$return":"$value.answer"}"#
        )
        require((chained as? NSNumber)?.intValue == 53,
                "native and object member paths resolve a deferred intermediate receiver")

        let authorization = try NativeAuthorization(entries: ["Fixture.Box", "Fixture.Box.step", "Fixture.Box.name"])
        let configured = NativeEvaluate(authorization: authorization, invocationRuntime: InvocationFixtureRuntime())
        try await configured.withValidationIsolation { isolated in
            let native = InvocationFixtureObject(name: "deferred receiver")
            let nativeMember = try await isolated.evaluate(
                #"{"native":"$actual","make":{"$async":{"$function":{"body":"$native"}}},"value":null,"$value":{"$make":[]},"answer":"$value.name","$return":"$answer"}"#,
                initialBindings: ["actual": native]
            )
            require(nativeMember as? String == "deferred receiver",
                    "native member paths await a deferred native receiver and preserve object identity")

            let box = InvocationFixtureObject(name: "once")
            let reused = try await isolated.evaluate(
                #"{"box":"$native","task":null,"fn":{"$async":{"$function":{"body":{"$box.step":[],"$return":9,"$Fixture.Tools.echo:":["unreachable"]}}}},"$task":{"$fn":[]},"first":{"$await":"$task"},"second":{"$await":{"$await":"$task"}}}"#,
                initialBindings: ["native": box]
            )
            guard let result = reused as? [String: Any] else { fatalError("Repeated awaits should return an object") }
            require((result["first"] as? NSNumber)?.intValue == 9 &&
                    (result["second"] as? NSNumber)?.intValue == 9 && box.steps == 1,
                    "completed deferred results can be awaited repeatedly without rerunning the body")
        }

        let importedHandle = try await evaluator.evaluate(
            #"{"task":null,"fn":{"$async":{"$function":{"body":37}}},"$task":{"$fn":[]},"read":{"$function":{"body":"$task"}},"$return":"$read"}"#
        )
        guard let importedHandle else { fatalError("Expected an exported closure handle") }
        let borrowedResult = try await evaluator.evaluate(
            #"{"read":"$imported","$return":{"$await":{"$read":[]}}}"#,
            initialBindings: ["imported": importedHandle]
        )
        require((borrowedResult as? NSNumber)?.intValue == 37,
                "an imported closure can borrow a completed deferred value from its captured scope")
    }

    private static func evaluatorPreservesAsyncScopeReceiverAndIdentity(_ evaluator: isolated NativeEvaluate) async throws {
        let native = NSObject()
        let result = try await evaluator.evaluate(
            #"{"count":0,"fn":{"$async":{"$function":{"bind":"$native","body":{"$count":8,"$return":"$this"}}}},"value":{"$fn":[]},"after":"$count"}"#,
            initialBindings: ["native": native]
        )
        guard let object = result as? [String: Any] else { fatalError("Expected async result object") }
        require((object["value"] as? NSObject) === native && (object["after"] as? NSNumber)?.intValue == 8,
                "async closures preserve receiver identity and update their captured lexical scope")

        let handle = try await evaluator.evaluate(#"{"$async":{"$function":{"body":41}}}"#)
        guard let handle else { fatalError("Expected async function handle") }
        let imported = try await evaluator.evaluate(
            #"{"run":"$fn","$return":{"$await":{"$run":[]}}}"#,
            initialBindings: ["fn": handle]
        )
        require((imported as? NSNumber)?.intValue == 41,
                "imported async closures invoke within the current evaluator isolation domain")
    }

    private static func evaluatorResolvesAsyncArraysAndObjects(_ evaluator: isolated NativeEvaluate) async throws {
        let array = try await evaluator.evaluate(
            #"{"fn":{"$async":{"$function":{"params":["value"],"body":"$value"}}},"$return":[{"$fn":[1]},{"$fn":[2]},{"$fn":[3]}]}"#
        )
        guard let values = array as? [NSNumber] else { fatalError("Expected ordered async array") }
        require(values.map(\.intValue) == [1, 2, 3],
                "async array items are scheduled in AST order and resolve in their original positions")

        let object = try await evaluator.evaluate(
            #"{"fn":{"$async":{"$function":{"params":["value"],"body":"$value"}}},"first":{"$fn":[4]},"second":{"$fn":[5]},"$return":["$first","$second"]}"#
        )
        guard let results = object as? [NSNumber] else { fatalError("Expected resolved object values") }
        require(results.map(\.intValue) == [4, 5],
                "object entries resolve sequentially before later entries read their bindings")

        let fanout = try await evaluator.evaluate(
            #"{"inner":{"$async":{"$function":{"body":43}}},"wait":{"$async":{"$function":{"params":["task"],"body":{"$await":"$task"}}}},"fan":{"$async":{"$function":{"params":["task"],"body":[{"$wait":["$task"]},{"$wait":["$task"]}]}}},"$return":{"$await":{"$fan":[{"$inner":[]}]}}}"#
        )
        guard let shared = fanout as? [NSNumber] else { fatalError("Expected concurrent deferred waiters") }
        require(shared.map(\.intValue) == [43, 43],
                "multiple async functions can await the same deferred result with stable array order")
    }

    private static func evaluatorPropagatesAsyncErrorsAndAuthorization(_ evaluator: isolated NativeEvaluate) async throws {
        try await expectError("INVALID_REFERENCE", evaluator: evaluator,
                              source: #"{"fn":{"$async":{"$function":{"body":"$missing"}}},"$return":{"$await":{"$fn":[]}}}"#)
        try await expectError("NATIVE_AUTHORIZATION", evaluator: evaluator,
                              source: #"{"fn":{"$async":{"$function":{"body":{"$Fixture.Tools.echo:":["denied"]}}}},"$return":{"$await":{"$fn":[]}}}"#)

        let context = NativeRequestContext(uuid: "async-result", execute: "apps.ios", clientId: "client", frameId: "frame")
        let response = try await evaluator.evaluateResponse(
            #"{"uuid":"async-result","execute":"apps.ios","clientId":"client","frameId":"frame","ios":{"fn":{"$async":{"$function":{"body":47}}},"$return":{"$await":{"$fn":[]}}}}"#,
            context: context
        )
        let envelope = try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any]
        require(envelope?["uuid"] as? String == "async-result" &&
                envelope?["clientId"] as? String == "client" &&
                envelope?["frameId"] as? String == "frame" &&
                (envelope?["ios"] as? NSNumber)?.intValue == 47,
                "serialized responses resolve async values while preserving request correlation")

        let functionResponse = NativeRequestContext(uuid: "async-function", execute: "apps.ios", clientId: nil, frameId: nil)
        do {
            _ = try await evaluator.evaluateResponse(
                #"{"uuid":"async-function","execute":"apps.ios","ios":{"fn":{"$async":{"$function":{"body":{"$function":{"body":1}}}}},"$return":{"$await":{"$fn":[]}}}}"#,
                context: functionResponse
            )
            fatalError("Function results must remain unsupported by the response serializer")
        } catch let error as NativeExecutionError {
            require(error.code == "INVALID_NATIVE_RESULT", "async function results reject at the existing response boundary")
        }
    }

    private static func evaluatorCancelsOwnedAsyncWork(_ evaluator: isolated NativeEvaluate) async throws {
        let authorization = try NativeAuthorization(entries: ["Fixture.Tools", "Fixture.Tools.echo:"])
        let (started, signal) = AsyncStream<Void>.makeStream()
        let configured = NativeEvaluate(authorization: authorization,
                                        invocationRuntime: InvocationFixtureRuntime(startSignal: signal))
        await configured.withValidationIsolation { isolated in
            let body = "{\"$Fixture.Tools.echo:\":[\"started\"],\"values\":[" +
                Array(repeating: "0", count: 120_000).joined(separator: ",") + "],\"$return\":\"$values\"}"
            let source = #"{"uuid":"cancel-owned","execute":"apps.ios","ios":{"fn":{"$async":{"$function":{"body":BODY}}},"$return":{"$await":{"$fn":[]}}}}"#
                .replacingOccurrences(of: "BODY", with: body)
            let context = NativeRequestContext(uuid: "cancel-owned", execute: "apps.ios", clientId: nil, frameId: nil)
            let evaluation = Task.detached { () -> String in
                do {
                    _ = try await isolated.evaluateResponse(source, context: context)
                    return "completed"
                } catch is CancellationError {
                    return "cancelled"
                } catch {
                    return "failed: \(error)"
                }
            }
            var iterator = started.makeAsyncIterator()
            _ = await iterator.next()
            evaluation.cancel()
            let outcome = await evaluation.value
            require(outcome == "cancelled",
                    "request cancellation interrupts waiting and cancels evaluator-owned async work")

            for _ in 0..<8 {
                let raceSource = #"{"uuid":"completion-race","execute":"apps.ios","ios":{"fn":{"$async":{"$function":{"body":{"$Fixture.Tools.echo:":["race"],"$return":1}}}},"$return":{"$await":{"$fn":[]}}}}"#
                var raceIterator = started.makeAsyncIterator()
                let racing = Task.detached { () -> String in
                    do {
                        _ = try await isolated.evaluateResponse(raceSource, context: context)
                        return "completed"
                    } catch is CancellationError {
                        return "cancelled"
                    } catch {
                        return "failed: \(error)"
                    }
                }
                _ = await raceIterator.next()
                racing.cancel()
                let raceOutcome = await racing.value
                require(raceOutcome == "completed" || raceOutcome == "cancelled",
                        "async completion and request cancellation settle exactly once")
            }
        }
        let afterCancellation = try await evaluator.evaluate("5")
        require((afterCancellation as? NSNumber)?.intValue == 5,
                "cancelled async work does not leak into the next independent evaluation")

        for _ in 0..<300 {
            let weakObject = try await discardedAsyncClosure(evaluator)
            require(weakObject.value == nil, "completed async runs release captured native objects")
        }
    }

    private static func discardedAsyncClosure(_ evaluator: isolated NativeEvaluate) async throws -> WeakLifetimeObject {
        let object = LifetimeFixtureObject()
        let weak = WeakLifetimeObject(object)
        _ = try await evaluator.evaluate(
            #"{"fn":{"$async":{"$function":{"bind":"$native","body":1}}},"$return":{"$await":{"$fn":[]}}}"#,
            initialBindings: ["native": object]
        )
        return weak
    }

    private static func evaluatorSupportsConcurrentAsyncRootsAndResponses(_ evaluator: isolated NativeEvaluate) async throws {
        let first = NativeRequestContext(uuid: "async-first", execute: "apps.ios", clientId: nil, frameId: nil)
        let second = NativeRequestContext(uuid: "async-second", execute: "apps.ios", clientId: nil, frameId: nil)
        async let left = evaluator.evaluateResponse(
            #"{"uuid":"async-first","execute":"apps.ios","ios":{"value":"left","fn":{"$async":{"$function":{"body":"$value"}}},"$return":{"$await":{"$fn":[]}}}}"#,
            context: first
        )
        async let right = evaluator.evaluateResponse(
            #"{"uuid":"async-second","execute":"apps.ios","ios":{"value":"right","fn":{"$async":{"$function":{"body":"$value"}}},"$return":{"$await":{"$fn":[]}}}}"#,
            context: second
        )
        let (leftResponse, rightResponse) = try await (left, right)
        let leftObject = try JSONSerialization.jsonObject(with: Data(leftResponse.utf8)) as? [String: Any]
        let rightObject = try JSONSerialization.jsonObject(with: Data(rightResponse.utf8)) as? [String: Any]
        require(leftObject?["uuid"] as? String == "async-first" && leftObject?["ios"] as? String == "left" &&
                rightObject?["uuid"] as? String == "async-second" && rightObject?["ios"] as? String == "right",
                "concurrent async root evaluations preserve scope and request correlation")
    }

    private static func require(_ condition: @autoclosure () -> Bool, _ message: String) {
        if !condition() { fatalError(message) }
    }

    private static func expectError(_ code: String, evaluator: isolated NativeEvaluate,
                                    source: String, initialBindings: [String: Any] = [:]) async throws {
        do {
            _ = try await evaluator.evaluate(source, initialBindings: initialBindings)
            fatalError("Expected structured evaluator error \(code)")
        } catch let error as NativeExecutionError {
            require(error.code == code, "Expected error \(code), got \(error.code ?? "none")")
        }
    }
}

private final class InvocationFixtureObject: NSObject {
    var name: String
    var child: InvocationFixtureObject?
    var changes: [String] = []
    var steps = 0

    init(name: String) { self.name = name }
}

private final class LifetimeFixtureObject: NSObject, @unchecked Sendable {}

private final class WeakLifetimeObject {
    weak var value: LifetimeFixtureObject?
    init(_ value: LifetimeFixtureObject) { self.value = value }
}

private final class EscapedLifetimeFunction {
    var function: Any?
    let object: WeakLifetimeObject
    init(_ function: Any?, _ object: WeakLifetimeObject) {
        self.function = function
        self.object = object
    }
}

private final class EscapedLifetimeFunctions {
    var handles: [String: Any]?
    let objects: [WeakLifetimeObject]
    init(_ handles: [String: Any]?, _ objects: [WeakLifetimeObject]) {
        self.handles = handles
        self.objects = objects
    }
}

private final class FunctionSlots {
    var store: Any?
    var read: Any?
    init(_ store: Any?, _ read: Any?) {
        self.store = store
        self.read = read
    }
}

private struct InvocationFixtureRuntime: NativeInvocationRuntime {
    private let startSignal: AsyncStream<Void>.Continuation?

    init(startSignal: AsyncStream<Void>.Continuation? = nil) {
        self.startSignal = startSignal
    }

    func containsPublicClass(named className: String) -> Bool {
        ["Fixture.Box", "Fixture.Tools"].contains(className)
    }

    func publicSurface(for receiver: Any, authorizedTypes: [String]) -> String? {
        if receiver is InvocationFixtureObject && authorizedTypes.contains("Fixture.ReadOnly") { return "Fixture.ReadOnly" }
        if receiver is InvocationFixtureObject && authorizedTypes.contains("Fixture.Box") { return "Fixture.Box" }
        if receiver is InvocationFixtureObject && authorizedTypes.contains("Fixture.Child") { return "Fixture.Child" }
        if receiver is NSString && authorizedTypes.contains("NSString") { return "NSString" }
        return nil
    }

    func inspect(typeName: String, selector: String, classMethod: Bool, receiver: Any?) throws -> NativeMethodInspection {
        let declaration = typeName == "Fixture.Child" && selector == "label" ? "Fixture.Base" : typeName
        let count = selector.filter { $0 == ":" }.count
        let supported = (typeName == "Fixture.Tools" && classMethod &&
                         ((selector == "echo:" && count == 1) || (selector == "fail" && count == 0))) ||
            (typeName == "Fixture.Box" && !classMethod && ["name", "child", "setName:", "step"].contains(selector)) ||
            (typeName == "Fixture.ReadOnly" && !classMethod && selector == "name") ||
            (typeName == "Fixture.Child" && !classMethod && selector == "label")
        guard supported else { throw NativeInvocationFailure(code: 3) }
        return NativeMethodInspection(requestedType: typeName, declaringType: declaration,
                                      receiverCompatible: classMethod || receiver is InvocationFixtureObject || receiver is NSString,
                                      argumentCount: count)
    }

    func invoke(typeName: String, selector: String, classMethod: Bool, receiver: Any?, arguments: [Any],
                expectedDeclaringType: String) throws -> Any? {
        guard let receiver = receiver as? InvocationFixtureObject else {
            if classMethod && typeName == "Fixture.Tools" && selector == "echo:" {
                startSignal?.yield(())
                return arguments.first
            }
            if classMethod && typeName == "Fixture.Tools" && selector == "fail" { throw NativeInvocationFailure(code: 12) }
            if typeName == "NSString" && selector == "description" { return (receiver as? NSString)?.description }
            throw NativeInvocationFailure(code: 4)
        }
        if selector == "name" { return receiver.name as NSString }
        if selector == "child" { return receiver.child }
        if selector == "setName:" {
            receiver.name = (arguments.first as? String) ?? ""
            receiver.changes.append(receiver.name)
            return NSNull()
        }
        if selector == "step" {
            receiver.steps += 1
            if receiver.steps == 4 { throw NativeInvocationFailure(code: 12) }
            return NSNull()
        }
        if selector == "label" && expectedDeclaringType == "Fixture.Base" { return "inherited" as NSString }
        throw NativeInvocationFailure(code: 3)
    }
}


extension NativeEvaluate {
    func withValidationIsolation<T: Sendable>(
        _ operation: @Sendable (isolated NativeEvaluate) async throws -> T
    ) async rethrows -> T {
        try await operation(self)
    }
}
