/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import notifee from '@notifee/react-native';
import { installErrorGuards } from './src/errors/unexpectedError';

// Unexpected errors show a dialog instead of closing the app.
installErrorGuards();

// A reminder tapped while the app is in the background: the app opens and
// startPushTaps picks it up, so nothing to do here (notifee needs the handler).
notifee.onBackgroundEvent(async () => {});

AppRegistry.registerComponent(appName, () => App);
