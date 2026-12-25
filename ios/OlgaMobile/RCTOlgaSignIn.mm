#import <OlgaAppSpec/OlgaAppSpec.h>
#import <AuthenticationServices/AuthenticationServices.h>
#import <GoogleSignIn/GoogleSignIn.h>
#import <UIKit/UIKit.h>

@interface RCTOlgaSignIn : NativeOlgaSignInSpecBase
  <NativeOlgaSignInSpec, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding>
@end

@implementation RCTOlgaSignIn {
  RCTPromiseResolveBlock _resolve;
  RCTPromiseRejectBlock _reject;
  ASAuthorizationController *_controller;
}
+ (NSString *)moduleName { return @"OlgaSignIn"; }

- (void)finish:(NSDictionary *)result cancelled:(BOOL)cancelled {
  auto resolve = _resolve;
  auto reject = _reject;
  _resolve = nil;
  _reject = nil;
  _controller = nil;
  if (!resolve) return;
  if (![result[@"token"] length]) {
    reject(cancelled ? @"SIGN_IN_CANCELLED" : @"SIGN_IN_FAILED", @"Sign-in did not complete.", nil);
    return;
  }
  NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
  resolve([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]);
}

- (void)authenticate:(NSString *)provider nonce:(NSString *)nonce audience:(NSString *)audience
             resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIWindow *window = UIApplication.sharedApplication.delegate.window;
    UIViewController *vc = window.rootViewController;
    while (vc.presentedViewController) vc = vc.presentedViewController;
    if (self->_resolve || !vc) { reject(@"SIGN_IN_BUSY", @"Try again.", nil); return; }
    self->_resolve = [resolve copy];
    self->_reject = [reject copy];
    if ([provider isEqualToString:@"APPLE"]) {
      ASAuthorizationAppleIDRequest *request = [[[ASAuthorizationAppleIDProvider alloc] init] createRequest];
      request.requestedScopes = @[ASAuthorizationScopeFullName, ASAuthorizationScopeEmail];
      request.nonce = nonce;
      self->_controller = [[ASAuthorizationController alloc] initWithAuthorizationRequests:@[request]];
      self->_controller.delegate = self;
      self->_controller.presentationContextProvider = self;
      [self->_controller performRequests];
      return;
    }
    NSString *client = [NSBundle.mainBundle objectForInfoDictionaryKey:@"GIDClientID"];
    GIDSignIn *google = GIDSignIn.sharedInstance;
    google.configuration = [[GIDConfiguration alloc] initWithClientID:client serverClientID:audience];
    [google signInWithPresentingViewController:vc hint:nil additionalScopes:nil nonce:nonce
      completion:^(GIDSignInResult *result, NSError *error) {
        [self finish:@{@"token":result.user.idToken.tokenString ?: @"", @"name":result.user.profile.name ?: @""}
           cancelled:error.code == kGIDSignInErrorCodeCanceled];
      }];
  });
}

- (ASPresentationAnchor)presentationAnchorForAuthorizationController:(ASAuthorizationController *)controller {
  return UIApplication.sharedApplication.delegate.window;
}
- (void)authorizationController:(ASAuthorizationController *)controller didCompleteWithAuthorization:(ASAuthorization *)auth {
  ASAuthorizationAppleIDCredential *credential = (ASAuthorizationAppleIDCredential *)auth.credential;
  NSString *name = credential.fullName ? [NSPersonNameComponentsFormatter localizedStringFromPersonNameComponents:credential.fullName style:NSPersonNameComponentsFormatterStyleDefault options:0] : @"";
  [self finish:@{@"token":[[NSString alloc] initWithData:credential.identityToken encoding:NSUTF8StringEncoding] ?: @"",
                 @"code":[[NSString alloc] initWithData:credential.authorizationCode encoding:NSUTF8StringEncoding] ?: @"",
                 @"name":name ?: @""} cancelled:NO];
}
- (void)authorizationController:(ASAuthorizationController *)controller didCompleteWithError:(NSError *)error {
  [self finish:nil cancelled:error.code == ASAuthorizationErrorCanceled];
}
- (void)clear:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_main_queue(), ^{ [GIDSignIn.sharedInstance signOut]; resolve(nil); });
}
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeOlgaSignInSpecJSI>(params);
}
@end
