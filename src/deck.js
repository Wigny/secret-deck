// @ts-check
/**
 * @file A deck that a group shuffles and deals with nobody to trust: each player has
 * a SecretDeck, and passes on what it has for the others. It knows nothing of the
 * network, nor of the game: cards are numbers from 0, places are where they lie in the
 * shuffled deck, and the game decides who may see which.
 *
 * In turn, each player puts one lock on all cards and shuffles them. In turn again,
 * each changes it for a different lock on each card. A card then opens with the keys
 * of all the players to its place, and to no other.
 */
import { MAX_CARD, P, cardNumbers, lock, makeLock, openWith, readNumber, shuffled, unlock } from './locks.js';

/** @typedef {import('./locks.js').Lock} Lock */
/** @typedef {number} Player From 0, in the order that they shuffle. */
/** @typedef {number} Place Of a card in the shuffled deck, from 0. */
/** @typedef {string} Hex */

/**
 * The deck for a step of the shuffle; the keys to a place, each with whose it is; or
 * something of the game.
 * @typedef {{ step: number, deck: Hex[] } | { place: Place, keys: [Player, Hex][] } | { said: any }} Message
 */

/**
 * What to send to another player, as JSON.
 * @typedef {object} Outgoing
 * @property {string} id Of the deck.
 * @property {number} have How many messages have come from them.
 * @property {number} from How many messages came before these.
 * @property {Message[]} messages
 * @property {string | null} broken
 * @property {boolean} told Whether they had already told us that it is broken.
 */

/**
 * What we have to do with another player.
 * @typedef {object} Peer
 * @property {number} from How many messages they have for sure, which are not kept.
 * @property {Message[]} messages Those after them.
 * @property {number} have How many messages came from them.
 * @property {boolean} owed Whether they do not know yet that we have their last ones, or that we know that the deck is broken.
 * @property {boolean} told Whether they know that the deck is broken.
 */

/**
 * All that a SecretDeck is, with its secrets: only for the player's own device.
 * @typedef {object} Saved
 * @property {string} id
 * @property {number} cards
 * @property {number} players
 * @property {Player} me
 * @property {Hex[] | null} locks
 * @property {number} next Our next step of the shuffle.
 * @property {Hex[] | null} input The deck for it, once the player before is done.
 * @property {Hex[] | null} deck Shuffled, with a lock of each player on every card.
 * @property {Record<Place, Record<Player, Hex>>} keys
 * @property {Record<Place, Record<Player, Player[]>>} given Whose keys to a place each player had from us.
 * @property {Record<Place, number>} seen
 * @property {any[][]} said What each player announced.
 * @property {Peer[]} peers
 * @property {string | null} broken
 */

/** @param {bigint} number */
const hex = (number) => number.toString(16);

/** Lets the page draw and answer. Unlike a timer, it is as fast in a hidden tab. */
const pause = () =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve(undefined);
    };
    port2.postMessage(null);
  });

/** @type {Map<number, Promise<bigint[]>>} The numbers of the cards, by how many. */
const numbers = new Map();

/** @param {number} count */
const numbersOf = (count) => {
  const known = numbers.get(count) ?? cardNumbers(count);
  numbers.set(count, known);
  return known;
};

/** Why a deck is broken when another player says so, and we did not find out ourselves. */
export const TOLD = 'another player found the deck broken';

export class SecretDeck {
  /** @type {Saved} */
  #state;
  /** @type {Lock[] | null} The last one is for the whole deck, and the others for each place. */
  #locks = null;
  /** @type {Promise<void> | null} */
  #working = null;
  #onChange;

