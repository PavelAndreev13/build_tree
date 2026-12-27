/**
 * What places answer that are asked for a name, and which answer counts. Three rules hold for every place, and each is written once, here:
 *   whole path first    a place that has the whole name wins over a place that has only its beginning: `choose`;
 *   several candidates  of several places that have it one is taken, as a guess: `choose`;
 *   certainty           an answer is as certain as the weakest thing on the way to it: `weaken`.
 */
import type { Provenance } from '../types.ts';
import { compare, sharedDirs } from './common.ts';
import { keyOf, pathOf, weakest, type ResolvedName } from './targets.ts';

/**
 * Why a place has no answer. Of several reasons the last one in this list counts.
 *   unknown  nothing is called so;
 *   open     a namespace is; the rest of the name is not in this part of it, but may be in another;
 *   passed   another declaration is, and the rest of the name is not inside it: whatever is found elsewhere is a guess;
 *   stop     the name is imported, and nobody knows what it leads to: no namesake may replace it.
 */
const MISSES = ['unknown', 'open', 'passed', 'stop'] as const;
export type Miss = (typeof MISSES)[number];
export type Outcome = ResolvedName | Miss;

export const isAnswer = (outcome: Outcome): outcome is ResolvedName => typeof outcome === 'object';
export const answerOf = (outcome: Outcome): ResolvedName | null => (isAnswer(outcome) ? outcome : null);

export const weaken = (outcome: Outcome, prov: Provenance): Outcome =>
  isAnswer(outcome) ? { to: outcome.to, prov: weakest(outcome.prov, prov) } : outcome;

/** Negative when `a` is to be taken before `b`. */
export type Preference = (a: ResolvedName, b: ResolvedName) => number;

/**
 * The one outcome of several places that are asked together. Those with the whole name win over those with only its beginning,
 * and among them the first one, or the one that `prefer` puts first. Either choice is a guess.
 */
export function choose(outcomes: readonly Outcome[], prefer: Preference = () => 0): Outcome {
  const answers = outcomes.filter(isAnswer);
  const miss = MISSES.findLast((reason) => outcomes.includes(reason)) ?? 'unknown';
  let [best] = answers;
  if (!best) return miss;
  for (const answer of answers) if (prefer(answer, best) < 0) best = answer;

  const { to } = best;
  const isAlone = answers.every((answer) => keyOf(answer.to) === keyOf(to)) && miss !== 'passed' && miss !== 'stop';
  // The same answer twice is one answer. Where it was chosen from several, the others are still there, so the less certain way counts.
  return { to, prov: isAlone ? answers.map(({ prov }) => prov).reduce(weakest) : 'heuristic' };
}

/** Ask one place after the other until one answers or stops the search. */
export function firstOf(places: Iterable<Outcome>): Outcome {
  const asked: Outcome[] = [];
  for (const outcome of places) {
    asked.push(outcome);
    if (isAnswer(outcome) || outcome === 'stop') break;
  }
  return choose(asked);
}

/** A declaration says more than a file or a package. */
export const declarationsFirst: Preference = (a, b) => Number(b.to.t === 'sym') - Number(a.to.t === 'sym');

/** The target that shares most directories with a file, then the first by path. */
export const nearestTo = (path: string): Preference => (a, b) =>
  sharedDirs(pathOf(b.to), path) - sharedDirs(pathOf(a.to), path) || compare(pathOf(a.to), pathOf(b.to)) || compare(keyOf(a.to), keyOf(b.to));
