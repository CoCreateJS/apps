#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const NativeInvocationErrorDomain;

typedef NS_ENUM(NSInteger, NativeInvocationErrorCode) {
    NativeInvocationErrorMissingClass = 1,
    NativeInvocationErrorInvalidSelector,
    NativeInvocationErrorMissingSelector,
    NativeInvocationErrorInvalidReceiver,
    NativeInvocationErrorInvalidSignature,
    NativeInvocationErrorArgumentCount,
    NativeInvocationErrorUnreviewedSignature,
    NativeInvocationErrorInvalidArgument,
    NativeInvocationErrorUnsupportedSignature,
    NativeInvocationErrorUnsupportedReturn,
    NativeInvocationErrorUnsupportedMethodFamily,
    NativeInvocationErrorInvocationException
};

@interface NativeInvocationAdapter : NSObject

+ (nullable NSDictionary<NSString *, id> *)inspectClassNamed:(NSString *)className
                                                  selectorName:(NSString *)selectorName
                                                  classMethod:(BOOL)classMethod
                                                     receiver:(nullable id)receiver
                                                         error:(NSError * _Nullable * _Nullable)error
    NS_SWIFT_NAME(inspect(classNamed:selectorName:classMethod:receiver:));

+ (nullable id)invokeClassNamed:(NSString *)className
                   selectorName:(NSString *)selectorName
                   classMethod:(BOOL)classMethod
                      receiver:(nullable id)receiver
                     arguments:(NSArray *)arguments
          expectedDeclaringType:(NSString *)expectedDeclaringType
                          error:(NSError * _Nullable * _Nullable)error
    NS_SWIFT_NAME(invoke(classNamed:selectorName:classMethod:receiver:arguments:expectedDeclaringType:));

+ (nullable NSString *)publicSurfaceClassNameForReceiver:(id)receiver
                                      authorizedClassNames:(NSArray<NSString *> *)authorizedClassNames
    NS_SWIFT_NAME(publicSurface(forReceiver:authorizedClassNames:));

+ (BOOL)containsPublicClassNamed:(NSString *)className
    NS_SWIFT_NAME(containsPublicClass(named:));

@end

NS_ASSUME_NONNULL_END
