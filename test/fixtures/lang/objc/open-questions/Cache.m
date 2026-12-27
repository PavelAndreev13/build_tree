#import <Foundation/Foundation.h>
#import "CacheIndex.h"

typedef struct Slot {
    NSUInteger offset;
} Slot;

/// Keeps values in memory.
@interface Cache : NSObject {
    NSUInteger hits;
}
@property (class, nonatomic, readonly) Cache *shared;
@property (nonatomic, copy, readonly) NSString *title;
@property (nonatomic, copy) NSString *name;
+ (nullable Cache *)parent;
- (nullable Cache *)parent;
@end

@interface Cache ()
@property (nonatomic, copy, readwrite) NSString *title;
/// Created on first use.
@property (nonatomic, strong) NSMutableDictionary *values;
@end

@implementation Cache

static NSString *const kDefaultName = @"default";

static NSUInteger SlotEnd(Slot slot) {
    return slot.offset + 1;
}

+ (Cache *)shared {
    static Cache *cache;
    return cache ?: (cache = [Cache new]);
}

- (NSMutableDictionary *)values {
    if (!_values) _values = [NSMutableDictionary dictionary];
    return _values;
}

- (NSUInteger)hits {
    return hits + SlotEnd((Slot){0});
}

+ (NSString *)name {
    return kDefaultName;
}

+ (Cache *)parent {
    return nil;
}

- (Cache *)parent {
    return nil;
}

@end

@interface CacheIndex ()
- (void)rebuild;
- (void)dump;
@end

@implementation CacheIndex

- (void)rebuild {
}

#if DEBUG
- (void)dump {
    NSLog(@"debug");
}
#else
- (void)dump {
}
#endif

@end
