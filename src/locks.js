// @ts-check
/**
 * @file Uses the group ristretto255, from @noble/curves, to lock cards. That library does
 * the encryption; this only chooses what to lock.
 *
 * A card is a point, a lock is a secret number that multiplies it, and its key is the
 * inverse of that number. So locks can be put on and taken off in any order. For them to
 * tell nothing:
 * - Cards are hashed to points. Were they 1, 2 and 3 times the same one, whoever locks
 *   them could tell them apart: the locked 1 and 2 add to the locked 3.
 * - The group has a prime order, and each point only one way to be written, so there is
 *   nothing of a card that a lock keeps.
 *
 * A player commits to a lock by telling it times a fixed point, the generator of the group.
 * The key fits the commitment if it takes the lock off it again. Telling it gives away
 * nothing: the commitment is no card, and as cards are hashed to points, nobody knows
 * how many times the generator they are.
 */
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';

const { Point } = ristretto255;
const { Fn: Numbers } = Point;

/** @typedef {InstanceType<typeof Point>} Card */
/** @typedef {bigint} Lock Not zero, and less than ORDER. */
/** @typedef {string} Hex */

/** How many points there are. */
export const ORDER = Numbers.ORDER;

/** @param {bigint} number */
export const hex = (number) => number.toString(16);

/** @param {Hex} text One of ours: others' go through readKey(). */
export const fromHex = (text) => BigInt(`0x${text}`);

/** @returns {Lock} */
export const makeLock = () => ristretto255_hasher.hashToScalar(crypto.getRandomValues(new Uint8Array(64)));

/** @param {Lock} lock */
export const keyOf = (lock) => Numbers.inv(lock);

/** @param {Lock} lock */
export const commitTo = (lock) => Point.BASE.multiply(lock);

/**
 * @param {Card} commitment
 * @param {bigint} key
 * @returns {boolean} Whether the key is of the lock committed to.
 */
export const fits = (commitment, key) => commitment.multiply(key).equals(Point.BASE);

/**
 * Puts a lock on a card or, with its key, takes it off.
 * @param {Card} card
 * @param {bigint} lockOrKey
 */
export const turn = (card, lockOrKey) => card.multiply(lockOrKey);

/**
 * @template T
 * @param {T[]} cards
 * @returns {T[]} In an order that nobody can foresee.
 */
export function shuffled(cards) {
  const deck = [...cards];
  for (let left = deck.length; left > 1; left--) {
    const at = below(left);
    [deck[left - 1], deck[at]] = [deck[at], deck[left - 1]];
  }
  return deck;
}

/**
 * @param {number} limit
 * @returns {number} From 0, each as likely.
 */
function below(limit) {
  const range = 2 ** 32;
  for (;;) {
    const [number] = crypto.getRandomValues(new Uint32Array(1));
    // The last ones would make some numbers likelier.
    if (number < range - (range % limit)) return number % limit;
  }
}

/** @type {Map<number, Card[]>} */
const known = new Map();

/**
 * @param {number} count
 * @returns {readonly Card[]} Each card, the same for everyone. They are worked out only once.
 */
export function cardsOf(count) {
  const cards = known.get(count) ?? Array.from({ length: count }, (_, card) => /** @type {Card} */ (ristretto255_hasher.hashToCurve(new TextEncoder().encode(`secret-deck card ${card}`))));
  known.set(count, cards);
  return cards;
}

/**
 * Reads a locked card, or a commitment, that came from someone else.
 * @param {unknown} text In hexadecimal.
 * @throws {Error} If it is not one.
 */
export function readPoint(text) {
  if (typeof text !== 'string' || !/^[0-9a-f]{64}$/.test(text)) throw new Error('not a point');
  const point = Point.fromHex(text);
  if (point.is0()) throw new Error('not a point');
  return point;
}

/**
 * Reads a key that came from someone else.
 * @param {unknown} text In hexadecimal.
 * @throws {Error} If it is not one.
 */
export function readKey(text) {
  if (typeof text !== 'string' || !/^[0-9a-f]{1,64}$/.test(text)) throw new Error('not a key');
  const key = fromHex(text);
  if (key === 0n || key >= ORDER) throw new Error('key out of range');
  return key;
}
