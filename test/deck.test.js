import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { OTHER_VERSION, SENT_APART, SecretDeck, TOLD, TOLD_APART } from '../src/deck.js';
import { ORDER, cardsOf, commitTo, fromHex, hex, keyOf, makeLock, readPoint, shuffled, turn } from '../src/locks.js';

const CARDS = 8;
const copy = (value) => JSON.parse(JSON.stringify(value));

/** Passes on, as JSON, all that each has for the others, until nobody has more to do. */
const talk = async (decks, alter = (message) => message) => {
  for (let i = 0; ; i++) {
    assert.ok(i < 50, 'they never stop talking');
    await Promise.all(decks.map((deck) => deck.idle()));
    const sent = decks.flatMap((deck, from) => deck.waiting.map((to) => [from, to, alter(copy(deck.outgoing(to)), from, to)]));
    if (sent.length === 0) return;
    for (const [from, to, data] of sent) decks[to].receive(from, data);
  }
};

const table = (players, cards = CARDS, id = 'deck') => Array.from({ length: players }, (_, me) => new SecretDeck(id, cards, players, me));

const places = (cards = CARDS) => [...Array(cards).keys()];
const seenBy = (deck) => places().map((place) => deck.cardAt(place));

test('deals every card once, the same for all, with 2, 3 and 4 players', async () => {
  await Promise.all([2, 3, 4].map(async (players) => {
    const decks = table(players);
    await talk(decks);
    assert.ok(decks.every((deck) => deck.ready));
    for (const deck of decks) for (const place of places()) deck.reveal(place, 'all');
    await talk(decks);
    const [first, ...rest] = decks.map(seenBy);
    assert.deepEqual([...first].sort(), places());
    for (const other of rest) assert.deepEqual(other, first);
    assert.deepEqual(decks.map((deck) => deck.broken), decks.map(() => null));
  }));
});

test('shows a card only to whom all the others reveal it, who can then show it alone', async () => {
  const decks = table(3);
  const [ana, bob, cris] = decks;
  assert.throws(() => ana.reveal(0, 1), /not shuffled/);
  await talk(decks);
  ana.reveal(0, 1);
  await talk(decks);
  assert.deepEqual(decks.map((deck) => deck.cardAt(0)), [null, null, null], 'one key is missing');
  cris.reveal(0, 1);
  await talk(decks);
  const card = bob.cardAt(0);
  assert.notEqual(card, null);
  assert.deepEqual([ana.cardAt(0), cris.cardAt(0)], [null, null]);
  bob.reveal(0, 'all');
  await talk(decks);
  assert.deepEqual([ana.cardAt(0), cris.cardAt(0)], [card, card]);
  assert.deepEqual(seenBy(bob).slice(1), places().slice(1).map(() => null));
  assert.throws(() => bob.reveal(CARDS, 'all'), /no such place/);
});

test('is verified only once every card was seen, and tells who holds it back', async () => {
  const decks = table(3);
  const [ana, bob, cris] = decks;
  await talk(decks);
  assert.deepEqual([ana.verified, ana.awaited], [false, [1, 2]]);
  ana.finish();
  bob.finish();
  // Cris reveals only some.
  for (const place of [0, 1, 2]) cris.reveal(place, 'all');
  await talk(decks);
  // Who holds back sees all, but has not finished.
  assert.deepEqual(decks.map((deck) => deck.verified), [false, false, false]);
  assert.deepEqual([ana.awaited, bob.awaited, cris.awaited], [[2], [2], []]);
  assert.deepEqual(decks.map((deck) => deck.broken), [null, null, null]);
  cris.finish();
  await talk(decks);
  assert.deepEqual(decks.map((deck) => deck.verified), [true, true, true]);
  assert.deepEqual(ana.awaited, []);
  // A sore loser cannot void it after.
  const letter = copy(cris.outgoing(0));
  for (const bad of [{ said: 'late' }, { done: true }, null]) ana.receive(2, { ...letter, version: letter.version + 1, from: letter.from + letter.messages.length, messages: [bad] });
  ana.receive(2, { ...letter, version: letter.version + 2, broken: 'it is broken' });
  assert.deepEqual([ana.verified, ana.broken], [true, null]);
});

