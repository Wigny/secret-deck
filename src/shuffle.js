// @ts-check
/**
 * @file One player's part in the shuffle. In turn, each puts one lock on all cards and
 * shuffles them. In turn again, each changes it for a different lock on each card.
 */
import { MAX_CARD, fromHex, hex, lock, makeLock, numbersOf, readNumber, shuffled, unlock } from './locks.js';
import { pause } from './pause.js';

/** @typedef {import('./locks.js').Lock} Lock */
/** @typedef {import('./locks.js').Hex} Hex */
/** @typedef {{ step: number, deck: Hex[] }} Step The deck before a step of the shuffle or, after the last, shuffled. */

/**
 * @typedef {object} SavedShuffle
 * @property {Hex[] | null} secrets What our locks are made from.
 * @property {number} next
 * @property {Hex[] | null} input
 * @property {Hex[] | null} deck
 */

export class Shuffle {
  #cards;
  #players;
  #me;
  /** @type {Lock[] | null} The last one is for the whole deck, and the others for each place. */
  #locks = null;
  /** What they are made from. */
  #secrets;
  /** Our next step. */
  #next;
  /** The deck for it, once the player before is done. */
  #input;
  /** Shuffled, with a lock of each player on every card. */
  #deck;

  /**
   * @param {number} cards
   * @param {number} players
   * @param {number} me
   * @param {SavedShuffle} [saved]
   */
  constructor(cards, players, me, { secrets, next, input, deck } = { secrets: null, next: me, input: null, deck: null }) {
    this.#cards = cards;
    this.#players = players;
    this.#me = me;
    this.#secrets = secrets;
    this.#next = next;
    this.#input = input;
    this.#deck = deck;
  }

  /** @returns {SavedShuffle} */
  toJSON() {
    return { secrets: this.#secrets, next: this.#next, input: this.#input, deck: this.#deck };
  }

  /** @returns {{ deck: Hex[], locks: Lock[] } | null} The shuffled deck and our lock on each place, once all is done. */
  get done() {
    return this.#deck && this.#locks && { deck: this.#deck, locks: this.#locks };
  }

  /** Whether there is something for us to do now. */
  get isDue() {
    return !this.#locks || this.#next === 0 || this.#input !== null;
  }

  /** @param {(step: Step) => void} send Called with what we did, at once when it is done, for both to be saved together. */
  async work(send) {
    if (this.#locks) return this.#shuffle(this.#locks, send);
    /** @type {Lock[]} */
    const made = [];
    for (let i = 0; i <= this.#cards; i++) {
      made.push(await makeLock(this.#secrets ? fromHex(this.#secrets[i]) : undefined));
      await pause();
    }
    this.#secrets = made.map(({ encryptionKey }) => hex(encryptionKey.e));
    this.#locks = made;
  }

  /**
   * @param {number} step
   * @returns {number | null} The player whose step it is; null after the last, when all are to have the deck.
   */
  whose(step) {
    return step < 2 * this.#players ? step % this.#players : null;
  }

  /**
   * @param {number} player Who did the step before.
   * @param {any} message A Step, if they are honest.
   * @throws {Error} If it is not allowed.
   */
  take(player, { step, deck }) {
    const last = step === 2 * this.#players;
    if (player !== (step - 1) % this.#players || (last ? this.#deck : step !== this.#next || this.#input)) throw new Error('not theirs to shuffle now');
    if (!Array.isArray(deck) || deck.length !== this.#cards) throw new Error('not a whole deck');
    const read = deck.map((card) => hex(readNumber(card, MAX_CARD)));
    if (new Set(read).size !== this.#cards) throw new Error('a card is twice in the deck');
    if (last) this.#deck = read;
    else this.#input = read;
  }

  /**
   * @param {Lock[]} locks
   * @param {(step: Step) => void} send
   */
  async #shuffle(locks, send) {
    const from = this.#input ? this.#input.map(fromHex) : await numbersOf(this.#cards);
    const whole = locks[this.#cards];
    const first = this.#next < this.#players;
    const locked = [];
    for (const [place, card] of from.entries()) {
      const bare = first ? card : unlock(card, whole);
      if (!first) await pause();
      locked.push(lock(bare, first ? whole : locks[place]));
      await pause();
    }
    const deck = (first ? shuffled(locked) : locked).map(hex);
    const step = this.#next + 1;
    this.#input = null;
    this.#next += this.#players;
    if (step === 2 * this.#players) this.#deck = deck;
    send({ step, deck });
  }
}
