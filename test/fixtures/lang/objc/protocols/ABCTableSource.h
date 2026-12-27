#import <Foundation/Foundation.h>

@class ABCTable;
@protocol ABCTheme;

/// One line of a table.
@protocol ABCRow <NSObject>
@property (nonatomic, copy, readonly) NSString *title;
- (void)select;
@end

// TODO: split reading from editing.
/// Tells a table what to show.
@protocol ABCTableSource <NSObject, NSCopying>

- (NSInteger)numberOfRowsInTable:(ABCTable *)table;
- (id<ABCRow>)table:(ABCTable *)table rowAtIndex:(NSInteger)index;
- (id<ABCRow>)table:(ABCTable *)table rowForKey:(NSString *)key;

@optional
/// Asked before every reload.
- (BOOL)tableShouldReload:(ABCTable *)table;
// MARK: Defaults
+ (NSInteger)defaultRowCount;
#if TARGET_OS_IOS
- (void)table:(ABCTable *)table didTapRow:(id<ABCRow>)row;
#endif

@required
@property (nonatomic, readonly, nullable) id<ABCTheme> theme;

@end

__attribute__((objc_runtime_name("ABCMarkerProtocol")))
@protocol ABCMarker
@end

/// Rows kept in memory.
@interface ABCListSource : NSObject <ABCTableSource>
@property (nonatomic, copy) NSArray<id<ABCRow>> *rows;
@end