test('finds out a player who announces different things to different players, once all finished', async () => {
  const decks = table(3);
  const [ana, bob, cris] = decks;
  await talk(decks);
  // Ana tells Cris another move.
  ana.announce('a move');
  await talk(decks, (data, from, to) => {
    for (const message of data.messages) if (from === 0 && to === 2 && 'said' in message) message.said = 'another move';
    return data;
  });
  assert.deepEqual([bob.saidBy(0), cris.saidBy(0)], [['a move'], ['another move']]);
  for (const deck of decks) deck.finish();
  assert.throws(() => bob.announce('late'), /finished/);
  await talk(decks);
  assert.deepEqual(decks.map((deck) => deck.broken), Array(3).fill(TOLD_APART));
});

test('announce what the others get, and only what can be sent', async () => {
  const decks = table(2);
  const [ana, bob] = decks;
  await talk(decks);
  const move = { card: 1 };
  ana.announce(move);
  // The game changes it after.
  move.card = 2;
  for (const nothing of [undefined, () => {}]) assert.throws(() => ana.announce(nothing), /JSON/);
  for (const deck of decks) deck.finish();
  await talk(decks);
  assert.deepEqual([ana.saidBy(0), bob.saidBy(0)], [[{ card: 1 }], [{ card: 1 }]]);
  assert.deepEqual(decks.map((deck) => deck.verified), [true, true]);
});

test('finishes at once, saving and sending only once', async () => {
  const decks = table(2);
  await talk(decks);
  let changes = 0;
  // Bob's storage is full, at first.
  const bob = SecretDeck.fromJSON(copy(decks[1]), () => {
    if (++changes === 1) throw new Error('storage is full');
  });
  decks[1] = bob;
  assert.throws(() => bob.finish(), /full/);
  assert.equal(changes, 1);
  decks[0].finish();
  await talk(decks);
  assert.deepEqual([...seenBy(decks[0])].sort(), places());
});

test('awaits whoever does not tell their hash of what was announced', async () => {
  const decks = table(3);
  await talk(decks);
  for (const deck of decks) deck.finish();
  // Cris never sends hers.
  for (let i = 0; i < 10; i++) {
    await Promise.all(decks.map((deck) => deck.idle()));
    for (const [from, deck] of decks.entries())
      for (const to of deck.waiting) {
        const data = copy(deck.outgoing(to));
        if (from !== 2 || !data.messages.some((message) => 'digest' in message)) decks[to].receive(from, data);
      }
  }
  assert.deepEqual([decks[0].verified, decks[0].broken, decks[0].awaited], [false, null, [2]]);
});

test('stops talking when a false hash, sent to one, leaves the decks verified for some and broken for others', async () => {
  const decks = table(3);
  await talk(decks);
  for (const deck of decks) deck.finish();
  // Talking stops, or this fails.
  await talk(decks, (data, from, to) => {
    for (const message of data.messages) if (from === 2 && to === 0 && 'digest' in message) message.digest = 'false';
    return data;
  });
  assert.deepEqual(decks.map((deck) => deck.broken), [TOLD_APART, null, null]);
  assert.deepEqual(decks.map((deck) => deck.verified), [false, true, true]);
  assert.deepEqual(decks.map((deck) => deck.waiting), [[], [], []]);
});

test('revealing again sends nothing', async () => {
  const decks = table(2);
  await talk(decks);
  decks[0].reveal(0, 1);
  await talk(decks);
  decks[0].reveal(0, 'all');
  assert.deepEqual(decks[0].waiting, []);
});

test('goes on after all reload at any moment, and after messages are lost', async () => {
  let decks = table(3);
  const reload = () => (decks = decks.map((deck) => SecretDeck.fromJSON(copy(deck))));
  for (let i = 0; i < 40 && !(decks.every((deck) => deck.ready && deck.waiting.length === 0)); i++) {
    // In the middle of the work, half of the times.
    if (i % 2) await Promise.all(decks.map((deck) => deck.idle()));
    else await new Promise((resolve) => setTimeout(resolve, 2));
    const sent = decks.flatMap((deck, from) => deck.waiting.map((to) => [from, to, copy(deck.outgoing(to))]));
    // Every third time, nothing arrives.
    if (i % 3 !== 2) for (const [from, to, data] of sent) decks[to].receive(from, data);
    if (i % 4 === 3) reload();
  }
  await talk(decks);
  reload();
  await talk(decks);
  for (const deck of decks) deck.reveal(3, 'all');
  await talk(decks);
  assert.notEqual(decks[0].cardAt(3), null);
  reload();
  assert.ok(decks[0].ready);
  const [card, ...others] = decks.map((deck) => deck.cardAt(3));
  assert.deepEqual(others, [card, card], 'what was seen is there at once');
  await talk(decks);
  assert.deepEqual(decks.map((deck) => deck.broken), [null, null, null]);
});

