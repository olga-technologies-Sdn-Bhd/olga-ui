import type { EventArg, NavigationProp, ParamListBase } from '@react-navigation/native';
import { navigationRef } from './navigationRef';

// A screen opened in another tab (Home -> a place in Events) goes back to the
// tab it was opened from, not to that tab's own list. Works for the back
// button, Android's back and the iOS swipe alike.

type NavState = { index?: number; routes: { key: string; name: string; state?: unknown }[] };

// Where each cross-tab screen came from, by route key.
const origin = new Map<string, string>();
const seen = new Set<string>();
let lastTab: string | undefined;

function focused(): { tab: string; key: string; depth: number } | undefined {
  let state = navigationRef.getRootState() as NavState | undefined;
  let tab: string | undefined;
  while (state) {
    const index = state.index ?? 0;
    const route = state.routes[index];
    if (!route) return undefined;
    if (route.name.endsWith('Tab')) tab = route.name;
    const inner = route.state as NavState | undefined;
    if (!inner && tab) return { tab, key: route.key, depth: index };
    state = inner;
  }
  return undefined;
}

// Call on every navigation state change.
export function trackTabOrigin() {
  if (!navigationRef.isReady()) return;
  const now = focused();
  if (!now) return;
  if (!seen.has(now.key)) {
    seen.add(now.key);
    // A new screen above a tab's first one, pushed from a different tab.
    if (lastTab && lastTab !== now.tab && now.depth > 0) origin.set(now.key, lastTab);
  } else if (lastTab !== now.tab) {
    // Back on a screen through the tab bar: its back is ordinary again.
    origin.delete(now.key);
  }
  lastTab = now.tab;
}

// Every tab stack's screenListeners: going back from a cross-tab screen also
// returns to the tab it came from.
export function returnToTabListeners({ navigation, route }: { navigation: NavigationProp<ParamListBase>; route: { key: string } }) {
  return {
    beforeRemove: (e: EventArg<'beforeRemove', true, { action: { type: string } }>) => {
      const from = origin.get(route.key);
      if (!from) return;
      origin.delete(route.key);
      const type = e.data.action.type;
      if (type !== 'GO_BACK' && type !== 'POP') return;
      navigation.getParent()?.navigate(from);
    },
  };
}
