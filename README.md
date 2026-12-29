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

**[Play and edit an example in your browser][example]**: a whole game of blackjack against the
computer. You and the dealer each have a deck, and the dealer's hidden card stays so until you
stand: your deck cannot open it before.

For your own game, run `npm install github:wigny/secret-deck`, and import `SecretDeck` from
`'secret-deck'`.

To play between devices, change `send()` in the example to use a network, such as a WebSocket
or WebRTC, and give what arrives to `receive()`. The network must tell who a message is from. It
may lose one, or bring it late: send again now and then to who is `waiting`, and when someone
reconnects. And save the deck, for a player to go on after a reload: see `fromJSON` below.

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

[example]: https://flems.io/#0=N4IgzgpgNhDGAuEAmIBcIB0ALeBbKIANCAGYCWMYaA2qAHYCGuEamO+RIsA9nYn6wA8WAIwA+AEJQGsANYArGbMEB6UWIA6dQQAcxAEQgMYAJ1QACQQCNzZJAF4NIJEdMBaWAxNIwTsaqsxcwAKQTAdBjpbBycXYwgTN3hueGM-VXDIsQBKVT0tXTEATW4AVwtraMcQAE8yxM9vXxB-FUCQsIiou2q60sTk1Kh0lUy6HLzNOgKAQjc3cwB5Oiga83gsCHNeLZJuE3XN8zBUxG2SQ62AcyYtsjBjrG4AdzoMc3mp3XMkBlS3Z6bOjVMBYUokEhQMh0K5+ADKYIhUJhGFRkwKOh+fwYAKB1TiyNhIHMWDsLnGhmM0KuqIw6O0mN+-0BEGBTj6A3602JpKQ5LEAAkyPBtgcTpEkAB+enfJk4llsribOTUpwksmssQAYWVsmphz+5jo3Cs3CQa1gmz+yHeAHUGML9XszJYxlUnAxng7EEgRmNWvkGVjmXinFZSic1bz+SVSuZnqyRdwAG4JcwAJhE7wAKkcCWnntCwHSVIHZdjcazqoXueq+ZrY-HoTMZYyKwrqlBuJAoxrxrmtvmDjXi63g-LQ84TJ7e-XxgA5E1mtYjktltshqthkzcWSs2f8xem83mTxRK7cbZ0Cpunrb3f7loZLoBqYFcjQHwQEV3kC4FMQM0Pz3AwVgwEgUzmJY4bwMk3QxCApLwH4QrwAEpSwbwkHQRhcHuuAqR0L6LRwoRSDoZh4wFCoH5QF+8BiJwkAwAgZC8FQ6AiAAHKgIgiCAAC+hD0LcrAYPIVDEDwfCJqwZC4Do+wisA5hwnAJjfoYcjmAJ5gkDuuDmAA5Dg8A6GAqAqCogG4BgoIqFcWAqIWVx0DUozqd+bguHIAACACcsAAKwiAADAAbBAoUAOyhQAzOmJBxQALFxJBIEF6UiHFSCwFxyXpcl6ZBbAEDpgw0VxQwoVGQA3FoWjSSc5hFIsACq5j2OYoX1XQTUivoACiACCAAyg0AEqdeYIi1eYVnmDo0g1Mg5hWGsGxbDwCkYQkDV0AtWbmINMhYIty1plgDAPJtZAHC8UQ+bI5yXMctzmEF6anl4Pg5psayguCkJ3CKyRXN+mwmBgjXsT+SDTbAJg1DoyQYNORHcLgbVtQAkvowTZHNC2bW9zB6fsa0pFghDmBKRoQKmBwRqtDA3NCMN0M1T0PF11CtW1NNDWNk0ALoYLgDA6MEwTMNknVBHQEDPKpnnwFpsjBHYNOfTT6Y08wNME-LV46pE4MyxA2RW71WgLemdpAgzaYMD8cDPZaZuARYkBEfGV0-iKV0PM6r1U2mS0MCtJg0xHax06CLzQ3QJClH18BsVEvCmzCEAW3LwBaFB-Wu9pXXc9QzAi71UEh8ExfJC9T0YF6jownLPtIBbNPJDTABScKLPOdnwCY1JkCQNTBE3ZTwBe1LBMkVuE4X52R1Pbv65b1e2BcFudfYXX8+3TzPOvcjL3QAn7QtEhU7TGm2FEGz3ItrMQDTYCXptD8v8a9PwM8fYsgcyXljmtb8CZWSu2TGQUqYAaYexzleVYhx7hJxTmnDOxxWSd30pjbu3Bu4QAAB7wHzivSA8BszyQgDPaWct7BBHLskMWGlSpkFTMEPBuA+4DyHhEEwkAF4kLIdbLQV9pgHRUOYOKf0tgmFKJQGmgJYFnSMJaVeUdyZQC7M8B4hYNiXDutsV4JdgHmAAArSDgd1WmvsvrcAuCTJ698IC22kRyPSd1mqNB8DTEQdj4ZxVekOIy8DAnmHUWdJC6wGB7hukcRWpCrwQCTsXAUeMhrzmmnFIm0jnGuASGE763gDQij6D8S8xoRSQC2KndOUBzAVPFERfaGDWK8BJBKMAZ9ZDkKiKeWG5hqAcnCbdQRItpp83aoLEa40JpiwllLYIscEgMKYW7OyDokASEnqskw2QMDkCgIgEw0t-ypnWeYC5WwD5dRMsKIyhyYAwg2BfIuQykDTlMV1YaJhpw1COQZYIKkXlXA2BYUZ5gADURjBE6UNgAfRpmQK5yUYW2HeeYDS8AuTmBUn0Cw1BQq6xprSL5no3hgChKVYIJKmn1DANkEWNMhxEpEDTDJ+gslktRBS14dkaW51Gcy1l3yogCV6hIrQ7T06dNjr0ze-SoLjxCE3KwO49xRAAD7avMDMJuGkGDmjljirk29i4ErKGKylOlppXSIj0p6F8V4LQmk7KkMJaZsyiIg8GDxqmkhhB-L+kM7gBqqRAVaDcNLMFwFYAs-t4zXWxR68CSca4UzrkMiOpUXrEv8aS8w5LxUizloatNKzrHv2MsYKATzt6qr3nclq7Vy2bI0qmYwwQuU8vMELeZhN5rSN4Cggp8QxRRoeMKfaHzOblMZdNQY3ano0z6Fi4ufRBpEVWmXTZYBtm7OCEfDA0JYBQFKC4HpYSyJPPMLqhl-QHhBEzI23eMwt07vhg+qFLa6CKKgKa785rZ07xCGTFtA7JrtrkGjStvbBrzhpkZOtDbQMLROhoztrhrmRy6amb6OjVpZwdeDGm8dQ0v1Zg6a85guy7lpqDPMbtabTp-BG54GbBnzrhTzdYKQV0by6Y63phyhxYqbU3A9dgj1QYmocs9F6r3BBvRKJ5yqoJmKOdCe4WACZ5NejcMmL8AIugTsrJ2SMSlIAIaeXUZSjRLhPJaIwPoV66WgJAMDzaD79rmZNcwAAyQLvH9W+f-TojTUEm6RGNKnWlUKX0BIfeM59XURDRXMJKYyLSkBGXMBYB58A0MDIkdKqR5hkrvFjAcG5xYZVZuLjc-NRWjLIdy0ZMtlTYClGYHwDA4N4CDRgH1+AuycadxuYc3g57YHPS6kbRhZiwDTLamLWLZQ+q5ymzbCrQUHaGmaVG94w0dGvUQKQh4Xg7jdB3cQ7AeAoAWDDbYB4o6Vykg0TsfjjxE4yvi3KqI4pECLBIKJ-FK9LWPtZYUg4ukuoOp8KJi1QyRmMu7psbxkzebLqgIqx92QCFDHx+JquK9JObI1Q+OgQHcUmCiEZKnWq6rk-fRW41NRad4rCYiSE1IWcDKbb+8LAGuf0+MgSfnb6QhQsEF1TMQWQsGv3YeyeJ7FOXsAipjrVtU104ZxyJIXIBcqrZyrmTk85MKb6kprXqmiLqb19zyXMITfeeV7Bxm48yDIDFwzlzKpXfS+CIljMIg-fGXDCcN3TbUvmCS-evVofUsR6MjWN3ZrxfC66nH7LRl+X5cK12SAAvyuyqweZ8HBcBlQ76DDiddqEfdOR5DoZyZjClEAtNavmnjKG98WAIyFhGDMCdUJ9dhAV5QSMob3HQ-+PE9XQTrLefJRtanxL2HHgfqD+H7cMfch6+mEJxv-PW+58WFxyT2HctJSr-XwMqCnpvTIAsDFluPpxLcGhCp5DJ-H9rSaqshv6U5AF0CT6lbby1zFzUBazmDt4XoQCTKOJLBWDyBwDwAYCJijxa4IGd5MrlrcA9ajYDbfjDYQCjbjadx2CHIXbwBai8D8AihdR4EQC7ZzrNTA63LHCnAQCg4t4DLQFDJ0GNxEG9aJgYAACOneSMakLEyQJgp2eORk1AcolYdAIsjudB2AfYS6IiGAcolCzcQIYWXUXB28SAYhJBg25BlBNQE2KmdWTyBhIEYEu6PB1ophfe9QRu9OpeWgle5c-MZau2C04UcidGZAGqXgaw725gsgxoei1mwcBktiDcIUFggIhom0ccP8DwpQmIDcJMRmqS-2mCnSI+WuS+uagEGmxcA+00NRxYSy0sNRVyTcviw08AVaMglsQ6C0EWjSIc32GwhoCY30dA1S2CbiAymevqO+4sks0sviVydcP0+8XUgxWWxkd+hexkw0GYMilWH05g4U5gmWXE5g-kM0oU5gvc5gAAiuYAANJGR2RLTCgqbGTZDUC+LmAACkM0cUkysKRkgABmSACmZIAGZkgAxmQqEACyfwWARy9GZyfx0i2UzKVsX+P++WJWZeAOWCV+1R1aTKEONeQyDRXUTRixyybRxsHRP0XRPRpUYiguu8A+p6NumuPSgxuucxRoAGKOPGYAvWCMCxGkSApQtKwQdaCCP0VydaGKiJGw4sP+axpSgJmJGKHKNxhO3UWKApnJn8zAyxCpxsfxWpwSLaoUcswWxwYpcuM0AS2WophksKYUBWDpuABmkQtMeaL8ASFMfE4iTE0AGBGcHEIAYU6YvEgkwkIAlRYksAYAkkXAjBsk6AgkIsAkQAA
