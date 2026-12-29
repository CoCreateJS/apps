#import "NativeInvocationAdapter.h"
#import <objc/runtime.h>
#import <CoreFoundation/CoreFoundation.h>
#import <ctype.h>
#import <float.h>
#import <limits.h>
#import <math.h>
#import <stdlib.h>
#import <string.h>

NSErrorDomain const NativeInvocationErrorDomain = @"CoCreate.NativeInvocation";

typedef NS_ENUM(NSUInteger, NativeABIKind) {
    NativeABIObject,
    NativeABIBoolean,
    NativeABISignedInteger,
    NativeABIUnsignedInteger,
    NativeABIFloatingPoint,
    NativeABIVoid
};

typedef struct {
    const char *className;
    BOOL classMethod;
    const char *selectorName;
    const char *returnType;
    NativeABIKind returnKind;
    NSUInteger argumentCount;
    const char *argumentTypes[3];
    NativeABIKind argumentKinds[3];
} NativeReviewedSignature;

static const NativeReviewedSignature kReviewedSignatures[] = {
    {"NSString", YES, "stringWithString:", @encode(id), NativeABIObject, 1, {@encode(id)}, {NativeABIObject}},
    {"NSString", NO, "length", @encode(NSUInteger), NativeABIUnsignedInteger, 0, {NULL}, {NativeABIObject}},
    {"NSString", NO, "description", @encode(id), NativeABIObject, 0, {NULL}, {NativeABIObject}},
    {"NSString", NO, "stringByAppendingString:", @encode(id), NativeABIObject, 1, {@encode(id)}, {NativeABIObject}},
    {"NSArray", YES, "arrayWithObject:", @encode(id), NativeABIObject, 1, {@encode(id)}, {NativeABIObject}},
    {"NSArray", NO, "count", @encode(NSUInteger), NativeABIUnsignedInteger, 0, {NULL}, {NativeABIObject}},
    {"NSArray", NO, "objectAtIndex:", @encode(id), NativeABIObject, 1, {@encode(NSUInteger)}, {NativeABIUnsignedInteger}},
    {"NSMutableArray", YES, "array", @encode(id), NativeABIObject, 0, {NULL}, {NativeABIObject}},
    {"NSMutableArray", NO, "addObject:", @encode(void), NativeABIVoid, 1, {@encode(id)}, {NativeABIObject}},
    {"NSDictionary", YES, "dictionaryWithObject:forKey:", @encode(id), NativeABIObject, 2, {@encode(id), @encode(id)}, {NativeABIObject, NativeABIObject}},
    {"NSDictionary", NO, "objectForKey:", @encode(id), NativeABIObject, 1, {@encode(id)}, {NativeABIObject}},
    {"NSURLComponents", NO, "scheme", @encode(id), NativeABIObject, 0, {NULL}, {NativeABIObject}},
    {"NSURLComponents", NO, "setScheme:", @encode(void), NativeABIVoid, 1, {@encode(id)}, {NativeABIObject}},
    {"NSNumber", YES, "numberWithBool:", @encode(id), NativeABIObject, 1, {@encode(BOOL)}, {NativeABIBoolean}},
    {"NSNumber", NO, "boolValue", @encode(BOOL), NativeABIBoolean, 0, {NULL}, {NativeABIObject}},
    {"NSNumber", YES, "numberWithInt:", @encode(id), NativeABIObject, 1, {@encode(int)}, {NativeABISignedInteger}},
    {"NSNumber", NO, "intValue", @encode(int), NativeABISignedInteger, 0, {NULL}, {NativeABIObject}},
    {"NSNumber", YES, "numberWithUnsignedLongLong:", @encode(id), NativeABIObject, 1, {@encode(unsigned long long)}, {NativeABIUnsignedInteger}},
    {"NSNumber", NO, "unsignedLongLongValue", @encode(unsigned long long), NativeABIUnsignedInteger, 0, {NULL}, {NativeABIObject}},
    {"NSNumber", YES, "numberWithFloat:", @encode(id), NativeABIObject, 1, {@encode(float)}, {NativeABIFloatingPoint}},
    {"NSNumber", NO, "floatValue", @encode(float), NativeABIFloatingPoint, 0, {NULL}, {NativeABIObject}},
    {"NSNumber", YES, "numberWithDouble:", @encode(id), NativeABIObject, 1, {@encode(double)}, {NativeABIFloatingPoint}},
    {"NSNumber", NO, "doubleValue", @encode(double), NativeABIFloatingPoint, 0, {NULL}, {NativeABIObject}},
    {"NSObject", NO, "description", @encode(id), NativeABIObject, 0, {NULL}, {NativeABIObject}}
};