test('goes on when a letter comes late, after a newer one, or again', async () => {
  const decks = table(2);
  const [ana, bob] = decks;
  await talk(decks);
  ana.announce('first');
  bob.receive(0, copy(ana.outgoing(1)));
  const older = copy(bob.outgoing(0));
  ana.announce('second');
  bob.receive(0, copy(ana.outgoing(1)));
  bob.announce('third');
  const newer = copy(bob.outgoing(0));
  ana.receive(1, newer);
  ana.receive(1, older);
  ana.receive(1, newer);
  await talk(decks);
  assert.deepEqual(decks.map((deck) => deck.broken), [null, null]);
  assert.deepEqual([ana.saidBy(1), bob.saidBy(0)], [['third'], ['first', 'second']]);
  for (const deck of decks) for (const place of places()) deck.reveal(place, 'all');
  await talk(decks);
  assert.deepEqual([...seenBy(ana)].sort(), places());
});

test('sends nothing new for a letter that has nothing new', async () => {
  const decks = table(2);
  const [ana, bob] = decks;
  await talk(decks);
  const letter = copy(bob.outgoing(0));
  const before = JSON.stringify(ana.outgoing(1));
  ana.receive(1, letter);
  assert.equal(JSON.stringify(ana.outgoing(1)), before);
});

test('lets the page go on while it works', async () => {
  const decks = table(4, 40);
  let longest = 0;
  let last = performance.now();
  const tick = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 1);
  await talk(decks);
  clearInterval(tick);
  // All four work here at once: alone, each would take a fourth of it.
  assert.ok(longest < 60, `froze for ${longest} ms`);
});

test('announces in order, each player apart, and after a reload', async () => {
  let decks = table(3, 2);
  decks[0].announce({ first: true });
  await talk(decks);
  decks = decks.map((deck) => SecretDeck.fromJSON(copy(deck)));
  decks[0].announce('second');
  decks[2].announce(3);
  await talk(decks);
  for (const deck of decks) assert.deepEqual([0, 1, 2].map((player) => deck.saidBy(player)), [[{ first: true }, 'second'], [], [3]]);
});

test('refuses players that cannot be, as when me and players are swapped', () => {
  assert.throws(() => new SecretDeck('deck', CARDS, 2, 4), /not a possible deck/);
  assert.throws(() => new SecretDeck('deck', CARDS, 2, 2), /not a possible deck/);
  for (const [cards, players, me] of [[8, 2, 0.5], [8.5, 2, 0], [8, 2.5, 0], ['8', 2, 0], [8, '2', 0]]) assert.throws(() => new SecretDeck('deck', cards, players, me), /not a possible deck/);
});

test('goes on after an error in onChange, which the page is told of', async () => {
  const errors = [];
  const listeners = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', (error) => errors.push(error.message));
  const full = () => {
    throw new Error('storage is full');
  };
  const ana = new SecretDeck('deck', CARDS, 2, 0, full);
  await ana.idle();
  await new Promise((resolve) => setTimeout(resolve, 5));
  process.removeAllListeners('unhandledRejection');
  for (const listener of listeners) process.on('unhandledRejection', listener);
  assert.equal(ana.broken, null);
  assert.ok(errors.length > 0 && errors.every((error) => error === 'storage is full'), errors.join());
  assert.throws(() => ana.announce('a'), /full/, 'who calls it gets it');
  assert.equal(ana.broken, null);
});

test('tells apart a deck that another version saved or sent', async () => {
  const decks = table(3);
  await talk(decks);
  // As 0.2 saved it.
  const { format, ...old } = copy(decks[0]);
  assert.throws(() => SecretDeck.fromJSON(old), (error) => error.message === OTHER_VERSION);
  for (const deck of decks.slice(1)) deck.reveal(0, 'all');
  // From Ana, who did not reload the page. Talking stops, or this fails.
  await talk(decks, (data, from) => (from === 0 ? { ...data, format: format + 1 } : data));
  assert.deepEqual(decks.map((deck) => deck.broken), [OTHER_VERSION, OTHER_VERSION, OTHER_VERSION]);
});

