#import "NSString+ABCTrim.h"
#import "ABCReport.h"

@protocol ABCTrimming
- (NSString *)abc_trimmed;
@end

/// Removes spaces.
@interface NSString (ABCTrim) <ABCTrimming>
@property (nonatomic, readonly) BOOL abc_isBlank;
- (NSString *)abc_trimmed;
@end

/// Splits text.
@interface NSString (ABCLines)
- (NSArray<NSString *> *)abc_lines;
@end

@implementation NSString (ABCTrim)

@dynamic abc_isBlank;

- (NSString *)abc_trimmed {
    return [self stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
}

@end

@implementation NSString (ABCLines)

- (NSArray<NSString *> *)abc_lines {
    return [self componentsSeparatedByString:@"\n"];
}

@end

@interface NSArray<ObjectType> (ABCMap)
- (NSArray *)abc_map:(id (^)(ObjectType item))transform;
@end

@implementation NSArray (ABCMap)

/// Applies a block to every item.
- (NSArray *)abc_map:(id (^)(id item))transform {
    NSMutableArray *result = [NSMutableArray arrayWithCapacity:self.count];
    for (id item in self) {
        [result addObject:transform(item)];
    }
    return result;
}

@end

@implementation ABCReport

- (NSString *)summary {
    return @"";
}

@end

@implementation ABCReport (Export)

- (NSData *)exportedData {
    return [NSData data];
}

@end
