#import "ABCPalette.h"

@implementation ABCPalette

/// The palette everyone shares.
+ (instancetype)palette {
    static ABCPalette *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ shared = [[self alloc] initWithName:@"shared"]; });
    return shared;
}

/// A copy of this palette.
- (ABCPalette *)palette {
    return [[ABCPalette alloc] initWithName:self.name];
}

- (instancetype)initWithName:(NSString *)name {
    return [self initWithName:name color:nil];
}

- (instancetype)initWithName:(NSString *)name color:(UIColor *)color
{
    self = [super init];
    return self;
}

//
// How much red there is.
// From 0 to 1.
- (CGFloat)red { return 0; }

- (void)setRed:(CGFloat)red { }

- (CGFloat)mix:(CGFloat)first :(CGFloat)second { return (first + second) / 2; }

- (void)log:(NSString *)format, ... {
    SEL action = @selector(log:);
    NSLog(@"%@", NSStringFromSelector(action));
}

- describe { return self.name; }

- (NSInteger) tableView : (UITableView *) tableView
    numberOfRowsInSection :  (NSInteger) section
{
    return 0;
}

- (UITableViewCell *)tableView:(UITableView *)tableView /* the only one */
         cellForRowAtIndexPath:(NSIndexPath *)path // section is always 0
{
    return [UITableViewCell new];
}

- (void)notify:(id)__attribute__((unused)) sender name:(NSString *)name {
    [NSNotificationCenter.defaultCenter postNotificationName:name object:nil];
}

- (void)fillRect:(CGRect)rect withColor:(UIColor *)color alpha:(CGFloat)alpha cornerRadius:(CGFloat)cornerRadius
     borderWidth:(CGFloat)borderWidth borderColor:(UIColor *)borderColor animated:(BOOL)animated
      completion:(void (^)(BOOL finished))completion {
    if (completion) completion(YES);
}

@end