static BOOL Fail(NSError **error, NativeInvocationErrorCode code, NSString *message) {
    if (error != NULL) {
        *error = [NSError errorWithDomain:NativeInvocationErrorDomain
                                     code:code
                                 userInfo:@{NSLocalizedDescriptionKey: message}];
    }
    return NO;
}

static BOOL IsIdentifierComponent(NSString *value) {
    if (value.length == 0) return NO;
    for (NSUInteger index = 0; index < value.length; index++) {
        unichar character = [value characterAtIndex:index];
        BOOL valid = (character >= 'A' && character <= 'Z') ||
            (character >= 'a' && character <= 'z') || character == '_' || character == '$' ||
            (index > 0 && character >= '0' && character <= '9');
        if (!valid) return NO;
    }
    return YES;
}

static BOOL IsValidSelector(NSString *selector) {
    if (selector.length == 0 || ([selector containsString:@":"] && ![selector hasSuffix:@":"])) return NO;
    NSArray<NSString *> *components = [selector componentsSeparatedByString:@":"];
    NSUInteger count = components.count;
    if ([selector hasSuffix:@":"]) count--;
    if (count == 0) return NO;
    for (NSUInteger index = 0; index < count; index++) {
        if (!IsIdentifierComponent(components[index])) return NO;
    }
    return YES;
}

static NSUInteger SelectorArity(NSString *selector) {
    NSUInteger count = 0;
    for (NSUInteger index = 0; index < selector.length; index++) {
        if ([selector characterAtIndex:index] == ':') count++;
    }
    return count;
}

static BOOL HasUnsupportedMethodFamily(SEL selector) {
    const char *name = sel_getName(selector);
    static const char *families[] = {"alloc", "new", "copy", "mutableCopy", "init"};
    for (NSUInteger index = 0; index < sizeof(families) / sizeof(families[0]); index++) {
        size_t length = strlen(families[index]);
        if (strncmp(name, families[index], length) == 0 &&
            (name[length] == '\0' || !islower((unsigned char)name[length]))) return YES;
    }
    return NO;
}

static Class DeclaringClass(Class requestedClass, SEL selector, BOOL classMethod) {
    for (Class current = requestedClass; current != Nil; current = class_getSuperclass(current)) {
        Class owner = classMethod ? object_getClass(current) : current;
        unsigned int count = 0;
        Method *methods = class_copyMethodList(owner, &count);
        BOOL found = NO;
        for (unsigned int index = 0; index < count; index++) {
            if (method_getName(methods[index]) == selector) {
                found = YES;
                break;
            }
        }
        free(methods);
        if (found) return current;
    }
    return Nil;
}

static const NativeReviewedSignature *ReviewedSignature(Class requestedClass, SEL selector, BOOL classMethod) {
    const char *className = class_getName(requestedClass);
    const char *selectorName = sel_getName(selector);
    for (NSUInteger index = 0; index < sizeof(kReviewedSignatures) / sizeof(kReviewedSignatures[0]); index++) {
        const NativeReviewedSignature *candidate = &kReviewedSignatures[index];
        if (candidate->classMethod == classMethod && strcmp(candidate->className, className) == 0 &&
            strcmp(candidate->selectorName, selectorName) == 0) return candidate;
    }
    return NULL;
}

static const char *UnqualifiedType(const char *encoding) {
    while (*encoding != '\0' && strchr("rnNoORV", *encoding) != NULL) encoding++;
    return encoding;
}

