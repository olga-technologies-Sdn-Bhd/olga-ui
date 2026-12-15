import { useEffect, useMemo, useState } from 'react';
import { coreApi } from '../api/core';
import type { SciContact } from '../api/types';
import { useConnectedContacts } from './connectedContacts';

// What each person does ("Deputy VC, private university"). The SCI list only
// carries names, so: a member's own headline from their profile, otherwise the
// job title and company on the member's phone or Google contact card.
const headlines = new Map<string, string | null>();
const PARALLEL = 4;
const LOOKUP_MAX = 60;

const key = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

export function useDesignations(people: SciContact[]): Record<string, string> {
  const { all } = useConnectedContacts();
  const [version, setVersion] = useState(0);

  // Member headlines, a few at a time, once per app run.
  useEffect(() => {
    let cancelled = false;
    const todo = [
      ...new Set(
        people
          .slice(0, LOOKUP_MAX)
          .map((p) => p.contact_member_id)
          .filter((id): id is string => !!id && !headlines.has(id))
      ),
    ];
    if (!todo.length) return;
    const work = async () => {
      for (let id = todo.shift(); id && !cancelled; id = todo.shift()) {
        const profile = await coreApi.getMember(id).catch(() => null);
        headlines.set(id, profile?.headline?.trim() || null);
        if (!cancelled) setVersion((v) => v + 1);
      }
    };
    Array.from({ length: PARALLEL }, work);
    return () => {
      cancelled = true;
    };
  }, [people]);

  return useMemo(() => {
    const cards = new Map<string, string>();
    for (const c of all) {
      const line = [c.jobTitle?.trim(), c.company?.trim()].filter(Boolean).join(', ');
      if (c.displayName && line && !cards.has(key(c.displayName))) cards.set(key(c.displayName), line);
    }
    const out: Record<string, string> = {};
    for (const p of people) {
      const line = (p.contact_member_id && headlines.get(p.contact_member_id)) || cards.get(key(p.label));
      if (line) out[p.link_id] = line;
    }
    return out;
    // version: re-read when a headline arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, all, version]);
}