  /**
   * @param {string} id The same for all the players, and never used for another deck.
   * @param {number} cards How many. They are numbered from 0.
   * @param {number} players How many, at least two. They are numbered from 0.
   * @param {Player} me Which one of them we are.
   * @param {() => void} [onChange] Called when there is something new to show, save or send.
   */
  constructor(id, cards, players, me, onChange = () => {}) {
    if (!(players >= 2 && cards >= 2 && me >= 0 && me < players)) throw new Error('not a possible deck');
    this.#onChange = onChange;
    this.#state = {
      ...{ id, cards, players, me, locks: null, next: me, input: null, deck: null, keys: {}, given: {}, seen: {}, broken: null },
      said: Array.from({ length: players }, () => []),
      peers: Array.from({ length: players }, () => ({ from: 0, messages: [], have: 0, owed: false, told: false })),
    };
    this.#work();
  }

  /**
   * Goes on with a deck kept as JSON.
   * @param {Saved} saved
   * @param {() => void} [onChange]
   */
  static fromJSON(saved, onChange) {
    const deck = new SecretDeck(saved.id, saved.cards, saved.players, saved.me, onChange);
    deck.#state = structuredClone(saved);
    return deck;
  }

  /** @returns {Saved} */
  toJSON() {
    return this.#state;
  }

  get id() {
    return this.#state.id;
  }

  /** Whether all have shuffled, so that cards can be revealed. After a reload, it takes a moment. */
  get ready() {
    return this.#state.deck !== null && this.#locks !== null;
  }

  /** @returns {string | null} Why nobody can go on, if so: someone cheated, or lost what they had. */
  get broken() {
    return this.#state.broken;
  }

  /**
   * @param {Place} place
   * @returns {number | null} The card there, or null while we cannot see it.
   */
  cardAt(place) {
    return this.#state.seen[place] ?? null;
  }

  /**
   * Lets others see a card, as far as it depends on us. If we can see it ourselves,
   * they then can too; if not, they also need the other players to reveal it.
   * Doing it again changes nothing.
   * @param {Place} place
   * @param {Player | Player[] | 'all'} to
   */
  reveal(place, to) {
    const { cards, deck, broken, me, keys, given, seen, players } = this.#state;
    if (broken !== null) throw new Error('the deck is broken');
    if (!deck || !this.#locks) throw new Error('not shuffled yet');
    if (!Number.isInteger(place) || place < 0 || place >= cards) throw new Error('no such place');
    keys[place] ??= {};
    keys[place][me] ??= hex(this.#locks[place].decryptionKey.d);
    const others = to === 'all' ? Array.from({ length: players }, (_, player) => player) : [to].flat();
    given[place] ??= {};
    const known = /** @type {[Player, Hex][]} */ (Object.entries(keys[place]).map(([owner, key]) => [Number(owner), key]));
    let changed = false;
    for (const player of others) {
      if (player === me) continue;
      const had = (given[place][player] ??= []);
      const news = known.filter(([owner]) => owner !== player && !had.includes(owner) && (owner === me || place in seen));
      if (news.length === 0) continue;
      had.push(...news.map(([owner]) => owner));
      this.#say(player, { place, keys: news });
      changed = true;
    }
    this.#work();
    if (changed) this.#onChange();
  }

  /**
   * Tells all the others something of the game, such as a move. It can be done at any
   * time, and reaches them after all that we did before. The library does not look at it.
   * @param {any} data To be sent as JSON.
   */
  announce(data) {
    const { said, me, peers, broken } = this.#state;
    if (broken !== null) throw new Error('the deck is broken');
    said[me].push(data);
    for (const player of peers.keys()) if (player !== me) this.#say(player, { said: data });
    this.#onChange();
  }

  /**
   * @param {Player} player
   * @returns {readonly any[]} All that they announced, in order. Do not trust it if it is not ours.
   */
  saidBy(player) {
    return this.#state.said[player];
  }

  /** @returns {Player[]} Who does not have all that is for them, as far as we know. Send them their outgoing(). */
  get waiting() {
    const { peers, me, broken } = this.#state;
    const due = (/** @type {Peer} */ peer) => peer.owed || (broken === null ? peer.messages.length > 0 : !peer.told);
    return [...peers.keys()].filter((player) => player !== me && due(peers[player]));
  }

  /**
   * What to send to a player. Save the deck before: what they have must not be lost here.
   * @param {Player} player
   * @returns {Outgoing}
   */
  outgoing(player) {
    const { id, peers, broken } = this.#state;
    const peer = peers[player];
    peer.owed = false;
    return { id, have: peer.have, from: peer.from, messages: peer.messages, broken, told: peer.told };
  }

  /**
   * Takes the outgoing() of another player, which may be nothing new, or of another
   * deck. The network must tell who it is from. Whatever is not allowed breaks the deck.
   * @param {Player} player
   * @param {any} data
   */
  receive(player, data) {
    const { id, peers, me, broken } = this.#state;
    const peer = peers[player];
    if (data?.id !== id || !peer || player === me) return;
    if (data.broken) {
      peer.told = true;
      peer.owed = !data.told;
    }
    if (broken !== null) return;
    try {
      if (data.broken) throw new Error(TOLD);
      const { have, from, messages } = data;
      if (!(from <= peer.have) || !(have >= peer.from && have <= peer.from + peer.messages.length)) throw new Error('what was sent is lost');
      peer.messages = peer.messages.slice(have - peer.from);
      peer.from = have;
      if (messages.length > 0) peer.owed = true;
      for (const message of messages.slice(peer.have - from)) {
        this.#take(player, message);
        peer.have += 1;
      }
    } catch (error) {
      this.#break(error);
    }
    this.#work();
    this.#onChange();
  }

  /** Settles once there is nothing to do until more is received. */
  async idle() {
    while (this.#working) await this.#working;
  }

  /** @param {unknown} error */
  #break(error) {
    this.#state.broken = error instanceof Error ? error.message : String(error);
  }

  /**
   * @param {Player} player
   * @param {Message} message
   */
  #say(player, message) {
    this.#state.peers[player].messages.push(message);
  }

  /**
   * @param {Player} player
   * @param {Message} message
   * @throws {Error} If it is not allowed.
   */
  #take(player, message) {
    const state = this.#state;
    const { cards, players, me, keys } = state;
    if ('step' in message) {
      const { step, deck } = message;
      const last = step === 2 * players;
      if (player !== (step - 1) % players || (last ? state.deck : step !== state.next || state.input)) throw new Error('not theirs to shuffle now');
      if (!Array.isArray(deck) || deck.length !== cards) throw new Error('not a whole deck');
      const read = deck.map((card) => hex(readNumber(card, MAX_CARD)));
      if (new Set(read).size !== cards) throw new Error('a card is twice in the deck');
      if (last) state.deck = read;
      else state.input = read;
      return;
    }
    if ('said' in message) {
      state.said[player].push(message.said);
      return;
    }
    const { place } = message;
    if (!Number.isInteger(place) || place < 0 || place >= cards) throw new Error('no such place');
    for (const [owner, text] of message.keys) {
      if (!Number.isInteger(owner) || owner < 0 || owner >= players || owner === me) throw new Error('nobody has that key');
      const key = hex(readNumber(text, P));
      keys[place] ??= {};
      if ((keys[place][owner] ??= key) !== key) throw new Error('two different keys to one place');
    }
  }

  /** Does all there is to do, a little at a time, for the page not to freeze. */
  #work() {
    this.#working ??= (async () => {
      // For #working to be set, and a saved state to be in place.
      await null;
      try {
        for (let job; this.#state.broken === null && (job = this.#job()); ) {
          await job;
          this.#onChange();
        }
      } catch (error) {
        this.#break(error);
        this.#onChange();
      }
      this.#working = null;
    })();
  }

  /** @returns {Promise<void> | null} What is to be done now, if anything. */
  #job() {
    const { next, input, players, me, deck, keys, seen } = this.#state;
    if (!this.#locks) return this.#makeLocks();
    if (next === 0 || input) return this.#shuffle(this.#locks);
    if (!deck) return null;
    const others = Array.from({ length: players }, (_, player) => player).filter((player) => player !== me);
    const place = Object.keys(keys).map(Number).find((each) => !(each in seen) && others.every((player) => player in keys[each]));
    return place === undefined ? null : this.#open(place, deck[place], this.#locks[place]);
  }

  async #makeLocks() {
    const { cards, locks } = this.#state;
    /** @type {Lock[]} */
    const made = [];
    for (let i = 0; i <= cards; i++) {
      made.push(await makeLock(locks ? BigInt(`0x${locks[i]}`) : undefined));
      await pause();
    }
    this.#state.locks = made.map(({ encryptionKey }) => hex(encryptionKey.e));
    this.#locks = made;
  }

  /** @param {Lock[]} locks */
  async #shuffle(locks) {
    const { next: step, input, players, cards, peers, me } = this.#state;
    const from = input ? input.map((card) => BigInt(`0x${card}`)) : await numbersOf(cards);
    const whole = locks[cards];
    const first = step < players;
    const locked = [];
    for (const [place, card] of from.entries()) {
      const bare = first ? card : unlock(card, whole);
      if (!first) await pause();
      locked.push(lock(bare, first ? whole : locks[place]));
      await pause();
    }
    const deck = (first ? shuffled(locked) : locked).map(hex);
    this.#state.input = null;
    this.#state.next = step + players;
    const message = { step: step + 1, deck };
    if (step + 1 < 2 * players) return this.#say((step + 1) % players, message);
    this.#state.deck = deck;
    for (const player of peers.keys()) if (player !== me) this.#say(player, message);
  }

  /**
   * @param {Place} place
   * @param {Hex} locked
   * @param {Lock} own
   */
  async #open(place, locked, own) {
    const { cards, keys, me, seen } = this.#state;
    let card = unlock(BigInt(`0x${locked}`), own);
    for (const [owner, key] of Object.entries(keys[place])) {
      if (Number(owner) === me) continue;
      await pause();
      card = openWith(card, BigInt(`0x${key}`));
    }
    const found = (await numbersOf(cards)).indexOf(card);
    if (found === -1) throw new Error('a key does not open its card');
    if (Object.values(seen).includes(found)) throw new Error('a card came up twice');
    seen[place] = found;
  }
}
