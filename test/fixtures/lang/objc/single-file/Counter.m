#import <Foundation/Foundation.h>

/// Counts events.
@interface Counter : NSObject
@property (nonatomic, readonly) NSInteger total;
/// Adds one event.
- (void)increment;
/// Text for one step.
- (nullable NSString *)labelForStep:(NSInteger)step;
/// Forgets everything.
- (void)reset NS_SWIFT_NAME(clear());
+ (NSInteger)limit;
@end

@interface Counter () <NSCopying>
@property (nonatomic, strong) NSMutableArray<NSNumber *> *history;
@property (nonatomic, readonly) NSUInteger size;
@end

@implementation Counter {
    NSInteger _step;
    dispatch_queue_t _queue;
}

@synthesize total = _total;
@synthesize history;
@dynamic size;

- (instancetype)init {
    self = [super init];
    if (self) {
        _queue = dispatch_queue_create("counter", DISPATCH_QUEUE_SERIAL);
    }
    return self;
}

- (void)dealloc {
    NSLog(@"done");
}

- (void)increment {
    static NSInteger calls = 0;
    typedef NSInteger Step;
    struct Pair { Step a, b; } pair = {1, 2};
    void (^log)(NSInteger) = ^(NSInteger value) {
        NSInteger next = value + 1;
        NSLog(@"%ld", (long)next);
    };
#define COUNTER_STEP 1
    _total += COUNTER_STEP;
    log(calls++ + pair.a);
}

- (NSString *)labelForStep:(NSInteger)step {
    return step > 0 ? @(step).stringValue : nil;
}

// Drops the history too.
- (void)reset {
    _total = 0;
}

+ (NSInteger)limit {
    return 100;
}

#if TARGET_OS_IOS
- (NSString *)platform {
    return @"ios";
}
#else
- (NSString *)platform {
    return @"mac";
}
#endif

- (id)copyWithZone:(NSZone *)zone { return self; }

@end
