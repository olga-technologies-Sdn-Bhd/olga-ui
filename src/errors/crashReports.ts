import { getApps } from '@react-native-firebase/app';
import { getCrashlytics, recordError } from '@react-native-firebase/crashlytics';
import { ApiError } from '../api/client';

// Sends errors to Firebase Crashlytics. Crashes in native code are reported by
// the SDK itself; this adds the JavaScript errors the app survives.

// These come from the JavaScript engine and describe code ("undefined is not a
// function"). Any other message can carry what the member typed, so it stays here.
const ENGINE_ERRORS = ['TypeError', 'ReferenceError', 'RangeError'];

// False for an app that isn't registered in Firebase, and in development.
export function crashReportsOn() {
  return !__DEV__ && getApps().length > 0;
}

// Creating Crashlytics also installs the library's own global error handler,
// which would report raw messages. Call this before setting ours, which replaces it.
export function startCrashReports() {
  if (crashReportsOn()) getCrashlytics();
}

export function reportError(source: string, error: unknown) {
  if (!crashReportsOn()) return;
  const name = error instanceof ApiError ? `ApiError ${error.code}` : error instanceof Error ? error.name : 'Unknown';
  const detail = error instanceof Error && ENGINE_ERRORS.includes(error.name) ? `: ${error.message}` : '';
  const safe = new Error(`${source}: ${name}${detail}`);
  // Where it happened, without the first line (it repeats the message).
  const frames = error instanceof Error ? (error.stack ?? '').split('\n').filter((line) => /^\s*at /.test(line)) : [];
  if (frames.length) safe.stack = [`${name}`, ...frames].join('\n');
  recordError(getCrashlytics(), safe, name);
}
