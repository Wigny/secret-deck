// @ts-check
/**
 * @file What one player has to tell another, over a network that may lose letters, or
 * bring them late: messages arrive once each and in order, and are kept until the other
 * tells that they have them.
 */

/**
 * @template Message
 * @typedef {object} Letter As sent.
 * @property {string} life Of the deck that sent it, which a player who lost theirs does not have.
 * @property {number} version Of that deck, as it was saved: a later letter has a greater one.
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
 * @property {string | null} life
 * @property {number} version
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
  /** Of their deck, once a letter came. */
  #life;
  /** Of their last letter that we opened. */
  #version;

  /** @param {SavedMailbox<Message>} [saved] */
  constructor({ from, messages, have, owed, told, life, version } = { from: 0, messages: [], have: 0, owed: false, told: false, life: null, version: 0 }) {
    this.#from = from;
    this.#messages = messages;
    this.#have = have;
    this.#owed = owed;
    this.#told = told;
    this.#life = life;
    this.#version = version;
  }

  /** @returns {SavedMailbox<Message>} */
  toJSON() {
    return { from: this.#from, messages: this.#messages, have: this.#have, owed: this.#owed, told: this.#told, life: this.#life, version: this.#version };
  }

  /** @returns {string} What changes of what we send them when they tell us something. */
  get sent() {
    return `${this.#from} ${this.#have} ${this.#told}`;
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
    if (this.#owed) return true;
    // Then they take nothing more.
    if (this.#told && !broken) return false;
    return broken ? !this.#told : this.#messages.length > 0;
  }

  /**
   * @param {Pick<Letter<Message>, 'life' | 'version' | 'broken'>} deck Ours, as it is saved.
   * @returns {Letter<Message>}
   */
  letter({ life, version, broken }) {
    this.#owed = false;
    return { life, version, have: this.#have, from: this.#from, messages: this.#messages, broken, told: this.#told };
  }

  /** @param {boolean} told Whether they know that we know. */
  hearBroken(told) {
    this.#told = true;
    this.#owed = !told;
  }

  /** That they have another version, to be told only once that the deck is broken. */
  hearOtherVersion() {
    if (this.#told) return;
    this.#told = true;
    this.#owed = true;
  }

  /** That they know that the deck is broken, as when ours is and theirs not. */
  hearTold() {
    this.#told = true;
  }

  /**
   * @param {any} letter Theirs.
   * @returns {Message[]} The messages that had not come before. Do not trust them.
   * @throws {Error} If they or we lost some.
   */
  open({ life, version, have, from, messages }) {
    if (typeof life !== 'string' || !Number.isInteger(version) || !Array.isArray(messages)) throw new Error('not a letter');
    if (this.#life !== null && life !== this.#life) throw new Error('what was sent is lost');
    if (version <= this.#version) {
      // It came late, or again: all in it came before. They may not know that we have it.
      if (messages.length > 0) this.#owed = true;
      return [];
    }
    this.#life = life;
    this.#version = version;
    if (!(from <= this.#have) || !(have >= this.#from && have <= this.#from + this.#messages.length)) throw new Error('what was sent is lost');
    this.#messages = this.#messages.slice(have - this.#from);
    this.#from = have;
    if (messages.length > 0) this.#owed = true;
    const news = messages.slice(this.#have - from);
    this.#have += news.length;
    return news;
  }
}
