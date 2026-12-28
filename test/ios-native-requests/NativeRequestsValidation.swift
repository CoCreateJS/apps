// On macOS: swiftc -swift-version 5 src/native/ios/App/NativeResponse.swift src/native/ios/App/NativeRequests.swift test/ios-native-requests/NativeRequestsValidation.swift -o /tmp/ios-requests-check && /tmp/ios-requests-check
import Foundation

actor RequestLog {
    private(set) var messages: [String] = []
    func append(_ message: String) { messages.append(message) }
    func snapshot() -> [String] { messages }
}

@main
@MainActor
struct NativeRequestsValidation {
    static func main() async throws {
        await validConcurrentRequestsPreserveRawPayloadAndCorrelation()
        await unsupportedAndMalformedRequestsReject()
        await duplicateRequestsDoNotReplaceActiveWork()
        await cancellationAndCloseSuppressLateCompletions()
        await lateCompletionCannotRemoveReplacement()
        await borrowedTasksRemainIndependent()
        await structuredErrorsAndInvalidResultsReject()
        try await evaluatorHandlesSerializedRequestsAndStructuredFailures()
        print("NativeRequestsValidation passed")
    }

    private static func validConcurrentRequestsPreserveRawPayloadAndCorrelation() async {
        let log = RequestLog()
        var sent: [(String, String)] = []
        let executor: NativeRequests.Executor = { raw, context in
            await log.append(raw)
            try await Task.sleep(nanoseconds: 15_000_000)
            return try NativeResponse.resolve(context, ["ok": true])
        }
        let requests = NativeRequests(capabilities: ["apps.ios"], executor: executor) { connection, response in
            sent.append((connection, response))
        }
        requests.openConnection("one")
        requests.openConnection("two")
        let first = #"{"uuid":"same","execute":"apps.ios","clientId":"client","frameId":"frame","ios":{"first":1,"second":{"$ref":"first"}}}"#
        let second = #"{"uuid":"same","execute":"apps.ios","ios":null}"#
        requests.receive(first, on: "one")
        requests.receive(second, on: "two")
        await wait { sent.count == 2 }
        let received = await log.snapshot()
        precondition(received.contains(first) && received.contains(second), "executor must receive original serialized requests")
        let responses = sent.map { ($0.0, object($0.1)) }
        precondition(responses.contains { $0.0 == "one" && $0.1["clientId"] as? String == "client" && $0.1["frameId"] as? String == "frame" })
        precondition(responses.contains { $0.0 == "two" && $0.1["uuid"] as? String == "same" })
    }

