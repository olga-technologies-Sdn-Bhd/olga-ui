import { useEffect, useState } from 'react';
import { coreApi } from '../api/core';
import { useAuth } from '../context/AuthContext';
import { businessesFrom, chooseBusiness, SavedBusiness } from './business';
import { loadBusiness, saveBusiness } from './businessStore';

// The member's business: what is saved on the phone first, then Core's answer
// (so one made before a reinstall comes back). Offline keeps the saved one.
// `ready` is false until the phone's copy has been read.
export function useBusiness(refreshKey?: unknown): { business: SavedBusiness | null; ready: boolean } {
  const { memberId } = useAuth();
  const [business, setBusiness] = useState<SavedBusiness | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    if (!memberId) {
      setReady(true);
      return;
    }
    (async () => {
      const saved = await loadBusiness(memberId);
      if (!active) return;
      setBusiness(saved);
      setReady(true);
      try {
        const found = chooseBusiness(saved, businessesFrom(await coreApi.listVentures()));
        if (found && active) {
          setBusiness(found);
          if (found.venture_id !== saved?.venture_id || found.name !== saved?.name) await saveBusiness(memberId, found);
        }
      } catch {
        // Offline or Core asleep: what is on the phone stays.
      }
    })();
    return () => {
      active = false;
    };
  }, [memberId, refreshKey]);

  return { business, ready };
}
