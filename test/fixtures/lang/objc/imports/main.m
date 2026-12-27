//
//  main.m
//

#import "AppDelegate.h"
#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#include <stdio.h>
#include "net/socket.h"
# import "UIImage+Resize.h"
#import "Demo-Swift.h"
@import CoreData;
@import os.log;  // a submodule
#import APP_CONFIG_HEADER

#if __has_include(<Sentry/Sentry.h>)
#import <Sentry/Sentry.h>
#else
@import WebKit;
#endif

#import "net/socket.h"

@class SessionStore, ImageCache;
@protocol AppRouting;
@protocol AppLogging, AppTracking;

/// Starts the application.
int main(int argc, char *argv[]) {
#include "startup.inc"
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass([AppDelegate class]));
    }
}
