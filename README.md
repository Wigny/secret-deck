# secret-deck

> [!IMPORTANT]
> This library was completely planned and written by [Claude](https://claude.com/claude-code), an AI.
> Nobody has audited it: do not play for money with it.

Shuffles and deals cards between browsers, with no server and nobody to trust: no
player, not even one who changes the code of the page, can see a card that the others
do not let them see, or choose the order of the deck.

It is for any card game whose deck is shuffled once: cards are numbers, and the game
decides who may see which. It
uses the group ristretto255 of [@noble/curves](https://github.com/paulmillr/noble-curves)
for the encryption, and adds what a game between several devices needs: turns to
shuffle, handing over keys, checking what the others send, saving, and catching up
after a reload.

## Use

Every player has a `SecretDeck` of the same `id`, and sends the others what it has for them.

**[Try it, and change it, in your browser](https://stackblitz.com/github/wigny/secret-deck/tree/main/example?file=player.html)**:
a whole game for two, where each gets a card, guesses whether it is higher or lower than the
other's, and then both show them. All of it is in [`example/player.html`](example/player.html).
The players are two pages side by side, which talk over a
[`BroadcastChannel`](https://developer.mozilla.org/docs/Web/API/BroadcastChannel), with no server.

For your own game, run `npm install github:wigny/secret-deck`, and import `SecretDeck` from
`'secret-deck'`.

In a real game, send the same text over a WebSocket or WebRTC instead, in its step 2. There the
network must tell who a message is from, while here the pages just say it. It may lose
a message, or bring it late: call `send()` again now and then, and when someone reconnects.
And save the deck, for a player to go on after a reload: see `fromJSON` below.

### All that a deck has

The players start to shuffle at once. Then:

| | |
|---|---|
| `deck.ready` | Whether all have shuffled. |
| `deck.reveal(place, to)` | Lets a player, or `'all'`, see the card in a place. Everyone else must do the same for one to see it; who sees it can then show it alone. |
| `deck.cardAt(place)` | The card there, from 0, or `null` while we cannot see it. |
| `deck.finish()` | Reveals every card to all, as far as it depends on us. Nothing can be announced after. |
| `deck.verified` | Whether all have finished, every card has been seen, each once, and all were told the same. |
| `deck.awaited` | Who has yet to finish, to reveal every card that we have not seen, or to tell their hash of what was announced. |
| `deck.announce(data)`, `deck.saidBy(player)` | Tells all the others something of the game, such as a move, and what each has told, in order. |
| `deck.broken` | Why nobody can go on, or `null`. It is `TOLD` when only another player says so, `OTHER_VERSION` when a player has another version of this library, as all must then reload, `TOLD_APART` when players were told different things, and `SENT_APART` when they were sent different decks while shuffling. |
| `deck.waiting` | Who to send something. Look again when someone reconnects. |
| `SecretDeck.fromJSON(saved, onChange)` | Goes on after a reload, with what `JSON.stringify(deck)` gave. Save it on the player's own device whenever `onChange` is called, always before sending. It throws `OTHER_VERSION` for a deck that another version saved. |

So, to deal a card to a player, all the others `reveal` it to them; to play it, they
`reveal` it to all. Each decides on their own what to reveal, from the rules of the game,
and never because someone asks.

## What the game must do

- Check that a card shown is one that the player had, and that they may play it.
- **Call `finish()` when the game ends, and take its result only once the deck is
  `verified`.** Who puts a card twice in the deck, to learn where it is, leaves another
  out: it is found out once both are seen. And a player who announces one thing to some
  and another to others is found out once all have finished. A player who does not finish, as a sore loser
  might, holds it back: show who is `awaited`.
- Use an `id` only once, and never send what is saved, which has the player's secrets.

## What it cannot do

- Shuffle some of the cards again while players hold others, as Uno or rummy do with the
  discard pile. A new deck would have all the cards, those in the hands too.
- Go on without a player: their keys go with them.
- Keep players from telling each other their cards.
- Have all end alike when one lies at the very end. A player who sends a false hash of
  what was announced to only some of the others breaks their decks, while the others'
  are verified. The game may then ask the players whether they all have the same result.
- Always say who cheated. It does when a player sends a wrong key, but not when a card
  is twice in the deck, or when players were sent or told different things.

## How long it takes

With 40 cards, in Chromium on a desktop, 0.2 s to shuffle for 4 players, and 1 s with the
processor slowed down 4 times, plus the network. It works on one card at a time, for the
page to go on meanwhile; animate with CSS transforms, which stay smooth even then.

## Develop

```sh
npm install
npm test    # checks types, and tests
```

GitHub runs the same on every push.

## Licence

[MIT](LICENSE)
