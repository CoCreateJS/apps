#import <Foundation/Foundation.h>
#import <limits.h>
#import <math.h>
#import "NativeInvocationAdapter.h"

struct IOS042Point {
    double x;
    double y;
};

@interface IOS042InheritedFixture : NSObject
@end

@implementation IOS042InheritedFixture
@end

@interface IOS042UnsupportedFixture : NSObject
- (void)takePointer:(void *)value;
- (void)takeBlock:(void (^)(void))value;
- (void)takePoint:(struct IOS042Point)value;
- (void (*)(void))functionPointer;
@end

@implementation IOS042UnsupportedFixture
- (void)takePointer:(void *)value { (void)value; }
- (void)takeBlock:(void (^)(void))value { (void)value; }
- (void)takePoint:(struct IOS042Point)value { (void)value; }
- (void (*)(void))functionPointer { return NULL; }
@end

static void Require(BOOL condition, NSString *message) {
    if (!condition) {
        NSLog(@"FAILED: %@", message);
        abort();
    }
}

static BOOL HasCode(NSError *error, NativeInvocationErrorCode code) {
    return [error.domain isEqualToString:NativeInvocationErrorDomain] && error.code == code;
}

static id Invoke(NSString *className, NSString *selector, BOOL classMethod, id receiver,
                 NSArray *arguments, NSError **error) {
    NSDictionary *metadata = [NativeInvocationAdapter inspectClassNamed:className selectorName:selector
                                                             classMethod:classMethod receiver:receiver error:error];
    NSString *declaringType = metadata[@"declaringPublicType"];
    if (declaringType == nil) return nil;
    return [NativeInvocationAdapter invokeClassNamed:className selectorName:selector
                                          classMethod:classMethod receiver:receiver
                                            arguments:arguments expectedDeclaringType:declaringType error:error];
}