static BOOL TypeMatches(const char *actual, const char *expected) {
    actual = UnqualifiedType(actual);
    expected = UnqualifiedType(expected);
    if (actual[0] != expected[0]) return NO;
    if (actual[0] == '@') return actual[1] != '?';
    return YES;
}

static BOOL SignatureMatches(NSMethodSignature *signature, const NativeReviewedSignature *review) {
    if (signature.numberOfArguments != review->argumentCount + 2 ||
        !TypeMatches(signature.methodReturnType, review->returnType)) return NO;
    if (!TypeMatches([signature getArgumentTypeAtIndex:0], @encode(id)) ||
        !TypeMatches([signature getArgumentTypeAtIndex:1], @encode(SEL))) return NO;
    for (NSUInteger index = 0; index < review->argumentCount; index++) {
        if (!TypeMatches([signature getArgumentTypeAtIndex:index + 2], review->argumentTypes[index])) return NO;
    }
    return YES;
}

static BOOL IsSupportedABIType(const char *encoding, BOOL returnType) {
    encoding = UnqualifiedType(encoding);
    if (encoding[0] == '\0') return NO;
    if (encoding[0] == '@') return encoding[1] != '?';
    if (strchr("BcsilqCSILQfd", encoding[0]) != NULL) return YES;
    return returnType && encoding[0] == 'v';
}

static BOOL SignatureUsesSupportedABI(NSMethodSignature *signature) {
    if (!IsSupportedABIType(signature.methodReturnType, YES)) return NO;
    for (NSUInteger index = 2; index < signature.numberOfArguments; index++) {
        if (!IsSupportedABIType([signature getArgumentTypeAtIndex:index], NO)) return NO;
    }
    return YES;
}

static BOOL IsReceiverCompatible(id receiver, Class requestedClass) {
    for (Class actual = object_getClass(receiver); actual != Nil; actual = class_getSuperclass(actual)) {
        if (actual == requestedClass) return YES;
    }
    return NO;
}

static BOOL ResolveMethod(NSString *className, NSString *selectorName, BOOL classMethod, id receiver,
                          Class *requestedClass, id *target, Class *declaringClass, SEL *selector,
                          NSMethodSignature **signature, const NativeReviewedSignature **review, NSError **error) {
    if (!IsValidSelector(selectorName))
        return Fail(error, NativeInvocationErrorInvalidSelector, @"Invalid native selector.");

    Class nativeClass = NSClassFromString(className);
    if (nativeClass == Nil || strcmp(class_getName(nativeClass), className.UTF8String) != 0)
        return Fail(error, NativeInvocationErrorMissingClass, @"Native class was not found.");
    SEL nativeSelector = NSSelectorFromString(selectorName);
    Method method = classMethod ? class_getClassMethod(nativeClass, nativeSelector)
                                : class_getInstanceMethod(nativeClass, nativeSelector);
    if (method == NULL)
        return Fail(error, NativeInvocationErrorMissingSelector, @"Native selector was not found on the requested public type.");
    if (SelectorArity(selectorName) != (NSUInteger)method_getNumberOfArguments(method) - 2)
        return Fail(error, NativeInvocationErrorArgumentCount, @"Native selector argument count does not match its runtime signature.");
    if (HasUnsupportedMethodFamily(nativeSelector))
        return Fail(error, NativeInvocationErrorUnsupportedMethodFamily, @"Ownership-sensitive native method families are not supported.");

    id invocationTarget = nil;
    if (classMethod) {
        if (receiver != nil)
            return Fail(error, NativeInvocationErrorInvalidReceiver, @"Class methods do not accept an instance receiver.");
        invocationTarget = (id)nativeClass;
    } else {
        if (receiver == nil || !IsReceiverCompatible(receiver, nativeClass))
            return Fail(error, NativeInvocationErrorInvalidReceiver, @"Native receiver does not match the approved public type.");
        invocationTarget = receiver;
    }

    const char *encoding = method_getTypeEncoding(method);
    if (encoding == NULL)
        return Fail(error, NativeInvocationErrorInvalidSignature, @"Native method signature is unavailable.");
    NSMethodSignature *methodSignature = nil;
    @try {
        methodSignature = [NSMethodSignature signatureWithObjCTypes:encoding];
    } @catch (__unused NSException *exception) {
        return Fail(error, NativeInvocationErrorInvalidSignature, @"Native method signature is invalid.");
    }
    if (methodSignature == nil || methodSignature.numberOfArguments < 2 ||
        SelectorArity(selectorName) != methodSignature.numberOfArguments - 2)
        return Fail(error, NativeInvocationErrorInvalidSignature, @"Native method signature does not match its reviewed ABI.");
    if (!SignatureUsesSupportedABI(methodSignature))
        return Fail(error, NativeInvocationErrorUnsupportedSignature, @"Native method uses an unsupported Objective-C type encoding.");

    const NativeReviewedSignature *reviewedSignature = ReviewedSignature(nativeClass, nativeSelector, classMethod);
    if (reviewedSignature == NULL)
        return Fail(error, NativeInvocationErrorUnreviewedSignature, @"Native method signature is not reviewed for invocation.");
    if (!SignatureMatches(methodSignature, reviewedSignature))
        return Fail(error, NativeInvocationErrorInvalidSignature, @"Native method signature does not match its reviewed ABI.");

    Class declaration = DeclaringClass(nativeClass, nativeSelector, classMethod);
    if (declaration == Nil)
        return Fail(error, NativeInvocationErrorInvalidSignature, @"Native method declaration could not be verified.");
    if (requestedClass != NULL) *requestedClass = nativeClass;
    if (target != NULL) *target = invocationTarget;
    if (declaringClass != NULL) *declaringClass = declaration;
    if (selector != NULL) *selector = nativeSelector;
    if (signature != NULL) *signature = methodSignature;
    if (review != NULL) *review = reviewedSignature;
    return YES;
}

