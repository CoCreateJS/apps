import Foundation

@main
struct NativeAuthorizationValidation {
    static func main() throws {
        try emptyAndExactGrants()
        try requestedAndDeclaringTypes()
        try constructorAndPropertyGrants()
        try selectorSyntaxAndArity()
        try applicationConfiguration()
        try invalidConfiguration()
        print("NativeAuthorizationValidation passed: 6 scenario groups")
    }

    private static func emptyAndExactGrants() throws {
        let denied = try NativeAuthorization()
        require(!denied.allowsType("NSString"), "empty configuration denies types")

        let authorization = try NativeAuthorization(entries: [
            "com.example.NativeFixture", "com.example.NativeFixture.run",
            "System.Math", "System.Math.Max", "NSString", "NSString.description"
        ])
        require(authorization.allowsType("NSString"), "exact type grant is available")
        require(authorization.allowsReceiverSurface("NSString"), "approved receiver surface requires its public type grant")
        require(!authorization.allowsReceiverSurface("__PrivateString"), "private runtime classes receive no grant")
        require(authorization.allowsMember(requestedType: "NSString", member: "description"),
                "exact member grant is available")
        require(!authorization.allowsMember(requestedType: "NSString", member: "hash"),
                "member grant does not authorize an unrelated member")
        require(authorization.allowsType("com.example.NativeFixture") && authorization.allowsType("System.Math"),
                "existing Java and .NET type paths remain valid")
    }

    private static func requestedAndDeclaringTypes() throws {
        let authorization = try NativeAuthorization(entries: [
            "Fixture.Child", "Fixture.Child.run", "Fixture.Base", "Fixture.Base.run"
        ])
        require(authorization.allowsMember(
            requestedType: "Fixture.Child", member: "run", declaringType: "Fixture.Base"),
                "inherited access requires and accepts requested and declaring grants")
        let missingDeclaringGrant = try NativeAuthorization(entries: ["Fixture.Child", "Fixture.Child.run"])
        require(!missingDeclaringGrant.allowsMember(
            requestedType: "Fixture.Child", member: "run", declaringType: "Fixture.Base"),
                "missing declaring type grant denies inherited access")
        require(!authorization.allowsMember(
            requestedType: "Fixture.Other", member: "run", declaringType: "Fixture.Base"),
                "unrequested public type remains denied")
    }

    private static func constructorAndPropertyGrants() throws {
        let complete = try NativeAuthorization(entries: [
            "Fixture", "Fixture.alloc", "Fixture.initWithValue:", "Fixture.title", "Fixture.setTitle:"
        ])
        require(complete.allowsConstructor(of: "Fixture", initializer: "initWithValue:", argumentCount: 1),
                "constructor requires and accepts explicit allocation and initializer grants")
        require(complete.allowsGetter(for: "Fixture", selector: "title"), "getter uses its exact grant")
        require(complete.allowsSetter(for: "Fixture", selector: "setTitle:"), "setter uses its exact grant")

        let typeOnly = try NativeAuthorization(entries: ["Fixture"])
        require(!typeOnly.allowsConstructor(of: "Fixture", initializer: "init", argumentCount: 0),
                "type grant alone does not authorize allocation or initialization")
        let getterOnly = try NativeAuthorization(entries: ["Fixture", "Fixture.title"])
        require(getterOnly.allowsGetter(for: "Fixture", selector: "title"), "getter grant is exact")
        require(!getterOnly.allowsSetter(for: "Fixture", selector: "setTitle:"),
                "getter grant does not authorize setter")
    }

