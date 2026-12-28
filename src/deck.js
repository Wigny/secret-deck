// @ts-check
/**
 * @file A deck that a group shuffles and deals with nobody to trust: each player has
 * a SecretDeck, and passes on what it has for the others. It knows nothing of the
 * network, nor of the game: cards are numbers from 0, places are where they lie in the
 * shuffled deck, and the game decides who may see which.
 *
 * src/shuffle.js shuffles, and src/mailbox.js keeps what each player is to be sent. A card
 * then opens with the keys of all the players to its place, and to no other.
 */
import { cardsOf, fits, fromHex, hex, keyOf, readPoint, readKey, turn } from './locks.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { Mailbox } from './mailbox.js';
import { pause } from './pause.js';
import { Shuffle } from './shuffle.js';

/** @typedef {import('./locks.js').Hex} Hex */
/** @typedef {number} Player From 0, in the order that they shuffle. */
/** @typedef {number} Place Of a card in the shuffled deck, from 0. */

/**
 * A step of the shuffle; the commitments to a player's lock on each place, told first; the
 * keys to a place, each with whose it is; something of the game; that the player has
 * finished, and announces nothing more; once all have, a hash of all they announced; or,
 * once all shuffled, a hash of all the commitments and of the shuffled deck.
 * @typedef {import('./shuffle.js').Step | { commit: Hex[] } | { place: Place, keys: [Player, Hex][] } | { said: any } | { done: true } | { digest: Hex } | { ledger: Hex }} Message
 */

/** @typedef {{ format: number, id: string } & import('./mailbox.js').Letter<Message>} Outgoing What to send to another player, as JSON. */

/**
 * How far a deck has got.
 * @typedef {object} Progress
 * @property {import('./shuffle.js').SavedShuffle} [shuffle]
 * @property {Record<Player, Hex[]>} commits
 * @property {boolean} committed Whether we told ours.
 * @property {Record<Place, Record<Player, Hex>>} keys
 * @property {Record<Place, Record<Player, Player>>} senders
 * @property {Record<Place, Record<Player, Player[]>>} given
 * @property {Record<Place, number>} seen
 * @property {any[][]} said
 * @property {Player[]} done Who has finished, us included.
 * @property {Record<Player, Hex>} digests Of all that was announced, as each player has it, us included.
 * @property {Record<Player, Hex>} ledgers Of all the commitments and the shuffled deck, as each player has them, us included.
 * @property {(import('./mailbox.js').SavedMailbox<Message> | undefined)[]} mail
 * @property {string | null} broken
 * @property {string} life Of this deck: another one, for the same player, has another.
 * @property {number} version Raised whenever what we send changes.
 */

/** @typedef {{ format: number, id: string, cards: number, players: number, me: Player } & Progress} Saved With our secrets: only for the player's own device. */

/**
 * @param {number} players
 * @returns {Progress} Of a new deck.
 */
