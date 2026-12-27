#ifndef ABCTypes_h
#define ABCTypes_h

#import <Foundation/Foundation.h>

#ifdef __cplusplus
extern "C" {
#endif

NS_ASSUME_NONNULL_BEGIN

/// State of a session.
typedef NS_ENUM(NSInteger, ABCState) {
    /// Nothing has started yet.
    ABCStateIdle = 0,
    ABCStateRunning,  ///< bytes are moving
    ABCStateFailed API_DEPRECATED("Use ABCErrorCode.", ios(13.0, 15.0)),
} NS_SWIFT_NAME(State);

typedef NS_OPTIONS(NSUInteger, ABCUploadOptions) {
    ABCUploadOptionNone = 0,
    ABCUploadOptionCompress = 1 << 0,
    ABCUploadOptionRetry = 1 << 1
};

typedef NS_CLOSED_ENUM(uint8_t, ABCDirection) { ABCDirectionIn, ABCDirectionOut };

FOUNDATION_EXPORT NSErrorDomain const ABCErrorDomain;

/* Codes of ABCErrorDomain. */
typedef NS_ERROR_ENUM(ABCErrorDomain, ABCErrorCode) {
    ABCErrorCodeUnknown = -1,
    ABCErrorCodeTimeout = 100
};

typedef enum : NSUInteger {
    ABCModeFast,
    ABCModeSlow
} ABCMode;

/// Name of a setting.
typedef NSString *ABCKey NS_TYPED_EXTENSIBLE_ENUM;
FOUNDATION_EXPORT ABCKey const ABCKeyUser;

NSString *ABCStateName(ABCState state) NS_SWIFT_UNAVAILABLE("Use description.");

NS_ASSUME_NONNULL_END

#ifdef __cplusplus
}
#endif

#endif /* ABCTypes_h */
