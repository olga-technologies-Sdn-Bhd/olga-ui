import type { SciContact, SciGoal } from '../api/types';
import { countOrNull, displayScore, isHistory } from './score';

// Pure helpers for the SCI graphics. They only place and colour what the
// server sent; no score, band or count is worked out here.

export type BandKey = 'NETWORK' | 'WAITLIST' | 'REPOSITORY';

// Where a person sits on the network map, by the server's lifecycle state.
export type OrbitKind = 'connected' | 'joined' | 'invited' | 'estimated';

export function orbitKind(c: Pick<SciContact, 'lifecycle_state'>): OrbitKind {
  switch (c.lifecycle_state) {
    case 'CONNECTED':
      return 'connected';
    case 'JOINED':
    case 'REQUEST_PENDING':
      return 'joined';
    case 'INVITED':
      return 'invited';
    default:
      return 'estimated';
  }
}

// A steady angle per person (from the link ID), so a refresh never moves a dot.
export function stableAngle(id: string): number {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 1000003;
  // The golden ratio spreads nearby hashes (IDs that differ by one letter)
  // far apart round the circle.
  const turn = (h * 0.6180339887498949) % 1;
  return turn * Math.PI * 2;
}

// How far from the centre a score sits: 0 at 100, 1 at 0 (or no score).
export const orbitDistance = (score: number | null): number =>
  score === null ? 1 : 1 - Math.max(0, Math.min(100, score)) / 100;

export const ORBIT_CAP = 40;

// The people drawn on the map: active ones, best scores first, at most 40.
export function orbitPeople(contacts: SciContact[], cap = ORBIT_CAP): SciContact[] {
  return contacts
    .filter((c) => !isHistory(c))
    .sort((a, b) => (displayScore(b.score) ?? -1) - (displayScore(a.score) ?? -1))
    .slice(0, cap);
}

// "Priya Sharma" -> "PS", "arun" -> "A", "" -> "?".
export function initialsOf(label: string | null | undefined): string {
  const words = (label ?? '').trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '');
  return letters.join('') || '?';
}

// The goal as the hero ring shows it, or null when there is none to show.
export type GoalView = { value: number; percent: number; remaining: number; ticks: { percent: number; reached: boolean }[] };

const DEFAULT_TICKS = [25, 50, 75];

export function goalView(goal: SciGoal | null | undefined, count: number | null): GoalView | null {
  const value = countOrNull(goal?.goal_value);
  const percent = countOrNull(goal?.progress_percent);
  if (!goal || value === null || value <= 0 || percent === null) return null;
  const clamped = Math.max(0, Math.min(100, percent));
  const fromServer = Array.isArray(goal.milestones) ? goal.milestones.map((m) => countOrNull(m?.percent)).filter((p): p is number => p !== null) : [];
  const marks = Array.from(new Set([...DEFAULT_TICKS, ...fromServer])).filter((p) => p > 0 && p < 100).sort((a, b) => a - b);
  return {
    value,
    percent: clamped,
    remaining: count === null ? value : Math.max(0, value - count),
    ticks: marks.map((p) => ({ percent: p, reached: fromServer.includes(p) || clamped >= p })),
  };
}

// The four parts of the band bar, from the summary's own counts. NETWORK is
// split into the people who count now and those who would once they connect.
export type BandPart = { key: 'SCI' | 'POTENTIAL' | 'WAITLIST' | 'REPOSITORY'; count: number | null };

export function bandParts(s: { sci_count?: unknown; potential_count?: unknown; waitlist_count?: unknown; repository_count?: unknown } | null | undefined): BandPart[] {
  return [
    { key: 'SCI', count: countOrNull(s?.sci_count) },
    { key: 'POTENTIAL', count: countOrNull(s?.potential_count) },
    { key: 'WAITLIST', count: countOrNull(s?.waitlist_count) },
    { key: 'REPOSITORY', count: countOrNull(s?.repository_count) },
  ];
}

// "–" for a number the server didn't send.
export const countText = (n: number | null, format: (n: number) => string): string => (n === null ? '–' : format(n));
