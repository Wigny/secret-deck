import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SecretDeck } from '../src/deck.js';
import { MAX_CARD, P } from '../src/locks.js';

// Few cards, as each takes a while to lock.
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
    else await new Promise((resolve) => setTimeout(resolve, 60));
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
  assert.equal(decks[0].ready, false);
  const [card, ...others] = decks.map((deck) => deck.cardAt(3));
  assert.deepEqual(others, [card, card], 'what was seen is there at once');
  await talk(decks);
  assert.ok(decks[0].ready);
  assert.deepEqual(decks.map((deck) => deck.broken), [null, null, null]);
});

test('lets the page go on while it works', async () => {
  const decks = table(2, 16);
  let longest = 0;
  let last = performance.now();
  const tick = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 1);
  await talk(decks);
  clearInterval(tick);
  const deck = 2 * 16 * 14;
  assert.ok(longest < deck / 2, `froze for ${longest} ms`);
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
});

test('ignores other decks and unknown players', async () => {
  const [ana] = table(2);
  await ana.idle();
  const before = JSON.stringify(ana);
  for (const [from, data] of [[1, null], [1, { id: 'other', broken: 'x' }], [0, { id: 'deck' }], [5, { id: 'deck' }]]) ana.receive(from, data);
  assert.equal(JSON.stringify(ana), before);
});

const hex = (number) => number.toString(16);

test('breaks, for all, with whatever is not allowed', async () => {
  const start = table(3);
  await talk(start);
  const saved = start.map(copy);
  /** What Bob sends to Ana. */
  const wrong = {
    'a deck out of turn': { step: 3, deck: saved[1].shuffle.deck },
    'the last deck, again': { step: 6, deck: saved[1].shuffle.deck },
    'a key that opens nothing': { place: 0, keys: [[1, 'abc'], [2, 'def']] },
    "a key of Ana's": { place: 0, keys: [[0, 'abc']] },
    'a key of nobody': { place: 0, keys: [[7, 'abc']] },
    'a place that is none': { place: '__proto__', keys: [[1, 'abc']] },
    'a number too large': { place: 0, keys: [[1, hex(P + 1n)]] },
    nonsense: null,
  };
  await Promise.all(Object.entries(wrong).map(async ([name, message]) => {
    const decks = saved.map((each) => SecretDeck.fromJSON(copy(each)));
    const { have } = saved[1].mail[0];
    const ana = saved[0].mail[1];
    decks[0].receive(1, { id: 'deck', have, from: ana.have, messages: [message], broken: null });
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
  const { deck } = copy(ana.outgoing(1)).messages[0];
  for (const bad of [null, [], deck.slice(1), [deck[1], ...deck.slice(1)], [`0${deck[1]}`, ...deck.slice(1)], ['0', ...deck.slice(1)], ['1', ...deck.slice(1)], [hex(MAX_CARD + 1n), ...deck.slice(1)], [5, ...deck.slice(1)]]) {
    const bob = new SecretDeck('deck', CARDS, 2, 1);
    bob.receive(0, { id: 'deck', have: 0, from: 0, messages: [{ step: 1, deck: bad }], broken: null });
    assert.notEqual(bob.broken, null, JSON.stringify(bad)?.slice(0, 40));
  }
});

test('finds out a deck that is not the same for all, once a changed card is seen', async () => {
  const decks = table(3);
  // Cris, the last to shuffle, sends Bob two cards in each other's place.
  await talk(decks, (data, from, to) => {
    for (const message of data.messages) if (from === 2 && to === 1 && message.step === 6) message.deck.unshift(message.deck.splice(1, 1)[0]);
    return data;
  });
  for (const deck of decks) deck.reveal(0, 'all');
  await talk(decks);
  assert.ok(decks.every((deck) => deck.broken !== null));
});

/** Ana's first deck, changed before Bob shuffles it; and hers again, once he did. */
const cheat = async (change, repair) => {
  const decks = table(2);
  let marked;
  await talk(decks, (data, from) => {
    for (const { step, deck } of data.messages) {
      if (from === 0 && step === 1) change(deck);
      if (from === 1 && step === 2) marked = deck;
      if (from === 0 && step === 3) repair?.(deck);
    }
    return data;
  });
  return { decks, marked };
};

test('a card cannot be followed through the shuffle by changing its sign', async () => {
  // P - x opens to the same card as x, but is a square only if x is not: a lock would keep that.
  const { decks } = await cheat((deck) => {
    deck[0] = hex(P - BigInt(`0x${deck[0]}`));
  });
  assert.match(decks[1].broken, /out of range/);
  const isSquare = (x) => {
    let [a, n, sign] = [x % P, P, 1];
    while (a) {
      while (!(a & 1n)) {
        a >>= 1n;
        if ([3n, 5n].includes(n & 7n)) sign = -sign;
      }
      [a, n] = [n, a];
      if ((a & 3n) === 3n && (n & 3n) === 3n) sign = -sign;
      a %= n;
    }
    return sign === 1;
  };
  // What is sent is a mix of both kinds, whatever the cards were.
  const { marked } = await cheat(() => {});
  const { marked: more } = await cheat(() => {});
  const kinds = new Set([...marked, ...more].map((card) => isSquare(BigInt(`0x${card}`))));
  assert.equal(kinds.size, 2);
});

test('finds out a card put twice in the deck, disguised, once both are seen', async () => {
  const square = (x) => ((y) => (y > P / 2n ? P - y : y))((x * x) % P);
  // The first card is the second one squared, so that it does not look the same.
  const { decks } = await cheat((deck) => {
    deck[0] = hex(square(BigInt(`0x${deck[1]}`)));
  });
  assert.equal(decks[1].broken, null, 'not yet');
  for (const place of places()) for (const deck of decks) if (deck.broken === null) deck.reveal(place, 'all');
  await talk(decks);
  assert.ok(decks.every((deck) => deck.broken !== null));
});
