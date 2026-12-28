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

This is a whole game for two: each gets a card, guesses whether it is higher or lower than the
other's, and then both show them. The players are two tabs of one browser, which talk over a
[`BroadcastChannel`](https://developer.mozilla.org/docs/Web/API/BroadcastChannel), so there
is no server to set up, nor anything to install.

Save this as `game.html` and open it in two tabs, with `?game=1&me=0` at the end of the address
in one, and `?game=1&me=1` in the other. For a new game, change the `1` of `game` in both.

```html
<!doctype html>
<p id="status"></p>
<button>higher</button> <button>lower</button>

<!-- Where the browser gets the library, and what it uses. -->
<script type="importmap">
  {
    "imports": {
      "secret-deck": "https://cdn.jsdelivr.net/gh/wigny/secret-deck@9c5106e07032f348fd5fd13dc84fd425ce2a73a0/src/deck.js",
      "@noble/curves/": "https://cdn.jsdelivr.net/npm/@noble/curves@2.5.2/",
      "@noble/hashes/": "https://cdn.jsdelivr.net/npm/@noble/hashes@2.5.1/"
    }
  }
</script>

<script type="module">
  import { SecretDeck } from 'secret-deck';

  const url = new URLSearchParams(location.search);
  const id = `game-${url.get('game')}`; // the same for both, and never used again
  const me = Number(url.get('me')); // 0 or 1
  const other = 1 - me;

  // 1. Start a deck of 52 cards for 2 players, or go on with the saved one after a reload.
  const key = `${id}-player-${me}`;
  const saved = localStorage.getItem(key);
  const deck = saved ? SecretDeck.fromJSON(JSON.parse(saved), onChange) : new SecretDeck(id, 52, 2, me, onChange);

  // 2. Connect it to the network, which may lose a message, or bring it late.
  const channel = new BroadcastChannel(id);
  channel.onmessage = ({ data }) => {
    if (data.to === me) deck.receive(data.from, JSON.parse(data.text));
  };
  function send() {
    for (const to of deck.waiting) channel.postMessage({ from: me, to, text: JSON.stringify(deck.outgoing(to)) });
  }
  setInterval(send, 1000); // again, for a tab that was closed or reloading

  // 3. Whenever something changes: save, always before sending, then send, play and show.
  function onChange() {
    localStorage.setItem(key, JSON.stringify(deck));
    send();
    play();
    show();
  }

  // 4. The rules. Player 0 gets the card in place 0, and player 1 the one in place 1.
  // Revealing or finishing again changes nothing, so there is no need to remember what was done.
  function play() {
    if (deck.broken || !deck.ready) return;
    deck.reveal(other, other); // deal the other player their card, which we do not see
    if (deck.saidBy(me).length === 0 || deck.saidBy(other).length === 0) return;
    deck.reveal(me, 'all'); // both have guessed: show our card
    if (deck.cardAt(me) !== null && deck.cardAt(other) !== null) deck.finish(); // the game is over
  }

  // 5. Tell the other player our move.
  const buttons = document.querySelectorAll('button');
  for (const button of buttons) button.onclick = () => deck.announce(button.textContent);

  // 6. What the player sees.
  function show() {
    const mine = deck.cardAt(me);
    const theirs = deck.cardAt(other);
    const [guess] = deck.saidBy(me);
    for (const button of buttons) button.disabled = deck.broken !== null || mine === null || guess !== undefined;

    let text;
    if (deck.broken) text = `Nobody can go on: ${deck.broken}`;
    else if (!deck.ready) text = 'Shuffling...';
    else if (mine === null) text = 'Dealing...';
    else if (guess === undefined) text = `You have ${mine}. Is it higher or lower than the other card?`;
    else if (theirs === null) text = `You have ${mine}, and said ${guess}. Waiting for the other player...`;
    else if (!deck.verified) text = `Checking that nobody cheated. Waiting for: ${deck.awaited.join(', ') || 'nobody'}`;
    else text = `${mine} against ${theirs}: you were ${(guess === 'higher') === (mine > theirs) ? 'right' : 'wrong'}!`;
    document.querySelector('#status').textContent = text;
  }
  show();
</script>
```

With a bundler, such as Vite, leave the import map out, and run
`npm install github:wigny/secret-deck` instead.

In a real game, only step 2 changes: send the same text over a WebSocket or WebRTC. There the
network must tell who a message is from, while here the tabs just say it, and each
player keeps their save on their own device, while here both tabs share one storage.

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
| `SecretDeck.fromJSON(saved, onChange)` | Goes on after a reload. It throws `OTHER_VERSION` for a deck that another version saved. |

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
