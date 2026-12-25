import { useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { AppState } from 'react-native';
import { getMemberId, newIdempotencyKey } from '../../api/client';
import { coreApi } from '../../api/core';
import { navigationRef } from '../../navigation/navigationRef';
import { useLive } from '../../context/LiveContext';

// Navigation parameters alone must never authorize automatic broadcasting.
let pending: { key: string; owner: string; mode: string; until: number } | undefined;

export function useIntentGate(mode: string | undefined, resume: string | undefined,
  start: () => Promise<void>, error: (message: string | null) => void) {
  const { applyGoals } = useLive();
  const focused = useIsFocused();
  const running = useRef(false);
  const serial = useRef(0);
  const latest = useRef(start);
  latest.current = start;
  const [prepared, setPrepared] = useState(0);
  const owner = getMemberId();
  useEffect(() => () => { serial.current++; running.current = false; }, [focused, mode, owner]);
  useEffect(() => {
    if (prepared && prepared === serial.current && focused && AppState.currentState === 'active') {
      serial.current++;
      void latest.current();
    }
  }, [prepared, focused]);

  async function check() {
    if (!mode || !focused || !owner || running.current) return;
    const ticket = ++serial.current;
    running.current = true;
    error(null);
    try {
      for (let attempt = 0; attempt < 16; attempt++) {
        if (ticket !== serial.current || owner !== getMemberId()) return;
        const goals = await coreApi.primaryIntent();
        if (ticket !== serial.current || owner !== getMemberId() || AppState.currentState !== 'active') return;
        if (goals.status === 'READY' && goals.offer_text && goals.want_text) {
          applyGoals(goals.offer_text, goals.want_text);
          setPrepared(ticket);
          return;
        }
        if (goals.status !== 'PROCESSING') {
          const key = newIdempotencyKey();
          pending = { key, owner, mode, until: Date.now() + 10 * 60_000 };
          const params = { resumeLive: key };
          if (goals.venture_id) navigationRef.navigate('HomeTab', { screen: 'OfferWant',
            params: { ...params, ventureId: goals.venture_id }, initial: false });
          else navigationRef.navigate('HomeTab', { screen: 'Business', params: { ...params, setup: true }, initial: false });
          return;
        }
        error('Preparing your intent…');
        await new Promise<void>(resolve => setTimeout(() => resolve(), 2000));
      }
      if (ticket === serial.current) error('Your intent is still processing. Try Go Live again shortly.');
    } catch {
      if (ticket === serial.current) error('Could not verify your intent. Check your connection and try again.');
    } finally {
      if (ticket === serial.current) running.current = false;
    }
  }
  const checkRef = useRef(check);
  checkRef.current = check;
  useEffect(() => {
    if (!focused || !mode || !resume || !pending || resume !== pending.key) return;
    const request = pending;
    pending = undefined;
    if (request.owner === owner && request.mode === mode && request.until > Date.now()) void checkRef.current();
  }, [focused, mode, resume, owner]);
  return checkRef;
}
