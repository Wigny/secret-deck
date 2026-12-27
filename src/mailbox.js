// @ts-check
/**
 * @file What one player has to tell another, over a network that may lose it: messages
 * arrive once each and in order, and are kept until the other tells that they have them.
 */

/**
 * @template Message
 * @typedef {object} Letter As sent.
 * @property {number} have How many messages have come from them.
 * @property {number} from How many messages came before these.
 * @property {Message[]} messages
 * @property {string | null} broken Why the deck is broken, if we know it to be.
 * @property {boolean} told Whether they had already told us that it is broken.
 */

/**
 * @template Message
 * @typedef {object} SavedMailbox
 * @property {number} from
 * @property {Message[]} messages
 * @property {number} have
 * @property {boolean} owed
 * @property {boolean} told
 */

/** @template Message */
export class Mailbox {
  /** How many messages they have for sure, which are not kept. */
  #from;
  /** Those after them. */
  #messages;
  /** How many messages came from them. */
  #have;
  /** Whether they do not know yet that we have their last ones, or that we know that the deck is broken. */
  #owed;
  /** Whether they know that the deck is broken. */
  #told;

  /** @param {SavedMailbox<Message>} [saved] */
  constructor({ from, messages, have, owed, told } = { from: 0, messages: [], have: 0, owed: false, told: false }) {
    this.#from = from;
    this.#messages = messages;
    this.#have = have;
    this.#owed = owed;
    this.#told = told;
  }

  /** @returns {SavedMailbox<Message>} */
  toJSON() {
    return { from: this.#from, messages: this.#messages, have: this.#have, owed: this.#owed, told: this.#told };
  }

  /** @param {Message} message */
  put(message) {
    this.#messages.push(message);
  }

  /**
   * @param {boolean} broken Whether we know that the deck is.
   * @returns {boolean} Whether they may not have all that is for them.
   */
  isDue(broken) {
    return this.#owed || (broken ? !this.#told : this.#messages.length > 0);
  }

  /**
   * @param {string | null} broken Why the deck is, if we know it to be.
   * @returns {Letter<Message>}
   */
  letter(broken) {
    this.#owed = false;
    return { have: this.#have, from: this.#from, messages: this.#messages, broken, told: this.#told };
  }

  /** @param {boolean} told Whether they know that we know. */
  hearBroken(told) {
    this.#told = true;
    this.#owed = !told;
  }

  /**
   * @param {any} letter Theirs.
   * @returns {Message[]} The messages that had not come before. Do not trust them.
   * @throws {Error} If they or we lost some.
   */
  open({ have, from, messages }) {
    if (!(from <= this.#have) || !(have >= this.#from && have <= this.#from + this.#messages.length)) throw new Error('what was sent is lost');
    this.#messages = this.#messages.slice(have - this.#from);
    this.#from = have;
    if (messages.length > 0) this.#owed = true;
    const news = messages.slice(this.#have - from);
    this.#have += news.length;
    return news;
  }
}