    private static func unsupportedAndMalformedRequestsReject() async {
        var sent: [String] = []
        let requests = NativeRequests(capabilities: [], executor: nil) { _, response in sent.append(response) }
        requests.openConnection("live")
        requests.receive(#"{"uuid":"denied","execute":"apps.ios","ios":{}}"#, on: "live")
        requests.receive(#"{"uuid":"bad-correlation","execute":"apps.ios","clientId":3,"ios":{}}"#, on: "live")
        requests.receive(#"{"uuid":"missing-payload","execute":"apps.ios"}"#, on: "live")
        await wait { sent.count == 3 }
        let responses = sent.map(object)
        precondition(responses.contains { ($0["error"] as? [String: Any])?["code"] as? String == "CAPABILITY_DENIED" })
        precondition(responses.contains { ($0["error"] as? [String: Any])?["code"] as? String == "INVALID_REQUEST" })
        precondition(responses.contains { $0["uuid"] as? String == "missing-payload" })
    }

    private static func duplicateRequestsDoNotReplaceActiveWork() async {
        var sent: [String] = []
        let executor: NativeRequests.Executor = { _, context in
            try await Task.sleep(nanoseconds: 50_000_000)
            return try NativeResponse.resolve(context, ["done": true])
        }
        let requests = NativeRequests(capabilities: ["apps.ios"], executor: executor) { _, response in sent.append(response) }
        requests.openConnection("live")
        let raw = #"{"uuid":"duplicate","execute":"apps.ios","ios":{}}"#
        requests.receive(raw, on: "live")
        requests.receive(raw, on: "live")
        await wait { sent.count == 1 }
        precondition((object(sent[0])["ios"] as? [String: Any])?["done"] as? Bool == true)
    }

    private static func cancellationAndCloseSuppressLateCompletions() async {
        var sent: [String] = []
        let executor: NativeRequests.Executor = { _, context in
            try? await Task.sleep(nanoseconds: 100_000_000)
            return try NativeResponse.resolve(context, "late")
        }
        let requests = NativeRequests(capabilities: ["apps.ios"], executor: executor) { _, response in sent.append(response) }
        requests.openConnection("live")
        requests.receive(#"{"uuid":"cancel","execute":"apps.ios","ios":{}}"#, on: "live")
        requests.receive(#"{"uuid":"cancel","cancel":true}"#, on: "live")
        requests.receive(#"{"uuid":"close","execute":"apps.ios","ios":{}}"#, on: "live")
        requests.closeConnection("live")
        requests.openConnection("shutdown")
        requests.receive(#"{"uuid":"shutdown","execute":"apps.ios","ios":{}}"#, on: "shutdown")
        requests.tearDown()
        try? await Task.sleep(nanoseconds: 150_000_000)
        precondition(sent.isEmpty, "cancelled or closed request must not deliver a late response")
    }

    private static func borrowedTasksRemainIndependent() async {
        let shared = Task<String, Never> {
            try? await Task.sleep(nanoseconds: 60_000_000)
            return "shared"
        }
        var sent: [(String, String)] = []
        let executor: NativeRequests.Executor = { _, context in try NativeResponse.resolve(context, await shared.value) }
        let requests = NativeRequests(capabilities: ["apps.ios"], executor: executor) { connection, response in
            sent.append((connection, response))
        }
        requests.openConnection("a")
        requests.openConnection("b")
        requests.receive(#"{"uuid":"borrowed","execute":"apps.ios","ios":{}}"#, on: "a")
        requests.receive(#"{"uuid":"borrowed","execute":"apps.ios","ios":{}}"#, on: "b")
        requests.receive(#"{"uuid":"borrowed","cancel":true}"#, on: "a")
        await wait { sent.count == 1 }
        precondition(sent[0].0 == "b" && object(sent[0].1)["ios"] as? String == "shared")
        let sharedValue = await shared.value
        precondition(sharedValue == "shared")
    }

    private static func lateCompletionCannotRemoveReplacement() async {
        var sent: [String] = []
        let executor: NativeRequests.Executor = { raw, context in
            let replacement = raw.contains("\"new\":true")
            try? await Task.sleep(nanoseconds: replacement ? 120_000_000 : 70_000_000)
            return try NativeResponse.resolve(context, replacement ? "new" : "old")
        }
        let requests = NativeRequests(capabilities: ["apps.ios"], executor: executor) { _, response in sent.append(response) }
        requests.openConnection("live")
        requests.receive(#"{"uuid":"reused","execute":"apps.ios","ios":{"old":true}}"#, on: "live")
        requests.receive(#"{"uuid":"reused","cancel":true}"#, on: "live")
        requests.receive(#"{"uuid":"reused","execute":"apps.ios","ios":{"new":true}}"#, on: "live")
        await wait { sent.count == 1 }
        precondition(object(sent[0])["ios"] as? String == "new")
    }

    private static func structuredErrorsAndInvalidResultsReject() async {
        var sent: [String] = []
        let executor: NativeRequests.Executor = { raw, context in
            if raw.contains("structured") { throw NativeExecutionError("SecurityError", "denied", "DENIED") }
            return try NativeResponse.resolve(context, Date())
        }
        let requests = NativeRequests(capabilities: ["apps.ios"], executor: executor) { _, response in sent.append(response) }
        requests.openConnection("live")
        requests.receive(#"{"uuid":"structured","execute":"apps.ios","ios":{}}"#, on: "live")
        requests.receive(#"{"uuid":"invalid-result","execute":"apps.ios","ios":{}}"#, on: "live")
        await wait { sent.count == 2 }
        let responses = sent.map(object)
        precondition(responses.contains { ($0["error"] as? [String: Any])?["code"] as? String == "DENIED" })
        precondition(responses.contains { ($0["error"] as? [String: Any])?["code"] as? String == "INVALID_NATIVE_RESULT" })
    }

    private static func evaluatorHandlesSerializedRequestsAndStructuredFailures() async throws {
        let authorization = try AppConfiguration.nativeAuthorization(from: [:])
        let evaluator = NativeEvaluate(authorization: authorization)
        var sent: [String] = []
        let executor: NativeRequests.Executor = { raw, context in
            try await evaluator.evaluateResponse(raw, context: context)
        }
        let requests = NativeRequests(capabilities: ["apps.ios"], executor: executor) { _, response in
            sent.append(response)
        }
        requests.openConnection("live")
        requests.receive(
            #"{"uuid":"serialized-ok","execute":"apps.ios","clientId":"client","frameId":"frame","ios":{"value":17,"$return":"$value"}}"#,
            on: "live"
        )
        requests.receive(
            #"{"uuid":"serialized-unsupported-operation","execute":"apps.ios","ios":{"$unsupported":[]}}"#,
            on: "live"
        )
        requests.receive(
            #"{"uuid":"serialized-function","execute":"apps.ios","ios":{"$return":{"$function":{"body":1}}}}"#,
            on: "live"
        )
        requests.receive(
            #"{"uuid":"serialized-async","execute":"apps.ios","clientId":"async-client","frameId":"async-frame","ios":{"fn":{"$async":{"$function":{"body":71}}},"$return":{"$await":{"$fn":[]}}}}"#,
            on: "live"
        )
        requests.receive(
            #"{"uuid":"serialized-structured","execute":"apps.ios","clientId":"nested-client","frameId":"nested-frame","ios":{"label":"outer","items":[1,null,"$label"],"selected":"$items.2","fn":{"$function":{"params":["arg"],"body":{"$return":{"capture":"$label","argument":"$arg"}}}},"called":{"$fn":["inner"]},"$return":{"items":"$items","selected":"$selected","closure":"$called"}}}"#,
            on: "live"
        )
        requests.receive(#"{"uuid":"serialized-null","execute":"apps.ios","ios":null}"#, on: "live")
        requests.receive(
            #"{"uuid":"serialized-scope-two","execute":"apps.ios","ios":{"value":"independent","$return":"$value"}}"#,
            on: "live"
        )
        requests.receive(
            #"{"uuid":"serialized-unauthorized","execute":"apps.ios","clientId":"denied-client","ios":{"$NSString.stringWithString:":["blocked"]}}"#,
            on: "live"
        )
        await wait { sent.count == 8 }
        let responses = sent.map(object)
        precondition(responses.contains {
            $0["uuid"] as? String == "serialized-ok" && $0["clientId"] as? String == "client" &&
            $0["frameId"] as? String == "frame" && ($0["ios"] as? NSNumber)?.intValue == 17
        }, "serialized evaluator results preserve request correlation")
        precondition(responses.contains {
            $0["uuid"] as? String == "serialized-unsupported-operation" &&
            ($0["error"] as? [String: Any])?["code"] as? String == "UNSUPPORTED_OPERATION"
        }, "unsupported AST operations become correlated structured rejections")
        precondition(responses.contains {
            $0["uuid"] as? String == "serialized-function" &&
            ($0["error"] as? [String: Any])?["code"] as? String == "INVALID_NATIVE_RESULT"
        }, "unsupported evaluator results are rejected at the response boundary")
        precondition(responses.contains {
            $0["uuid"] as? String == "serialized-async" && $0["clientId"] as? String == "async-client" &&
            $0["frameId"] as? String == "async-frame" && ($0["ios"] as? NSNumber)?.intValue == 71
        }, "async evaluator results resolve through the actual serialized request executor")
        precondition(responses.contains {
            guard $0["uuid"] as? String == "serialized-structured",
                  $0["clientId"] as? String == "nested-client", $0["frameId"] as? String == "nested-frame",
                  let value = $0["ios"] as? [String: Any],
                  let items = value["items"] as? [Any],
                  let closure = value["closure"] as? [String: Any] else { return false }
            return (items.first as? NSNumber)?.intValue == 1 && items[1] is NSNull && items[2] as? String == "outer" &&
                value["selected"] as? String == "outer" && closure["capture"] as? String == "outer" &&
                closure["argument"] as? String == "inner"
        }, "structured values, references, closures, returns, and correlation survive request serialization")
        precondition(responses.contains {
            $0["uuid"] as? String == "serialized-null" && $0["ios"] is NSNull
        }, "null evaluator results serialize through the request executor")
        precondition(responses.contains {
            $0["uuid"] as? String == "serialized-scope-two" && $0["ios"] as? String == "independent"
        }, "separate requests receive independent evaluator scopes")
        precondition(responses.contains {
            $0["uuid"] as? String == "serialized-unauthorized" && $0["clientId"] as? String == "denied-client" &&
            ($0["error"] as? [String: Any])?["code"] as? String == "NATIVE_AUTHORIZATION"
        }, "default-deny evaluator errors retain request correlation")
    }

    private static func object(_ serialized: String) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(serialized.utf8))) as? [String: Any] ?? [:]
    }

    private static func wait(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<100 {
            if condition() { return }
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        preconditionFailure("timed out waiting for native request completion")
    }
}