static NSDictionary<NSString *, id> *MethodMetadata(Class requestedClass, Class declaringClass,
                                                      SEL selector, BOOL classMethod,
                                                      NSMethodSignature *signature) {
    NSMutableArray<NSString *> *arguments = [NSMutableArray arrayWithCapacity:signature.numberOfArguments - 2];
    for (NSUInteger index = 2; index < signature.numberOfArguments; index++) {
        const char *encoding = UnqualifiedType([signature getArgumentTypeAtIndex:index]);
        [arguments addObject:[NSString stringWithFormat:@"%c", encoding[0]]];
    }
    const char *returnEncoding = UnqualifiedType(signature.methodReturnType);
    return @{
        @"requestedPublicType": [NSString stringWithUTF8String:class_getName(requestedClass)],
        @"declaringPublicType": [NSString stringWithUTF8String:class_getName(declaringClass)],
        @"selector": NSStringFromSelector(selector),
        @"classMethod": @(classMethod),
        @"receiverCompatible": @YES,
        @"argumentEncodings": arguments,
        @"returnEncoding": [NSString stringWithFormat:@"%c", returnEncoding[0]]
    };
}

static BOOL IsBooleanNumber(NSNumber *number) {
    return CFGetTypeID((__bridge CFTypeRef)number) == CFBooleanGetTypeID();
}

static BOOL IsFiniteIntegralNumber(NSNumber *number, NSDecimalNumber *minimum, NSDecimalNumber *maximum,
                                   NSDecimalNumber **result) {
    if (!isfinite(number.doubleValue)) return NO;
    NSDecimalNumber *decimal = [NSDecimalNumber decimalNumberWithDecimal:number.decimalValue];
    NSDecimalNumberHandler *rounding = [NSDecimalNumberHandler decimalNumberHandlerWithRoundingMode:NSRoundDown
                                                                                               scale:0
                                                                                    raiseOnExactness:NO
                                                                                     raiseOnOverflow:NO
                                                                                    raiseOnUnderflow:NO
                                                                                 raiseOnDivideByZero:NO];
    NSDecimalNumber *integral = [decimal decimalNumberByRoundingAccordingToBehavior:rounding];
    if ([decimal compare:integral] != NSOrderedSame || [decimal compare:minimum] == NSOrderedAscending ||
        [decimal compare:maximum] == NSOrderedDescending) return NO;
    if (result != NULL) *result = decimal;
    return YES;
}

