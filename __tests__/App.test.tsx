/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import { Splash } from '../src/components/Splash';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-keychain', () => ({ getGenericPassword: jest.fn(async () => false) }));
jest.mock('@react-native-documents/viewer', () => ({ viewDocument: jest.fn() }));

// These native services load before sign-in but have no implementation in Jest.
jest.mock('react-native-camera-kit', () => ({ Camera: 'Camera', CameraType: { Back: 'back' } }));
jest.mock('@react-native-documents/picker', () => ({ pick: jest.fn(), keepLocalCopy: jest.fn() }));
jest.mock('react-native-blob-util', () => ({ fs: { dirs: { CacheDir: '/cache' } } }));
jest.mock('react-native-nitro-sound', () => ({
  AudioEncoderAndroidType: { AAC: 3 },
  OutputFormatAndroidType: { MPEG_4: 2 },
  createSound: () => ({
    setSubscriptionDuration: jest.fn(),
    addPlayBackListener: jest.fn(),
    addPlaybackEndListener: jest.fn(),
  }),
}));
jest.mock('../src/api/warmup', () => ({ warmUpApis: jest.fn() }));

test('renders the splash screen during startup', async () => {
  jest.useFakeTimers();
  let app: ReturnType<typeof ReactTestRenderer.create> | undefined;
  try {
    await ReactTestRenderer.act(async () => {
      app = ReactTestRenderer.create(<App />);
    });
    expect(app?.root.findAllByType(Splash)).toHaveLength(1);
  } finally {
    await ReactTestRenderer.act(async () => { app?.unmount(); });
    jest.useRealTimers();
  }
});