test('reads nothing of what another version sends', async () => {
  const decks = table(2);
  await talk(decks);
  // A letter of another version that says, in this one's words, that it was told: it is not believed.
  const letter = { ...copy(decks[1].outgoing(0)), format: 0, broken: 'other', told: true };
  decks[0].receive(1, letter);
  assert.equal(decks[0].broken, OTHER_VERSION);
  assert.deepEqual(decks[0].waiting, [1], 'still to be told once');
  decks[0].outgoing(1);
  decks[0].receive(1, letter);
  assert.deepEqual(decks[0].waiting, [], 'and only once');
});

test('ignores other decks and unknown players', async () => {
  const [ana] = table(2);
  await ana.idle();
  const before = JSON.stringify(ana);
  for (const [from, data] of [[1, null], [1, { ...copy(ana.outgoing(1)), id: 'other' }], [1, { id: 'other', broken: 'x' }], [0, { id: 'deck' }], [5, { id: 'deck' }], [1, { format: 1, id: 'other' }]]) ana.receive(from, data);
  assert.equal(JSON.stringify(ana), before);
});

test('breaks, for all, with whatever is not allowed', async () => {
  const start = table(3);
  await talk(start);
  const saved = start.map(copy);
  /** What Bob sends to Ana. */
  const wrong = {
    'a deck out of turn': { step: 3, deck: saved[1].shuffle.deck },
    'the last deck, again': { step: 6, deck: saved[1].shuffle.deck },
    'a key that opens nothing': { place: 0, keys: [[1, 'abc'], [2, 'def']] },
    'a key of a lock not committed to': { place: 0, keys: [[1, hex(keyOf(makeLock()))]] },
    'a second commitment': { commit: saved[0].commits[1] },
    "a key of Ana's": { place: 0, keys: [[0, 'abc']] },
    'a key of nobody': { place: 0, keys: [[7, 'abc']] },
    'a place that is none': { place: '__proto__', keys: [[1, 'abc']] },
    'a key too large': { place: 0, keys: [[1, hex(ORDER)]] },
    'a key that is zero': { place: 0, keys: [[1, '0']] },
    nonsense: null,
  };
  await Promise.all(Object.entries(wrong).map(async ([name, message]) => {
    const decks = saved.map((each) => SecretDeck.fromJSON(copy(each)));
    // From Bob, as if it were his next letter.
    const letter = { ...copy(decks[1].outgoing(0)), version: saved[1].version + 1, from: saved[0].mail[1].have, messages: [message] };
    decks[0].receive(1, letter);
    assert.notEqual(decks[0].broken, 'not a letter', name);
    await talk(decks);
    assert.ok(decks.every((deck) => deck.broken !== null), name);
    assert.throws(() => decks[0].reveal(0, 1), /broken/);
  }));
});

test('breaks if a player lost what they had', async () => {
  const decks = table(2);
  await talk(decks);
  decks[1] = new SecretDeck('deck', CARDS, 2, 1);
  decks[0].reveal(0, 1);
  await talk(decks);
  assert.ok(decks.every((deck) => deck.broken !== null));
});

test('takes only whole decks of different cards', async () => {
  const [ana] = table(2);
  await ana.idle();
  const { deck } = copy(ana.outgoing(1)).messages[1];
  for (const bad of [null, [], deck.slice(1), [deck[1], ...deck.slice(1)], [deck[1].toUpperCase(), ...deck.slice(1)], ['0'.repeat(64), ...deck.slice(1)], ['f'.repeat(64), ...deck.slice(1)], [deck[0].slice(2), ...deck.slice(1)], [5, ...deck.slice(1)]]) {
    const bob = new SecretDeck('deck', CARDS, 2, 1);
    bob.receive(0, { ...copy(ana.outgoing(1)), messages: [{ step: 1, deck: bad }] });
    assert.notEqual(bob.broken, null, JSON.stringify(bad)?.slice(0, 40));
  }
});

test('finds out a card put twice in the deck, disguised, once both are seen', async () => {
  const decks = table(2);
  // Ana makes the first card the double of the second one, so that it does not look the same.
  await talk(decks, (data, from) => {
    for (const { step, deck } of data.messages) if (from === 0 && step === 1) deck[0] = readPoint(deck[1]).double().toHex();
    return data;
  });
  assert.equal(decks[1].broken, null, 'not yet');
  for (const place of places()) for (const deck of decks) if (deck.broken === null) deck.reveal(place, 'all');
  await talk(decks);
  assert.ok(decks.every((deck) => deck.broken !== null));
});