    private static func selectorSyntaxAndArity() throws {
        let authorization = try NativeAuthorization(entries: [
            "NSString", "NSString.description", "NSString.stringWithString:",
            "NSMutableArray", "NSMutableArray.addObject:",
            "UIViewController", "UIViewController.presentViewController:animated:completion:"
        ])
        require(NativeAuthorization.selectorArgumentCount("description") == 0, "zero-argument selector arity")
        require(NativeAuthorization.selectorArgumentCount("stringWithString:") == 1, "one-argument selector arity")
        require(NativeAuthorization.selectorArgumentCount("presentViewController:animated:completion:") == 3,
                "multi-argument selector arity")
        require(authorization.allowsMethod(requestedType: "NSString", selector: "description", argumentCount: 0),
                "zero-argument invocation grant")
        require(authorization.allowsMethod(requestedType: "NSString", selector: "stringWithString:", argumentCount: 1),
                "single-argument invocation grant")
        require(authorization.allowsMethod(
            requestedType: "UIViewController",
            selector: "presentViewController:animated:completion:",
            argumentCount: 3
        ), "multi-argument invocation grant")
        require(!authorization.allowsMethod(requestedType: "NSString", selector: "stringWithString:", argumentCount: 2),
                "argument-count mismatch denies invocation")
        require(!authorization.allowsMethod(requestedType: "NSString", selector: "description:", argumentCount: 1),
                "unconfigured selector denies invocation")
    }

    private static func applicationConfiguration() throws {
        let missing = try AppConfiguration.nativeAuthorization(from: [:])
        require(!missing.allowsType("NSString"), "missing authorization defaults to deny")
        require(try AppConfiguration.capabilities(from: [:]).isEmpty,
                "missing capabilities default to unavailable")
        require(try AppConfiguration.capabilities(from: ["capabilities": [String]()]).isEmpty,
                "empty capabilities remain unavailable")
        let configuredCapabilities = try AppConfiguration.capabilities(from: [
            "capabilities": ["apps.android", "apps.ios"]
        ])
        require(AppConfiguration.activeCapabilities(configured: configuredCapabilities, executorAvailable: false).isEmpty,
                "configured iOS capability stays inactive without an executor")
        require(AppConfiguration.activeCapabilities(configured: configuredCapabilities, executorAvailable: true) == ["apps.ios"],
                "only the configured iOS capability activates when an executor is available")
        require(AppConfiguration.activeCapabilities(configured: ["apps.android"], executorAvailable: true).isEmpty,
                "an available executor does not imply configured iOS authorization")
        let configured = try AppConfiguration.nativeAuthorization(from: [
            "nativeAuthorization": ["com.example.NativeFixture", "NSString", "NSString.stringWithString:"]
        ])
        require(configured.allowsMethod(requestedType: "NSString", selector: "stringWithString:", argumentCount: 1),
                "app.json authorization reaches the portable policy")
        for manifest: [String: Any] in [
            ["nativeAuthorization": "NSString"],
            ["nativeAuthorization": ["NSString.*"]],
            ["capabilities": "apps.ios"],
            ["capabilities": ["apps.ios", "apps.unknown"]],
            ["capabilities": [42]]
        ] {
            do {
                if manifest["capabilities"] != nil {
                    _ = try AppConfiguration.capabilities(from: manifest)
                } else {
                    _ = try AppConfiguration.nativeAuthorization(from: manifest)
                }
                fatalError("Malformed app.json authorization or capabilities should reject")
            } catch AppConfiguration.ConfigurationError.invalidNativeAuthorization
                    where manifest["capabilities"] == nil {
                // Expected.
            } catch AppConfiguration.ConfigurationError.invalidCapabilities
                    where manifest["capabilities"] != nil {
                // Expected.
            }
        }
    }

    private static func invalidConfiguration() throws {
        for entry in [
            "com.example.NativeFixture.*", "NSString..description", "NSString.description:debugDescription",
            "NSString.description:debugDescription.foo", "NSString.description::", "NSString.description withSpace",
            "NSString.description()", "NSString.:description", "description:"
        ] {
            do {
                _ = try NativeAuthorization(entries: [entry])
                fatalError("Invalid authorization entry should reject: \(entry)")
            } catch NativeAuthorizationError.invalidEntry {
                // Expected.
            }
        }
    }

    private static func require(_ condition: Bool, _ message: String) {
        if !condition { fatalError(message) }
    }
}
