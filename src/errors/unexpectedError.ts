import { CircleAlert, WifiOff } from 'lucide-react-native';
import { ApiError, isTransient, REQUEST_CANCELLED } from '../api/client';
import { showDialog } from '../components/DialogHost';
import { reportError, startCrashReports } from './crashReports';

// The last line of defence. Screens handle the errors they expect and say what
// happened; anything they miss ends here as a dialog, instead of closing the
// app (an uncaught JavaScript error in a release build) or failing silently (a
// rejected promise nobody caught).
//
// It can't catch a crash in native code (Swift, Kotlin or a library's own):
// the system closes the app before any JavaScript runs. Crashlytics reports those.

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
declare const ErrorUtils: { getGlobalHandler(): GlobalHandler; setGlobalHandler(handler: GlobalHandler): void };
type RejectionTracker = { allRejections: boolean; onUnhandled: (id: number, error: unknown) => void; onHandled: (id: number) => void };
declare const HermesInternal: { enablePromiseRejectionTracker?: (options: RejectionTracker) => void } | undefined;

// No internet can fail many calls at once, and again on every retry.
const CONNECTION_QUIET_MS = 60000;

let dialogOpen = false;
let connectionShownAt = 0;
let appShown = false;
let installed = false;

function isCancelled(error: unknown) {
  return (error instanceof ApiError && error.code === REQUEST_CANCELLED) || (error instanceof Error && error.name === 'AbortError');
}

// Names and codes only: a message can carry what the member typed.
function logUnexpected(source: string, error: unknown) {
  const what = error instanceof ApiError ? `${error.code}, correlation_id=${error.correlationId ?? 'none'}` : error instanceof Error ? error.name : 'unknown';
  console.warn(`[unexpected] ${source}: ${what}`);
}

// One at a time: a second problem while the dialog is up adds nothing.
export function showUnexpectedError(source: string, error: unknown) {
  if (isCancelled(error)) return;
  logUnexpected(source, error);
  const connection = isTransient(error);
  if (!connection) reportError(source, error);
  if (dialogOpen) return;
  if (connection) {
    if (Date.now() - connectionShownAt < CONNECTION_QUIET_MS) return;
    connectionShownAt = Date.now();
  }
  dialogOpen = true;
  const closed = () => {
    dialogOpen = false;
  };
  showDialog(
    connection ? "Couldn't reach Ol-ga" : 'Something went wrong',
    connection ? 'Check your connection and try again.' : "That didn't work. Please try again. If it keeps happening, close Ol-ga and open it again.",
    [{ text: 'OK', style: 'cancel', onPress: closed }], // cancel: also runs on Back or a tap outside
    { icon: connection ? WifiOff : CircleAlert, tone: connection ? 'warning' : 'danger' }
  );
}

// Called once the first screen is drawn. Before that there is nothing to show
// a dialog over, so a start-up failure keeps React Native's own handling.
export function markAppShown() {
  appShown = true;
}

// Release builds only: in development the red box with the stack is more use.
export function installErrorGuards() {
  if (__DEV__ || installed) return;
  installed = true;
  const previous = ErrorUtils.getGlobalHandler();
  startCrashReports();
  ErrorUtils.setGlobalHandler((error, isFatal) => {
    if (!appShown) {
      previous(error, isFatal);
      return;
    }
    showUnexpectedError('uncaught error', error);
  });
  if (typeof HermesInternal !== 'undefined') {
    HermesInternal?.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, error) => showUnexpectedError('unhandled rejection', error),
      onHandled: () => {},
    });
  }
}
