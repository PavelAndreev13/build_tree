#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>

/// Upper bound for one grid.
#define ABC_MAX_ITEMS 64
#define ABC_CLAMP(x, lo, hi) \
    MIN(MAX((x), (lo)), (hi))
#define ABC_DEBUG

/// Posted when the grid changes.
NSString *const ABCGridDidChange = @"ABCGridDidChange";
FOUNDATION_EXPORT const CGFloat ABCGridSpacing;
static const NSTimeInterval kFade = 0.3, kDelay = 0.1;
static NSInteger gridCount;
const char *ABCGridTag = "grid";
static void (^gridLogger)(NSString *) = ^(NSString *line) {
    NSString *text = line;
    NSLog(@"%@", text);
};

/// Position of one item.
typedef struct {
    NSInteger row, column;
    __unsafe_unretained id owner;  // not retained
    unsigned int locked : 1;
} ABCCell;

struct ABCInsets {
    CGFloat top;
    union {
        CGFloat side;
        CGFloat sides[2];
    };
};
struct ABCGridStore;

union ABCValue { int number; float fraction; };

typedef struct ABCGridStore *ABCGridRef;
typedef unsigned long ABCTicks, *ABCTicksRef;
typedef NSInteger (^ABCCellBlock)(ABCCell cell);
typedef NSComparisonResult (*ABCCellCompare)(ABCCell a, ABCCell b);

enum ABCEdge { ABCEdgeTop, ABCEdgeBottom = 4 };
enum { ABCGridMinimum = 1, ABCGridMaximum = 9 };

static BOOL ABCCellEqual(ABCCell a, ABCCell b) __attribute__((const));
/// Builds a position.
static ABCCell ABCCellMake(NSInteger, NSInteger);

CG_INLINE CGFloat ABCInsetsWidth(struct ABCInsets insets) {
    return insets.side * 2;
}

static BOOL ABCCellEqual(ABCCell a, ABCCell b) {
    return a.row == b.row && a.column == b.column;
}

__attribute__((noinline))
static ABCCell ABCCellMake(NSInteger row, NSInteger column) {
    enum { Unlocked = 0 };
    static ABCCell last;
    last = (ABCCell){.row = row, .column = column, .locked = Unlocked};
    gridCount += 1;
    return last;
}

#if TARGET_OS_IOS
static CGFloat ABCGridScale(void) { return 2; }
#else
static CGFloat ABCGridScale(void) { return 1; }
#endif