int main(void) {
    @autoreleasepool {
        NSError *error = nil;
        NSDictionary *metadata = [NativeInvocationAdapter inspectClassNamed:@"NSString"
                                                                 selectorName:@"stringWithString:"
                                                                 classMethod:YES receiver:nil error:&error];
        if (metadata == nil || error != nil) {
            NSLog(@"DIAGNOSTIC class method lookup: metadata=%@ errorDomain=%@ errorCode=%ld errorDescription=%@",
                  metadata, error.domain, (long)error.code, error.localizedDescription);
        }
        Require(metadata != nil && error == nil, @"class method lookup");
        Require([metadata[@"requestedPublicType"] isEqual:@"NSString"] &&
                [metadata[@"classMethod"] boolValue] && [metadata[@"argumentEncodings"] count] == 1,
                @"metadata exposes exact public invocation details");

        NSString *text = Invoke(@"NSString", @"stringWithString:", YES, nil, @[@"native"], &error);
        Require([text isEqual:@"native"] && error == nil, @"reviewed object return and string argument");
        metadata = [NativeInvocationAdapter inspectClassNamed:@"NSString" selectorName:@"length"
                                                  classMethod:NO receiver:text error:&error];
        Require(metadata != nil && [metadata[@"receiverCompatible"] boolValue], @"class-cluster receiver matches its public surface");
        Require(!metadata[@"actualReceiverClass"], @"private runtime subclass names are not exposed");
        Require([[NativeInvocationAdapter publicSurfaceClassNameForReceiver:text authorizedClassNames:@[@"NSString"]]
                isEqualToString:@"NSString"], @"class-cluster receiver maps to its approved public surface");
        Require([NativeInvocationAdapter publicSurfaceClassNameForReceiver:text authorizedClassNames:@[]] == nil,
                @"unapproved runtime subclasses do not become public surfaces");
        Require([Invoke(@"NSString", @"length", NO, text, @[], &error) unsignedLongLongValue] == 6,
                @"instance method lookup and unsigned result");

        NSNumber *signedNumber = Invoke(@"NSNumber", @"numberWithInt:", YES, nil, @[@42], &error);
        Require([Invoke(@"NSNumber", @"intValue", NO, signedNumber, @[], &error) intValue] == 42,
                @"signed integer argument and return");
        error = nil;
        NSNumber *unsignedNumber = Invoke(@"NSNumber", @"numberWithUnsignedLongLong:", YES, nil,
                                          @[@(ULLONG_MAX)], &error);
        NSError *factoryError = error;
        error = nil;
        id unsignedResult = unsignedNumber == nil ? nil :
            Invoke(@"NSNumber", @"unsignedLongLongValue", NO, unsignedNumber, @[], &error);
        if (unsignedNumber == nil || unsignedResult == nil ||
            [unsignedResult unsignedLongLongValue] != ULLONG_MAX || factoryError != nil || error != nil) {
            NSLog(@"DIAGNOSTIC unsigned round trip: input=%llu factory=%@ factoryErrorDomain=%@ factoryErrorCode=%ld factoryErrorDescription=%@ getter=%@ getterErrorDomain=%@ getterErrorCode=%ld getterErrorDescription=%@",
                  ULLONG_MAX, unsignedNumber, factoryError.domain, (long)factoryError.code,
                  factoryError.localizedDescription, unsignedResult, error.domain, (long)error.code,
                  error.localizedDescription);
        }
        Require(unsignedNumber != nil && factoryError == nil && unsignedResult != nil && error == nil &&
                [unsignedResult unsignedLongLongValue] == ULLONG_MAX,
                @"unsigned integer argument and return");
        NSNumber *boolean = Invoke(@"NSNumber", @"numberWithBool:", YES, nil, @[@YES], &error);
        Require([Invoke(@"NSNumber", @"boolValue", NO, boolean, @[], &error) boolValue],
                @"Boolean argument and return");
        NSNumber *floating = Invoke(@"NSNumber", @"numberWithDouble:", YES, nil, @[@2.5], &error);
        Require(fabs([Invoke(@"NSNumber", @"doubleValue", NO, floating, @[], &error) doubleValue] - 2.5) < 0.0001,
                @"floating-point argument and return");

        NSObject *identity = [NSObject new];
        NSArray *array = Invoke(@"NSArray", @"arrayWithObject:", YES, nil, @[identity], &error);
        Require(array.firstObject == identity, @"object identity survives invocation");
        Require([Invoke(@"NSArray", @"objectAtIndex:", NO, array, @[@0], &error) isEqual:identity],
                @"Foundation collection arguments and results");
        NSDictionary *dictionary = Invoke(@"NSDictionary", @"dictionaryWithObject:forKey:", YES, nil,
                                          @[identity, @"key"], &error);
        Require(dictionary[@"key"] == identity, @"dictionary object arguments preserve identity");

        NSURLComponents *components = [NSURLComponents new];
        Require(Invoke(@"NSURLComponents", @"setScheme:", NO, components, @[@"https"], &error) == NSNull.null &&
                [Invoke(@"NSURLComponents", @"scheme", NO, components, @[], &error) isEqual:@"https"],
                @"reviewed property setter and getter use separate selectors");

        IOS042InheritedFixture *inherited = [IOS042InheritedFixture new];
        metadata = [NativeInvocationAdapter inspectClassNamed:@"NSObject" selectorName:@"description"
                                                  classMethod:NO receiver:inherited error:&error];
        Require([metadata[@"declaringPublicType"] isEqual:@"NSObject"], @"inherited public declaration identified");
        Require([Invoke(@"NSObject", @"description", NO, inherited, @[], &error) isKindOfClass:[NSString class]],
                @"inherited method dispatches on the actual receiver");
        error = nil;
        Require([NativeInvocationAdapter invokeClassNamed:@"NSObject" selectorName:@"description"
                                               classMethod:NO receiver:inherited arguments:@[]
                                     expectedDeclaringType:@"NSString" error:&error] == nil &&
                HasCode(error, NativeInvocationErrorInvalidSignature), @"changed declaration cannot pass authorization");

        NSMutableArray *mutable = Invoke(@"NSMutableArray", @"array", YES, nil, @[], &error);
        Require(Invoke(@"NSMutableArray", @"addObject:", NO, mutable, @[@"item"], &error) == NSNull.null,
                @"void return becomes JSON-compatible null");
        error = nil;
        Require(Invoke(@"NSMutableArray", @"addObject:", NO, mutable, @[NSNull.null], &error) == nil &&
                HasCode(error, NativeInvocationErrorInvocationException), @"Objective-C exception is contained");

        error = nil;
        Require(Invoke(@"NSString", @"stringWithString:", YES, nil, @[], &error) == nil &&
                HasCode(error, NativeInvocationErrorArgumentCount), @"incorrect argument count rejects");
        error = nil;
        Require([NativeInvocationAdapter inspectClassNamed:@"MissingIOS042Class" selectorName:@"description"
                                                  classMethod:NO receiver:nil error:&error] == nil &&
                HasCode(error, NativeInvocationErrorMissingClass), @"missing class rejects");
        error = nil;
        Require([NativeInvocationAdapter inspectClassNamed:@"NSString" selectorName:@"missingSelector"
                                                  classMethod:NO receiver:text error:&error] == nil &&
                HasCode(error, NativeInvocationErrorMissingSelector), @"missing selector rejects");
        error = nil;
        Require([NativeInvocationAdapter inspectClassNamed:@"NSString" selectorName:@"length"
                                                  classMethod:NO receiver:array error:&error] == nil &&
                HasCode(error, NativeInvocationErrorInvalidReceiver), @"receiver surface mismatch rejects");
        error = nil;
        Require(Invoke(@"NSNumber", @"numberWithInt:", YES, nil, @[@(LLONG_MAX)], &error) == nil &&
                HasCode(error, NativeInvocationErrorInvalidArgument), @"integer overflow rejects");
        error = nil;
        Require(Invoke(@"NSNumber", @"numberWithDouble:", YES, nil, @[@(INFINITY)], &error) == nil &&
                HasCode(error, NativeInvocationErrorInvalidArgument), @"nonfinite number rejects");

        IOS042UnsupportedFixture *unsupported = [IOS042UnsupportedFixture new];
        for (NSString *selector in @[@"takePointer:", @"takeBlock:", @"takePoint:", @"functionPointer"]) {
            error = nil;
            Require([NativeInvocationAdapter inspectClassNamed:@"IOS042UnsupportedFixture" selectorName:selector
                                                      classMethod:NO receiver:unsupported error:&error] == nil &&
                    HasCode(error, NativeInvocationErrorUnsupportedSignature), @"unsupported ABI encoding rejects");
        }
        error = nil;
        Require([NativeInvocationAdapter inspectClassNamed:@"NSString" selectorName:@"stringWithFormat:"
                                                  classMethod:YES receiver:nil error:&error] == nil &&
                HasCode(error, NativeInvocationErrorUnreviewedSignature), @"variadic method is rejected by fail-closed review");
        error = nil;
        Require([NativeInvocationAdapter inspectClassNamed:@"NSObject" selectorName:@"init"
                                                  classMethod:NO receiver:identity error:&error] == nil &&
                HasCode(error, NativeInvocationErrorUnsupportedMethodFamily), @"initializer family is deferred");

        NSLog(@"NativeInvocationValidation passed");
    }
    return 0;
}
