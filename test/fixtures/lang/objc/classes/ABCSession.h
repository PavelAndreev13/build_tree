#import <UIKit/UIKit.h>

@class ABCRequest;
@protocol ABCSessionDelegate;

NS_ASSUME_NONNULL_BEGIN

/// Called when a request finishes.
typedef void (^ABCCompletion)(NSData *_Nullable data, NSError *_Nullable error);

/// Keeps one connection to the server.
/// Safe to use from any thread.
API_AVAILABLE(ios(13.0))
NS_SWIFT_NAME(Session)
@interface ABCSession : UIResponder <NSCopying, NSSecureCoding> {
    // Set once, read from several queues.
    NSURL *_baseURL;
@private
    NSUInteger _retries, *_failures;
    __weak id<ABCSessionDelegate> _delegate;  // not retained
    BOOL _verbose;
@public
    struct { unsigned int didStart : 1; } _flags;
}

#pragma mark - Properties
/// The address every request starts from.
@property (nonatomic, copy, readonly) NSURL *baseURL;
/** Shared by the whole application. */
@property (class, nonatomic, readonly) ABCSession *sharedSession;
@property (nonatomic, weak, nullable) IBOutlet UILabel *statusLabel;
@property (nonatomic, copy, nullable) void (^onChange)(NSInteger state);
@property (nonatomic) CGFloat width, height;
@property (nonatomic, getter=isOpen) BOOL open API_DEPRECATED("Use state.", ios(13.0, 15.0));
@property id tag;

#pragma mark - Life cycle

- (instancetype)initWithURL:(NSURL *)url NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new __attribute__((unavailable("Use initWithURL:.")));

/*!
 * Starts one request.
 * @return nil when the session is closed.
 */
- (nullable ABCRequest *)sendData:(NSData *)data
                      withTimeout:(NSTimeInterval)timeout
                       completion:(nullable ABCCompletion)completion;
- (IBAction)reconnect:(id)sender;
- (void)log:(NSString *)format, ... NS_FORMAT_FUNCTION(1, 2);

@end

@interface ABCSession (Uploading) <NSURLSessionDelegate>
@property (nonatomic, readonly) NSInteger pendingUploads;
- (void)cancelUploads;
@end

@compatibility_alias ABCConnection ABCSession;

/// Keeps values in order.
@interface ABCQueue<__covariant ObjectType> : NSObject <NSFastEnumeration>
- (void)push:(ObjectType)value;
- (nullable ObjectType)pop;
@end

@interface ABCNameQueue : ABCQueue<NSString *> <NSCoding>
@end

/// The root of everything that is not an NSObject.
NS_ROOT_CLASS
@interface ABCRoot
@end

NS_ASSUME_NONNULL_END
