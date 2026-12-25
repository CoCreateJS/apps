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
                                                         error:(NSError * _Nullable * _Nullable)error;

+ (nullable id)invokeClassNamed:(NSString *)className
                   selectorName:(NSString *)selectorName
                   classMethod:(BOOL)classMethod
                      receiver:(nullable id)receiver
                     arguments:(NSArray *)arguments
                          error:(NSError * _Nullable * _Nullable)error;

@end

NS_ASSUME_NONNULL_END
