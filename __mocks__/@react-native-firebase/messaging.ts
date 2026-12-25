// Jest stand-in for the native Firebase Messaging module.
export const AuthorizationStatus = { NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2, EPHEMERAL: 3 };
export const getMessaging = jest.fn(() => ({}));
export const getToken = jest.fn(async () => null);
export const getAPNSToken = jest.fn(async () => null);
export const hasPermission = jest.fn(async () => AuthorizationStatus.DENIED);
export const requestPermission = jest.fn(async () => AuthorizationStatus.DENIED);
export const registerDeviceForRemoteMessages = jest.fn(async () => {});
export const getInitialNotification = jest.fn(async () => null);
export const onNotificationOpenedApp = jest.fn(() => () => {});
export const onTokenRefresh = jest.fn(() => () => {});
export const onMessage = jest.fn(() => () => {});
