// @ts-check
/**
 * @file One player's part in the shuffle. In turn, each puts one lock on all cards and
 * shuffles them. In turn again, each changes it for a different lock on each card.
 */
import { cardsOf, commitTo, fromHex, hex, keyOf, makeLock, readPoint, shuffled, turn } from './locks.js';
import { pause } from './pause.js';

/** @typedef {import('./locks.js').Lock} Lock */
/** @typedef {import('./locks.js').Hex} Hex */
/** @typedef {{ step: number, deck: Hex[] }} Step The deck before a step of the shuffle or, after the last, shuffled. */

/**
 * @typedef {object} SavedShuffle
 * @property {Hex[]} locks Our secrets.
 * @property {number} next
 * @property {Hex[] | null} input
 * @property {Hex[] | null} deck
 */

export class Shuffle {
  #cards;
  #players;
  #me;
  /** @type {Lock[]} The last one is for the whole deck, and the others for each place. */
  #locks;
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
  constructor(cards, players, me, { locks, next, input, deck } = { locks: Array.from({ length: cards + 1 }, () => hex(makeLock())), next: me, input: null, deck: null }) {
    this.#cards = cards;
    this.#players = players;
    this.#me = me;
    this.#locks = locks.map(fromHex);
    this.#next = next;
    this.#input = input;
    this.#deck = deck;
  }

  /** @returns {SavedShuffle} */
  toJSON() {
    return { locks: this.#locks.map(hex), next: this.#next, input: this.#input, deck: this.#deck };
  }

  /** @returns {Promise<Hex[]>} To our lock on each place. */
  async commitments() {
    const commitments = [];
    for (const lock of this.#locks.slice(0, this.#cards)) {
      commitments.push(commitTo(lock).toHex());
      await pause();
    }
    return commitments;
  }

  /** @returns {{ deck: Hex[], locks: Lock[] } | null} The shuffled deck and our lock on each place, once all is done. */
  get done() {
    return this.#deck && { deck: this.#deck, locks: this.#locks };
  }

  /** Whether there is something for us to do now. */
  get isDue() {
    return this.#next === 0 || this.#input !== null;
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
    const read = deck.map((card) => readPoint(card).toHex());
    if (new Set(read).size !== this.#cards) throw new Error('a card is twice in the deck');
    if (last) this.#deck = read;
    else this.#input = read;
  }

  /**
   * Does our next step.
   * @param {(step: Step) => void} send Called with what we did, at once when it is done, for both to be saved together.
   */
  async work(send) {
    const from = this.#input ? this.#input.map(readPoint) : cardsOf(this.#cards);
    const whole = this.#locks[this.#cards];
    const first = this.#next < this.#players;
    const locked = [];
    for (const [place, card] of from.entries()) {
      locked.push(first ? turn(card, whole) : turn(turn(card, keyOf(whole)), this.#locks[place]));
      await pause();
    }
    const deck = (first ? shuffled(locked) : locked).map((card) => card.toHex());
    const step = this.#next + 1;
    this.#input = null;
    this.#next += this.#players;
    if (step === 2 * this.#players) this.#deck = deck;
    send({ step, deck });
  }
}