static BOOL ReadInteger(NSNumber *number, const char *encoding, NativeABIKind kind,
                        long long *signedValue, unsigned long long *unsignedValue) {
    if (IsBooleanNumber(number)) return NO;
    BOOL signedInteger = kind == NativeABISignedInteger;
    long long low = 0, high = 0;
    unsigned long long unsignedHigh = 0;
    if (signedInteger) {
        switch (encoding[0]) {
            case 'c': low = SCHAR_MIN; high = SCHAR_MAX; break;
            case 's': low = SHRT_MIN; high = SHRT_MAX; break;
            case 'i': low = INT_MIN; high = INT_MAX; break;
            case 'l': low = LONG_MIN; high = LONG_MAX; break;
            case 'q': low = LLONG_MIN; high = LLONG_MAX; break;
            default: return NO;
        }
    } else {
        switch (encoding[0]) {
            case 'C': unsignedHigh = UCHAR_MAX; break;
            case 'S': unsignedHigh = USHRT_MAX; break;
            case 'I': unsignedHigh = UINT_MAX; break;
            case 'L': unsignedHigh = ULONG_MAX; break;
            case 'Q': unsignedHigh = ULLONG_MAX; break;
            default: return NO;
        }
    }

    const char *source = number.objCType;
    if (![number isKindOfClass:[NSDecimalNumber class]] && source != NULL &&
        source[0] != '\0' && source[1] == '\0') {
        if (strchr("csilq", source[0]) != NULL) {
            long long value = number.longLongValue;
            if (signedInteger) {
                if (value < low || value > high) return NO;
                if (signedValue != NULL) *signedValue = value;
            } else {
                if (value < 0 || (unsigned long long)value > unsignedHigh) return NO;
                if (unsignedValue != NULL) *unsignedValue = (unsigned long long)value;
            }
            return YES;
        }
        if (strchr("CSILQ", source[0]) != NULL) {
            unsigned long long value = number.unsignedLongLongValue;
            if (value > (signedInteger ? (unsigned long long)high : unsignedHigh)) return NO;
            if (signedInteger && signedValue != NULL) *signedValue = (long long)value;
            if (!signedInteger && unsignedValue != NULL) *unsignedValue = value;
            return YES;
        }
    }

    NSDecimalNumber *minimum = signedInteger
        ? [NSDecimalNumber decimalNumberWithString:[NSString stringWithFormat:@"%lld", low]]
        : [NSDecimalNumber zero];
    NSDecimalNumber *maximum = signedInteger
        ? [NSDecimalNumber decimalNumberWithString:[NSString stringWithFormat:@"%lld", high]]
        : [NSDecimalNumber decimalNumberWithString:[NSString stringWithFormat:@"%llu", unsignedHigh]];
    NSDecimalNumber *converted = nil;
    if (!IsFiniteIntegralNumber(number, minimum, maximum, &converted)) return NO;
    if (signedInteger && signedValue != NULL) *signedValue = converted.longLongValue;
    if (!signedInteger && unsignedValue != NULL) *unsignedValue = converted.unsignedLongLongValue;
    return YES;
}

