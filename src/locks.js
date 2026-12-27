// @ts-check
/**
 * @file Uses mental-poker-toolkit with settings that are safe, which its own
 * examples are not. It does the encryption; this only chooses the numbers.
 *
 * Its locks are powers: x^e mod p, undone by x^d mod p. For them to tell nothing:
 * - p has 2048 bits, and (p - 1) / 2 is also prime. It can be known to all.
 * - Cards are hashes. As 1, 2, 3, they could be told apart once locked: 1 stays 1,
 *   and the locked 2 and 3 multiply to the locked 6.
 * - x and p - x count as the same number, the smaller one. Otherwise a lock keeps
 *   whether x is a square, and who changed the sign of a card before the others
 *   shuffle could tell where it went.
 */
import { DecryptionKey, EncodedDeck, generateShamirRivestAdleman } from 'mental-poker-toolkit';

/** @typedef {import('mental-poker-toolkit').ShamirRivestAdleman} Lock */
/** @typedef {string} Hex */

/** @param {bigint} number */
export const hex = (number) => number.toString(16);

/** @param {Hex} text One of ours: others' go through readNumber(). */
export const fromHex = (text) => BigInt(`0x${text}`);

/** The 2048-bit prime of RFC 3526, group 14. */
export const P = BigInt(
  '0xFFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DD' +
    'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED' +
    'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F' +
    '83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B' +
    'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA0510' +
    '15728E5A8AACAA68FFFFFFFFFFFFFFFF',
);

/** The toolkit multiplies two primes. With 2 as the other, it works just as with p alone. */
const Q = 2n;

/** The size of e: enough for the 2048 bits of p, and faster than a longer one. */
const LOCK_BITS = 256;

/** How many times 256 bits to hash for a card: more than p has, so that no number is likelier than another. */
const HASHES = 9;

/** @param {bigint} x */
const smaller = (x) => {
  const rest = x % P;
  return rest > P / 2n ? P - rest : rest;
};

/**
 * @param {bigint} [e] Of a lock made before.
 * @returns {Promise<Lock>}
 */
export const makeLock = (e) => generateShamirRivestAdleman({ bits: LOCK_BITS, keys: { p: P, q: Q, e } });

/**
 * @param {bigint} card
 * @param {Lock} lock
 */
export const lock = (card, lock) => smaller(lock.encrypt(card));

/**
 * @param {bigint} card
 * @param {Lock} lock
 */
export const unlock = (card, lock) => smaller(lock.decrypt(card));

/**
 * Takes a lock off with its key alone, as someone else gave it.
 * @param {bigint} card
 * @param {bigint} key
 */
export function openWith(card, key) {
  return smaller(new DecryptionKey(key, P).decrypt(card));
}

/**
 * @param {bigint[]} cards
 * @returns {bigint[]} In an order that nobody can foresee.
 */
export function shuffled(cards) {
  const deck = new EncodedDeck([...cards]);
  deck.shuffle();
  return deck.cards;
}

/**
 * @param {number} count
 * @returns {Promise<bigint[]>} The number of each card, the same for everyone.
 */
const cardNumbers = (count) =>
  Promise.all(
    Array.from({ length: count }, async (_, card) => {
      let number = 0n;
      for (let i = 0; i < HASHES; i++) {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`secret-deck card ${card} ${i}`));
        for (const byte of new Uint8Array(hash)) number = (number << 8n) | BigInt(byte);
      }
      return smaller(number);
    }),
  );

/** @type {Map<number, Promise<bigint[]>>} */
const known = new Map();

/**
 * @param {number} count
 * @returns {Promise<bigint[]>} The same as cardNumbers, worked out only once.
 */
export function numbersOf(count) {
  const numbers = known.get(count) ?? cardNumbers(count);
  known.set(count, numbers);
  return numbers;
}

/**
 * Reads a number that came from someone else.
 * @param {unknown} text In hexadecimal.
 * @param {bigint} max
 * @throws {Error} If it is not one from 2 to max.
 */
export function readNumber(text, max) {
  if (typeof text !== 'string' || text.length > 512 || !/^[0-9a-f]+$/.test(text)) throw new Error('not a number');
  const number = fromHex(text);
  if (number < 2n || number > max) throw new Error('number out of range');
  return number;
}

/** The greatest number that stands for a card. */
export const MAX_CARD = P / 2n;