const none = (players) => ({
  commits: {},
  committed: false,
  keys: {},
  senders: {},
  given: {},
  seen: {},
  said: Array.from({ length: players }, () => []),
  done: [],
  digests: {},
  ledgers: {},
  mail: Array(players).fill(undefined),
  broken: null,
  life: [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
  version: 0,
});

/** Why a deck is broken when another player says so, and we did not find out ourselves. */
export const TOLD = 'another player found the deck broken';

/**
 * Why a deck is broken when a player has another version of this library, as when they
 * did not reload the page. Also what fromJSON() throws for a deck that another version saved.
 */
export const OTHER_VERSION = 'a player has another version of secret-deck';

/** Why a deck is broken when players were told different things: one of them lied, but who is not known. */
export const TOLD_APART = 'players were told different things';

/** Why a deck is broken when players were sent different commitments or decks while shuffling: one of them lied, but who is not known. */
export const SENT_APART = 'players were sent different decks';

/** @param {unknown} data */
const hash = (data) => bytesToHex(sha256(utf8ToBytes(JSON.stringify(data))));

/** Of what is saved and sent. It is raised whenever either changes. */
const FORMAT = 3;

export class SecretDeck {
  /** @readonly */ #id;
  /** @readonly */ #cards;
  /** @readonly */ #players;
  /** @readonly */ #me;
  #onChange;
  #shuffle;
  /** @type {Record<Player, Hex[]>} Of the others, to their lock on each place. */
  #commits;
  #committed;
  /** @type {Mailbox<Message>[]} By player. Ours stays empty. */
  #mail;
  /** @type {Record<Place, Record<Player, Hex>>} The keys that we have, by whose they are. */
  #keys;
  /** @type {Record<Place, Record<Player, Player>>} Who sent us each. */
  #senders;
  /** @type {Record<Place, Record<Player, Player[]>>} Whose keys to a place each player had from us. */
  #given;
  /** @type {Record<Place, number>} The cards that we can see. */
  #seen;
  /** @type {any[][]} What each player announced. */
  #said;
  /** @type {Player[]} */
  #done;
  /** @type {Record<Player, Hex>} */
  #digests;
  /** @type {Record<Player, Hex>} */
  #ledgers;
  /** @type {string | null} */
  #broken;
  /** @readonly */ #life;
  #version;
  /** @type {Promise<void> | null} */
  #working = null;

  /**
   * @param {string} id The same for all the players, and never used for another deck.
   * @param {number} cards How many. They are numbered from 0.
   * @param {number} players How many, at least two. They are numbered from 0.
   * @param {Player} me Which one of them we are.
   * @param {() => void} [onChange] Called when there is something new to show, save or send.
   * @param {Progress} [progress] Only for fromJSON().
   */
  constructor(id, cards, players, me, onChange = () => {}, progress) {
    if (![cards, players, me].every(Number.isInteger) || !(players >= 2 && cards >= 2 && me >= 0 && me < players)) throw new Error('not a possible deck');
    const { shuffle, commits, committed, keys, senders, given, seen, said, done, digests, ledgers, mail, broken, life, version } = progress ?? none(players);
    this.#id = id;
    this.#cards = cards;
    this.#players = players;
    this.#me = me;
    this.#onChange = onChange;
    this.#shuffle = new Shuffle(cards, players, me, shuffle);
    this.#commits = commits;
    this.#committed = committed;
    this.#keys = keys;
    this.#senders = senders;
    this.#given = given;
    this.#seen = seen;
    this.#said = said;
    this.#done = done;
    this.#digests = digests;
    this.#ledgers = ledgers;
    this.#mail = mail.map((each) => new Mailbox(each));
    this.#broken = broken;
    this.#life = life;
    this.#version = version;
    this.#work();
  }

  /**
   * Goes on with a deck kept as JSON.
   * @param {Saved} saved No longer to be used by who gives it.
   * @param {() => void} [onChange]
   * @throws {Error} With the message OTHER_VERSION, if another version saved it.
   */
  static fromJSON(saved, onChange) {
    if (saved?.format !== FORMAT) throw new Error(OTHER_VERSION);
    return new SecretDeck(saved.id, saved.cards, saved.players, saved.me, onChange, saved);
  }

  /** @returns {Saved} */
  toJSON() {
    return {
      format: FORMAT,
      id: this.#id,
      cards: this.#cards,
      players: this.#players,
      me: this.#me,
      shuffle: this.#shuffle.toJSON(),
      commits: this.#commits,
      committed: this.#committed,
      keys: this.#keys,
      senders: this.#senders,
      given: this.#given,
      seen: this.#seen,
      said: this.#said,
      done: this.#done,
      digests: this.#digests,
      ledgers: this.#ledgers,
      mail: this.#mail.map((each) => each.toJSON()),
      broken: this.#broken,
      life: this.#life,
      version: this.#version,
    };
  }

  get id() {
    return this.#id;
  }

  /** Whether all have shuffled, committed to their locks, and agree on what they were sent, so that cards can be revealed. */
  get ready() {
    const ledger = this.#ledgers[this.#me];
    return ledger !== undefined && this.#others.every((player) => this.#ledgers[player] === ledger);
  }

  /** @returns {string | null} Why nobody can go on, if so: someone cheated, or lost what they had. */
  get broken() {
    return this.#broken;
  }

  /**
   * @param {Place} place
   * @returns {number | null} The card there, or null while we cannot see it.
   */
  cardAt(place) {
    return this.#seen[place] ?? null;
  }

  /**
   * Lets others see a card, as far as it depends on us. If we can see it ourselves,
   * they then can too; if not, they also need the other players to reveal it.
   * Doing it again changes nothing.
   * @param {Place} place
   * @param {Player | 'all'} to
   */
  reveal(place, to) {
    this.#checkOpen();
    this.#check(place);
    const changed = this.#reveal(place, to);
    this.#work();
    if (changed) this.#changed();
  }

  /** @throws {Error} If no card can be revealed now. */
  #checkOpen() {
    if (this.#broken !== null) throw new Error('the deck is broken');
    if (!this.ready) throw new Error('not shuffled yet');
  }

  /**
   * @param {Place} place
   * @param {Player | 'all'} to
   * @returns {boolean} Whether there was something to send.
   */
  #reveal(place, to) {
    const me = this.#me;
    const done = /** @type {NonNullable<Shuffle['done']>} */ (this.#shuffle.done);
    const keys = (this.#keys[place] ??= {});
    keys[me] ??= hex(keyOf(done.locks[place]));
    const known = /** @type {[Player, Hex][]} */ (Object.entries(keys).map(([owner, key]) => [Number(owner), key]));
    const given = (this.#given[place] ??= {});
    let changed = false;
    for (const player of to === 'all' ? this.#others : [to]) {
      if (player === me) continue;
      const had = (given[player] ??= []);
      const news = known.filter(([owner]) => owner !== player && !had.includes(owner) && (owner === me || place in this.#seen));
      if (news.length === 0) continue;
      had.push(...news.map(([owner]) => owner));
      this.#put(player, { place, keys: news });
      changed = true;
    }
    return changed;
  }

  /**
   * Reveals every card to all, as far as it depends on us, as all must when the game ends.
   * Nothing can be announced after. Doing it again changes nothing.
   */
  finish() {
    this.#checkOpen();
    let changed = false;
    for (let place = 0; place < this.#cards; place++) changed = this.#reveal(place, 'all') || changed;
    if (!this.#done.includes(this.#me)) {
      this.#done.push(this.#me);
      this.#tellAll({ done: true });
      changed = true;
    }
    this.#work();
    if (changed) this.#changed();
  }

  /**
   * Whether all have finished, every card has been seen, each once, and all were told the same.
   * Then it stays so: nothing that comes after can break the deck.
   * Who put a card twice in the deck, chose one, or announced different things to different
   * players, would have been found out. Do not take the result of a game before.
   */
  get verified() {
    const digest = this.#digests[this.#me];
    return this.#broken === null && Object.keys(this.#seen).length === this.#cards && digest !== undefined && this.#others.every((player) => this.#digests[player] === digest);
  }

  /** @returns {Player[]} Who has yet to finish, to reveal all the cards that we have not seen, or, once all finished, to tell their hash of what was announced. */
  get awaited() {
    const unseen = [...Array(this.#cards).keys()].filter((place) => !(place in this.#seen));
    const allDone = this.#done.length === this.#players;
    return this.#others.filter(
      (player) => !this.#done.includes(player) || unseen.some((place) => !(player in (this.#keys[place] ?? {}))) || (allDone && !(player in this.#digests)),
    );
  }

  /**
   * Tells all the others something of the game, such as a move. It can be done at any
   * time, and reaches them after all that we did before. The library does not look at it.
   * @param {any} data To be sent as JSON. What is kept is a copy, as the others get it.
   * @throws {Error} If it cannot be sent as JSON, as undefined.
   */
  announce(data) {
    if (this.#broken !== null) throw new Error('the deck is broken');
    if (this.#done.includes(this.#me)) throw new Error('finished: nothing more can be announced');
    const text = JSON.stringify(data);
    if (text === undefined) throw new Error('cannot be sent as JSON');
    const said = JSON.parse(text);
    this.#said[this.#me].push(said);
    this.#tellAll({ said });
    this.#changed();
  }

  /**
   * @param {Player} player
   * @returns {readonly any[]} All that they announced, in order. Do not trust it if it is not ours.
   */
  saidBy(player) {
    return this.#said[player];
  }

  /** @returns {Player[]} Who does not have all that is for them, as far as we know. Send them their outgoing(). */
  get waiting() {
    return this.#others.filter((player) => this.#mail[player].isDue(this.#broken !== null));
  }

  /**
   * What to send to a player, who then no longer counts as waiting for our answer: do
   * send it. Save the deck before: what they have must not be lost here.
   * @param {Player} player
   * @returns {Outgoing}
   */
  outgoing(player) {
    return { format: FORMAT, id: this.#id, ...this.#mail[player].letter({ life: this.#life, version: this.#version, broken: this.#broken }) };
  }

  /**
   * Takes the outgoing() of another player, which may be nothing new, or of another
   * deck. The network must tell who it is from. Whatever is not allowed breaks the deck.
   * @param {Player} player
   * @param {any} data
   */
  receive(player, data) {
    if (data?.id !== this.#id || !this.#others.includes(player)) return;
    const mail = this.#mail[player];
    const before = mail.sent;
    const other = data.format !== FORMAT;
    // Nothing is read of what another version sends: they are told once that it cannot go on.
    if (other) mail.hearOtherVersion();
    else if (data.broken) mail.hearBroken(data.told === true);
    else if (data.told === true) mail.hearTold();
    if (this.#broken !== null) return;
    // Then nobody can void the result any more.
    const { verified } = this;
    try {
      if (other) throw new Error(OTHER_VERSION);
      // So that all know what to do about it.
      if (data.broken) throw new Error(data.broken === OTHER_VERSION ? OTHER_VERSION : TOLD);
      for (const message of mail.open(data)) this.#take(player, message);
    } catch (error) {
      if (!verified) this.#break(error);
    }
    if (mail.sent !== before) this.#version++;
    this.#work();
    this.#changed();
  }

  /** Settles once there is nothing to do until more is received. */
  async idle() {
    while (this.#working) await this.#working;
  }

  /** Who else plays. */
  get #others() {
    return [...this.#mail.keys()].filter((player) => player !== this.#me);
  }

  /** @param {Message} message */
  #tellAll(message) {
    for (const player of this.#others) this.#put(player, message);
  }

  /**
   * @param {Player} player
   * @param {Message} message
   */
  #put(player, message) {
    this.#mail[player].put(message);
    this.#version++;
  }

  /** @param {unknown} error */
  #break(error) {
    this.#broken = error instanceof Error ? error.message : String(error);
    this.#version++;
  }

  /**
   * @param {Place} place
   * @throws {Error} If there is no such place.
   */
  #check(place) {
    if (!Number.isInteger(place) || place < 0 || place >= this.#cards) throw new Error('no such place');
  }

  /**
   * @param {Player} player
   * @param {Message} message
   * @throws {Error} If it is not allowed.
   */
  #take(player, message) {
    if ('step' in message) return this.#shuffle.take(player, message);
    if ('said' in message) {
      if (this.#done.includes(player)) throw new Error('announced after finishing');
      return void this.#said[player].push(message.said);
    }
    if ('done' in message) {
      if (this.#done.includes(player)) throw new Error('finished twice');
      return void this.#done.push(player);
    }
    if ('ledger' in message) {
      if (player in this.#ledgers) throw new Error('not theirs to tell now');
      this.#ledgers[player] = String(message.ledger);
      return this.#compareLedgers();
    }
    if ('digest' in message) {
      if (!this.#done.includes(player) || player in this.#digests) throw new Error('not theirs to tell now');
      this.#digests[player] = String(message.digest);
      return this.#compare();
    }
    if ('commit' in message) {
      const { commit } = message;
      if (player in this.#commits || !Array.isArray(commit) || commit.length !== this.#cards) throw new Error('not a commitment');
      // Each is read when it is used: all at once would hold up the page.
      this.#commits[player] = commit.map(String);
      return;
    }
    const { place } = message;
    this.#check(place);
    for (const [owner, text] of message.keys) {
      if (!this.#others.includes(owner)) throw new Error('nobody has that key');
      const key = hex(readKey(text));
      const keys = (this.#keys[place] ??= {});
      if ((keys[owner] ??= key) !== key) throw new Error('two different keys to one place');
      // It is checked before the card is opened: at once, many would hold up the page.
      (this.#senders[place] ??= {})[owner] ??= player;
    }
  }

  /** Does all there is to do, a little at a time, for the page not to freeze. */
  #work() {
    this.#working ??= (async () => {
      // For #working to be set before anything is done.
      await null;
      try {
        for (let job; this.#broken === null && (job = this.#job()); ) {
          await job;
          this.#report();
        }
      } catch (error) {
        this.#break(error);
        this.#report();
      }
      this.#working = null;
    })();
  }

  #changed() {
    this.#onChange();
  }

  /** Calls #changed() where nobody would get the errors of onChange. They are of the page, not of the deck. */
  #report() {
    try {
      this.#changed();
    } catch (error) {
      // For it to be told as any other error that nobody handles.
      Promise.reject(error);
    }
  }

  /** @returns {Promise<void> | null} What is to be done now, if anything. */
  #job() {
    const shuffle = this.#shuffle;
    // Before anything else, for nobody to make up a key once they know the others'.
    if (!this.#committed) return this.#commit();
    if (shuffle.done && this.#others.every((player) => player in this.#commits) && !(this.#me in this.#ledgers)) return this.#ledger();
    if (this.#done.length === this.#players && !(this.#me in this.#digests)) return this.#digest();
    if (shuffle.isDue) return shuffle.work((step) => this.#pass(step));
    if (!this.ready || !shuffle.done) return null;
    const { deck, locks } = shuffle.done;
    const place = Object.keys(this.#keys)
      .map(Number)
      .find((each) => !(each in this.#seen) && this.#others.every((player) => player in this.#keys[each]));
    return place === undefined ? null : this.#open(place, turn(readPoint(deck[place]), keyOf(locks[place])));
  }

  async #commit() {
    const commit = await this.#shuffle.commitments();
    this.#commits[this.#me] = commit;
    this.#tellAll({ commit });
    this.#committed = true;
  }

  /** Tells the others all that we were sent while shuffling, for all to know that it was the same. */
  async #ledger() {
    const { deck } = /** @type {NonNullable<Shuffle['done']>} */ (this.#shuffle.done);
    this.#ledgers[this.#me] = hash([[...Array(this.#players).keys()].map((player) => this.#commits[player]), deck]);
    this.#tellAll({ ledger: this.#ledgers[this.#me] });
    this.#compareLedgers();
  }

  /** @throws {Error} If others were sent something else. */
  #compareLedgers() {
    const ledger = this.#ledgers[this.#me];
    if (ledger !== undefined && Object.values(this.#ledgers).some((each) => each !== ledger)) throw new Error(SENT_APART);
  }

  /** Tells the others all that we were told, once nothing more can be. */
  async #digest() {
    const digest = hash(this.#said);
    this.#digests[this.#me] = digest;
    this.#tellAll({ digest });
    this.#compare();
  }

  /** @throws {Error} If others were told something else. */
  #compare() {
    const digest = this.#digests[this.#me];
    if (digest !== undefined && Object.values(this.#digests).some((each) => each !== digest)) throw new Error(TOLD_APART);
  }

  /** @param {import('./shuffle.js').Step} step */
  #pass(step) {
    const next = this.#shuffle.whose(step.step);
    if (next === null) this.#tellAll(step);
    else this.#put(next, step);
  }

  /**
   * @param {Place} place
   * @param {import('./locks.js').Card} card With only the locks of the others.
   */
  async #open(place, card) {
    for (const player of this.#others) {
      await pause();
      const key = fromHex(this.#keys[place][player]);
      if (!fits(readPoint(this.#commits[player][place]), key)) throw new Error(`player ${this.#senders[place][player]} sent a wrong key`);
      await pause();
      card = turn(card, key);
    }
    const found = cardsOf(this.#cards).findIndex((each) => each.equals(card));
    if (found === -1) throw new Error('a key does not open its card');
    if (Object.values(this.#seen).includes(found)) throw new Error('a card came up twice');
    this.#seen[place] = found;
  }
}
