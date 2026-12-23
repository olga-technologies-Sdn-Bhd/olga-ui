#import <OlgaAppSpec/OlgaAppSpec.h>
#import <AuthenticationServices/AuthenticationServices.h>
#import <UIKit/UIKit.h>

@interface RCTOlgaDeferredCheckIn : NativeOlgaDeferredCheckInSpecBase
    <NativeOlgaDeferredCheckInSpec, ASWebAuthenticationPresentationContextProviding>
@end

@implementation RCTOlgaDeferredCheckIn {
  ASWebAuthenticationSession *_session;
}

+ (NSString *)moduleName { return @"OlgaDeferredCheckIn"; }

- (void)recover:(NSString *)browserUrl callbackScheme:(NSString *)callbackScheme
        resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_main_queue(), ^{
    if ([[NSUserDefaults standardUserDefaults] boolForKey:@"olgaDeferredCheckInComplete"]) {
      resolve(@"");
      return;
    }
    if (self->_session) {
      reject(@"HANDOFF_BUSY", @"Check-in recovery is already open", nil);
      return;
    }
    NSURL *url = [NSURL URLWithString:browserUrl];
    if (![[url scheme] isEqualToString:@"https"] || callbackScheme.length == 0) {
      reject(@"HANDOFF_INVALID", @"Invalid check-in recovery configuration", nil);
      return;
    }
    __block __weak ASWebAuthenticationSession *expectedSession = nil;
    self->_session = [[ASWebAuthenticationSession alloc]
        initWithURL:url callbackURLScheme:callbackScheme
        completionHandler:^(NSURL *callback, NSError *error) {
          // Completion may arrive synchronously from start; defer session cleanup.
          dispatch_async(dispatch_get_main_queue(), ^{
            if (!expectedSession || self->_session != expectedSession) return;
            self->_session = nil;
            if (error || ![callback.scheme isEqualToString:callbackScheme] ||
                ![callback.host isEqualToString:@"deferred-check-in"]) {
              reject(@"HANDOFF_UNAVAILABLE", @"Check-in recovery was not completed", nil);
              return;
            }
            resolve(callback.fragment ?: @"");
          });
        }];
    expectedSession = self->_session;
    self->_session.presentationContextProvider = self;
    self->_session.prefersEphemeralWebBrowserSession = NO;
    ASWebAuthenticationSession *session = self->_session;
    if (![session start]) {
      self->_session = nil;
      reject(@"HANDOFF_UNAVAILABLE", @"Could not open check-in recovery", nil);
      return;
    }

    // A network failure must not leave the member stuck at the launch screen.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      if (self->_session != session) return;
      self->_session = nil;
      [session cancel];
      reject(@"HANDOFF_UNAVAILABLE", @"Check-in recovery timed out", nil);
    });
  });
}

- (ASPresentationAnchor)presentationAnchorForWebAuthenticationSession:(ASWebAuthenticationSession *)session
{
  return UIApplication.sharedApplication.delegate.window;
}

- (void)complete:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [[NSUserDefaults standardUserDefaults] setBool:YES forKey:@"olgaDeferredCheckInComplete"];
  resolve(nil);
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeOlgaDeferredCheckInSpecJSI>(params);
}
@end
