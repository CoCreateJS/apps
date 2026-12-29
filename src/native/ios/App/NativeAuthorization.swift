import Foundation

enum NativeAuthorizationError: Error {
    case invalidEntry
}

struct NativeAuthorization: Sendable {
    private let entries: Set<String>

    static let denyAll = try! NativeAuthorization()

    init(entries: [String] = []) throws {
        guard entries.allSatisfy(Self.isValidEntry) else {
            throw NativeAuthorizationError.invalidEntry
        }
        self.entries = Set(entries)
    }

    func allowsType(_ typeName: String) -> Bool {
        entries.contains(typeName)
    }

    var authorizedTypeNames: [String] {
        Set(entries.flatMap { entry in
            let parts = entry.split(separator: ".", omittingEmptySubsequences: false)
            return (1...parts.count).map { parts.prefix($0).joined(separator: ".") }
        }).filter(allowsType).sorted()
    }

    func allowsReceiverSurface(_ approvedPublicType: String) -> Bool {
        allowsType(approvedPublicType)
    }

    func allowsMember(
        requestedType: String,
        member: String,
        declaringType: String? = nil
    ) -> Bool {
        guard allowsType(requestedType), Self.isValidSelector(member),
              entries.contains("\(requestedType).\(member)") else { return false }
        guard let declaringType else { return true }
        return allowsType(declaringType) && entries.contains("\(declaringType).\(member)")
    }

    func allowsMethod(
        requestedType: String,
        selector: String,
        argumentCount: Int,
        declaringType: String? = nil
    ) -> Bool {
        guard Self.selectorArgumentCount(selector) == argumentCount else { return false }
        return allowsMember(requestedType: requestedType, member: selector, declaringType: declaringType)
    }

    func allowsAllocation(of typeName: String, declaringType: String? = nil) -> Bool {
        allowsMember(requestedType: typeName, member: "alloc", declaringType: declaringType)
    }

    func allowsInitializer(
        of typeName: String,
        selector: String,
        argumentCount: Int,
        declaringType: String? = nil
    ) -> Bool {
        selector.hasPrefix("init") && allowsMethod(
            requestedType: typeName,
            selector: selector,
            argumentCount: argumentCount,
            declaringType: declaringType
        )
    }

    func allowsConstructor(
        of typeName: String,
        initializer: String,
        argumentCount: Int,
        allocationDeclaringType: String? = nil,
        initializerDeclaringType: String? = nil
    ) -> Bool {
        allowsAllocation(of: typeName, declaringType: allocationDeclaringType) &&
            allowsInitializer(
                of: typeName,
                selector: initializer,
                argumentCount: argumentCount,
                declaringType: initializerDeclaringType
            )
    }

    func allowsGetter(
        for typeName: String,
        selector: String,
        declaringType: String? = nil
    ) -> Bool {
        allowsMethod(requestedType: typeName, selector: selector, argumentCount: 0, declaringType: declaringType)
    }

    func allowsSetter(
        for typeName: String,
        selector: String,
        declaringType: String? = nil
    ) -> Bool {
        allowsMethod(requestedType: typeName, selector: selector, argumentCount: 1, declaringType: declaringType)
    }

    static func isValidEntry(_ entry: String) -> Bool {
        let parts = entry.split(separator: ".", omittingEmptySubsequences: false)
        guard let selector = parts.last, !parts.isEmpty else { return false }
        if selector.contains(":") && parts.count < 2 { return false }
        return parts.dropLast().allSatisfy(isIdentifier) && isValidSelector(String(selector))
    }

    static func isValidSelector(_ selector: String) -> Bool {
        guard !selector.isEmpty else { return false }
        if selector.contains(":") && !selector.hasSuffix(":") { return false }
        var components = selector.split(separator: ":", omittingEmptySubsequences: false)
        if selector.last == ":" { components.removeLast() }
        return !components.isEmpty && components.allSatisfy(isIdentifier)
    }

    static func selectorArgumentCount(_ selector: String) -> Int? {
        isValidSelector(selector) ? selector.filter { $0 == ":" }.count : nil
    }

    private static func isIdentifier(_ value: Substring) -> Bool {
        guard let first = value.first, isIdentifierStart(first) else { return false }
        return value.dropFirst().allSatisfy(isIdentifierPart)
    }

    private static func isIdentifierStart(_ value: Character) -> Bool {
        value == "_" || value == "$" || value.isASCII && value.isLetter
    }

    private static func isIdentifierPart(_ value: Character) -> Bool {
        isIdentifierStart(value) || value.isASCII && value.isNumber
    }
}