static BOOL SetArgument(NSInvocation *invocation, NSUInteger index, id value,
                        const char *encoding, NativeABIKind kind, NSError **error) {
    encoding = UnqualifiedType(encoding);
    char code = encoding[0];
    if (kind == NativeABIObject && code == '@' && encoding[1] != '?') {
        id argument = value == NSNull.null ? nil : value;
        if (argument != nil && ![argument isKindOfClass:[NSObject class]])
            return Fail(error, NativeInvocationErrorInvalidArgument, @"Native object argument is invalid.");
        [invocation setArgument:&argument atIndex:index];
        return YES;
    }
    if (kind == NativeABIBoolean && (code == 'B' || code == 'c')) {
        if (![value isKindOfClass:[NSNumber class]] || !IsBooleanNumber(value))
            return Fail(error, NativeInvocationErrorInvalidArgument, @"Native Boolean argument is invalid.");
        if (code == 'B') {
            BOOL argument = [value boolValue];
            [invocation setArgument:&argument atIndex:index];
        } else {
            signed char argument = [value boolValue] ? 1 : 0;
            [invocation setArgument:&argument atIndex:index];
        }
        return YES;
    }
    if (kind == NativeABISignedInteger || kind == NativeABIUnsignedInteger) {
        if (![value isKindOfClass:[NSNumber class]])
            return Fail(error, NativeInvocationErrorInvalidArgument, @"Native integer argument is invalid.");
        long long signedValue = 0;
        unsigned long long unsignedValue = 0;
        if (!ReadInteger(value, encoding, kind, &signedValue, &unsignedValue))
            return Fail(error, NativeInvocationErrorInvalidArgument, @"Native integer argument is nonintegral or out of range.");
        switch (code) {
            case 'c': { char argument = (char)signedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 's': { short argument = (short)signedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 'i': { int argument = (int)signedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 'l': { long argument = (long)signedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 'q': { long long argument = signedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 'C': { unsigned char argument = (unsigned char)unsignedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 'S': { unsigned short argument = (unsigned short)unsignedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 'I': { unsigned int argument = (unsigned int)unsignedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 'L': { unsigned long argument = (unsigned long)unsignedValue; [invocation setArgument:&argument atIndex:index]; break; }
            case 'Q': { unsigned long long argument = unsignedValue; [invocation setArgument:&argument atIndex:index]; break; }
            default: return Fail(error, NativeInvocationErrorUnsupportedSignature, @"Native integer encoding is unsupported.");
        }
        return YES;
    }
    if (kind == NativeABIFloatingPoint && (code == 'f' || code == 'd')) {
        if (![value isKindOfClass:[NSNumber class]] || IsBooleanNumber(value) || !isfinite([value doubleValue]))
            return Fail(error, NativeInvocationErrorInvalidArgument, @"Native floating-point argument is invalid.");
        double number = [value doubleValue];
        if (code == 'f') {
            if (fabs(number) > FLT_MAX)
                return Fail(error, NativeInvocationErrorInvalidArgument, @"Native floating-point argument is out of range.");
            float argument = (float)number;
            if (!isfinite(argument))
                return Fail(error, NativeInvocationErrorInvalidArgument, @"Native floating-point argument is out of range.");
            [invocation setArgument:&argument atIndex:index];
        } else {
            double argument = number;
            [invocation setArgument:&argument atIndex:index];
        }
        return YES;
    }
    return Fail(error, NativeInvocationErrorUnsupportedSignature, @"Native argument encoding is unsupported.");
}

static id ReadReturnValue(NSInvocation *invocation, const char *encoding, NativeABIKind kind, NSError **error) {
    encoding = UnqualifiedType(encoding);
    char code = encoding[0];
    if (kind == NativeABIVoid && code == 'v') return NSNull.null;
    if (kind == NativeABIObject && code == '@' && encoding[1] != '?') {
        __unsafe_unretained id unretained = nil;
        [invocation getReturnValue:&unretained];
        id retained = unretained;
        return retained ?: NSNull.null;
    }
    if (kind == NativeABIBoolean && (code == 'B' || code == 'c')) {
        if (code == 'B') {
            BOOL value = NO;
            [invocation getReturnValue:&value];
            return @(value);
        }
        signed char value = 0;
        [invocation getReturnValue:&value];
        return @(value != 0);
    }
    if (kind == NativeABISignedInteger) {
        switch (code) {
            case 'c': { char value = 0; [invocation getReturnValue:&value]; return @(value); }
            case 's': { short value = 0; [invocation getReturnValue:&value]; return @(value); }
            case 'i': { int value = 0; [invocation getReturnValue:&value]; return @(value); }
            case 'l': { long value = 0; [invocation getReturnValue:&value]; return @(value); }
            case 'q': { long long value = 0; [invocation getReturnValue:&value]; return @(value); }
        }
    }
    if (kind == NativeABIUnsignedInteger) {
        switch (code) {
            case 'C': { unsigned char value = 0; [invocation getReturnValue:&value]; return @(value); }
            case 'S': { unsigned short value = 0; [invocation getReturnValue:&value]; return @(value); }
            case 'I': { unsigned int value = 0; [invocation getReturnValue:&value]; return @(value); }
            case 'L': { unsigned long value = 0; [invocation getReturnValue:&value]; return @(value); }
            case 'Q': { unsigned long long value = 0; [invocation getReturnValue:&value]; return @(value); }
        }
    }
    if (kind == NativeABIFloatingPoint) {
        if (code == 'f') {
            float value = 0;
            [invocation getReturnValue:&value];
            if (isfinite(value)) return @(value);
        }
        if (code == 'd') {
            double value = 0;
            [invocation getReturnValue:&value];
            if (isfinite(value)) return @(value);
        }
    }
    Fail(error, NativeInvocationErrorUnsupportedReturn, @"Native return encoding is unsupported or nonfinite.");
    return nil;
}

@implementation NativeInvocationAdapter

+ (NSDictionary<NSString *,id> *)inspectClassNamed:(NSString *)className
                                       selectorName:(NSString *)selectorName
                                       classMethod:(BOOL)classMethod
                                          receiver:(id)receiver
                                              error:(NSError **)error {
    Class requestedClass = Nil;
    Class declaringClass = Nil;
    SEL selector = NULL;
    NSMethodSignature *signature = nil;
    if (!ResolveMethod(className, selectorName, classMethod, receiver, &requestedClass, NULL,
                       &declaringClass, &selector, &signature, NULL, error)) return nil;
    return MethodMetadata(requestedClass, declaringClass, selector, classMethod, signature);
}

+ (id)invokeClassNamed:(NSString *)className
          selectorName:(NSString *)selectorName
          classMethod:(BOOL)classMethod
             receiver:(id)receiver
            arguments:(NSArray *)arguments
 expectedDeclaringType:(NSString *)expectedDeclaringType
                 error:(NSError **)error {
    id target = nil;
    SEL selector = NULL;
    NSMethodSignature *signature = nil;
    const NativeReviewedSignature *review = NULL;
    Class declaringClass = Nil;
    if (!ResolveMethod(className, selectorName, classMethod, receiver, NULL, &target,
                       &declaringClass, &selector, &signature, &review, error)) return nil;
    if (declaringClass == Nil ||
        ![expectedDeclaringType isEqualToString:[NSString stringWithUTF8String:class_getName(declaringClass)]]) {
        Fail(error, NativeInvocationErrorInvalidSignature, @"Native method declaration changed after authorization.");
        return nil;
    }
    if (arguments.count != review->argumentCount) {
        Fail(error, NativeInvocationErrorArgumentCount, @"Native argument count does not match the reviewed selector.");
        return nil;
    }

    @try {
        NSInvocation *invocation = [NSInvocation invocationWithMethodSignature:signature];
        invocation.target = target;
        invocation.selector = selector;
        for (NSUInteger index = 0; index < review->argumentCount; index++) {
            if (!SetArgument(invocation, index + 2, arguments[index], review->argumentTypes[index],
                             review->argumentKinds[index], error)) return nil;
        }
        [invocation retainArguments];
        [invocation invoke];
        return ReadReturnValue(invocation, review->returnType, review->returnKind, error);
    } @catch (__unused NSException *exception) {
        Fail(error, NativeInvocationErrorInvocationException, @"Native invocation raised an Objective-C exception.");
        return nil;
    }
}

+ (NSString *)publicSurfaceClassNameForReceiver:(id)receiver
                              authorizedClassNames:(NSArray<NSString *> *)authorizedClassNames {
    if (receiver == nil) return nil;
    for (Class current = object_getClass(receiver); current != Nil; current = class_getSuperclass(current)) {
        const char *runtimeName = class_getName(current);
        for (NSString *candidate in authorizedClassNames) {
            Class approvedClass = NSClassFromString(candidate);
            if (approvedClass == current && strcmp(runtimeName, candidate.UTF8String) == 0) return candidate;
        }
    }
    return nil;
}

+ (BOOL)containsPublicClassNamed:(NSString *)className {
    Class nativeClass = NSClassFromString(className);
    return nativeClass != Nil && strcmp(class_getName(nativeClass), className.UTF8String) == 0;
}

@end