test('the last to shuffle cannot choose their cards, nor make up a key for them', async () => {
  await Promise.all([2, 4].map(async (players) => {
    const decks = table(players, 40);
    const cheater = players - 1;
    const honest = decks.slice(0, cheater);
    const chosen = [7, 8, 9];
    const lock = makeLock();
    /** The keys of the others to each of those places, as they give them to the cheater. */
    const given = chosen.map(() => ({}));
    const commits = [];
    let real;
    let deck;
    const ledger = (shuffled) => bytesToHex(sha256(utf8ToBytes(JSON.stringify([commits, shuffled]))));
    const cheat = (data, from, to) => {
      for (const message of data.messages) {
        if ('commit' in message) commits[from] = message.commit;
        // Cards of their choice in their places, with a lock that only they know.
        if (from === cheater && message.step === 2 * players) {
          real ??= [...message.deck];
          for (const [place, card] of chosen.entries()) message.deck[place] = turn(cardsOf(40)[card], lock).toHex();
          deck = message.deck;
        }
        // The same deck for all, so that all agree on it, and the cheater's own copy, which is the honest code, sees no harm.
        if ('ledger' in message) message.ledger = ledger(to === cheater ? real : deck);
        if (to === cheater && message.place < chosen.length) for (const [owner, key] of message.keys) given[message.place][owner] = fromHex(key);
        // And then a key that leaves only that lock to take off.
        if (from === cheater && message.place < chosen.length) message.keys = [[cheater, hex(keyOf(Object.values(given[message.place]).reduce((all, key) => (all * key) % ORDER, lock)))]];
      }
      return data;
    };
    await talk(decks, cheat);
    for (const place of chosen.keys()) for (const deck of honest) deck.reveal(place, cheater);
    await talk(decks, cheat);
    for (const place of chosen.keys()) for (const deck of decks) deck.reveal(place, 'all');
    await talk(decks, cheat);
    for (const deck of honest) {
      assert.notDeepEqual(chosen.map((_, place) => deck.cardAt(place)), chosen);
      assert.equal(deck.broken, `player ${cheater} sent a wrong key`);
    }
  }));
});

test('the last to shuffle cannot send different commitments, or decks, to different players', async () => {
  for (const cheat of ['commitment', 'deck']) {
    const decks = table(3);
    // Cris sends Bob something else.
    await talk(decks, (data, from, to) => {
      for (const message of data.messages)
        if (from === 2 && to === 1) {
          if (cheat === 'commitment' && 'commit' in message) message.commit[0] = commitTo(makeLock()).toHex();
          if (cheat === 'deck' && message.step === 6) message.deck.unshift(message.deck.splice(1, 1)[0]);
        }
      return data;
    });
    // Some may be told before they find out.
    assert.ok(decks.every((deck) => [SENT_APART, TOLD].includes(deck.broken)) && decks.some((deck) => deck.broken === SENT_APART), cheat);
    assert.throws(() => decks[0].reveal(0, 1), /broken/);
  }
});

test('a locked card tells nothing by how it is written: there is only one way', () => {
  // The points of the curve that are not in the group, or that are but written otherwise.
  const negative = `01${'0'.repeat(62)}`;
  const beyond = `ee${'f'.repeat(60)}7f`;
  for (const text of [negative, beyond]) assert.throws(() => readPoint(text));
});

test('shuffles to every order as likely', () => {
  const times = {};
  for (let i = 0; i < 6000; i++) {
    const order = shuffled([1, 2, 3]).join('');
    times[order] = (times[order] ?? 0) + 1;
  }
  assert.equal(Object.keys(times).length, 6);
  // Off by 6 standard deviations, once in many millions of runs.
  for (const count of Object.values(times)) assert.ok(Math.abs(count - 1000) < 175, JSON.stringify(times));
});

test('what is sent of a deck of 40 cards for 4 players is small', async () => {
  const [ana] = table(4, 40);
  await ana.idle();
  // Networks between browsers take up to 16 KB at once. The first letter is the largest, with the commitments.
  assert.ok(JSON.stringify(ana.outgoing(1)).length < 8000);
});
