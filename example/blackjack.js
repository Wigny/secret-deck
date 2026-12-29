import { SecretDeck } from 'https://esm.sh/gh/wigny/secret-deck@9c5106e07032f348fd5fd13dc84fd425ce2a73a0';

const YOU = 0;
const DEALER = 1; // played by the computer

// 1. Each player has their own deck of the same 52 cards. They shuffle it together.
const id = crypto.randomUUID(); // the same for both, and never used again
const decks = [YOU, DEALER].map((me) => new SecretDeck(id, 52, 2, me, () => onChange(me)));

// 2. Whenever a deck changes: send what it has for the other player, play and show.
function onChange(me) {
  const deck = decks[me];
  for (const to of deck.waiting) send(me, to, JSON.stringify(deck.outgoing(to)));
  play(deck, me);
  if (me === YOU) show(deck);
}

// Both are in this page, so there is no network. To play between devices, change only this.
function send(from, to, text) {
  setTimeout(() => decks[to].receive(from, JSON.parse(text)));
}

// 3. The rules, which each player follows with their own deck. Places 0 and 2 of the deck are
// your first cards, 1 and 3 the dealer's, and each hit takes the next one.
const HIDDEN = 3; // the dealer's card that you do not see until you stand

function hands(deck) {
  const [yours, theirs] = [YOU, DEALER].map((player) => deck.saidBy(player).filter((move) => move === 'hit').length);
  const drawn = Array.from({ length: yours + theirs }, (_, i) => 4 + i);
  return { you: [0, 2, ...drawn.slice(0, yours)], dealer: [1, HIDDEN, ...drawn.slice(yours)], drawn };
}

function play(deck, me) {
  if (deck.broken || !deck.ready) return;
  const { you, drawn } = hands(deck);

  // Revealing again changes nothing, so there is no need to remember what was revealed.
  for (const place of [0, 1, 2, ...drawn]) deck.reveal(place, 'all');
  if (me === YOU) deck.reveal(HIDDEN, DEALER); // only the dealer sees it

  const yours = total(deck, you);
  const youEnded = deck.saidBy(YOU).includes('stand') || yours > 21;
  if (!youEnded || yours === null) return;

  if (me === DEALER) deck.reveal(HIDDEN, 'all');

  // Each reveal may have called onChange, and so this again: look at the deck as it is now.
  const theirs = total(deck, hands(deck).dealer);
  if (deck.saidBy(DEALER).includes('stand')) {
    deck.finish(); // the game is over: show every card, to check that nobody cheated
  } else if (me === DEALER && theirs !== null) {
    deck.announce(yours > 21 || theirs >= 17 ? 'stand' : 'hit');
  }
}

// 4. Your moves.
for (const move of ['hit', 'stand']) document.getElementById(move).onclick = () => decks[YOU].announce(move);

// 5. What you see. All the texts are in index.html: here is only which one to show.
function stateOf(deck) {
  const { you, dealer } = hands(deck);
  const [yours, theirs] = [total(deck, you), total(deck, dealer)];
  if (deck.broken) return 'broken';
  if (!deck.ready) return 'shuffling';
  if (yours === null) return 'dealing';
  if (yours <= 21 && !deck.saidBy(YOU).includes('stand')) return 'your-turn';
  if (!deck.saidBy(DEALER).includes('stand')) return 'dealing';
  if (!deck.verified) return 'checking';
  if (yours > 21) return 'bust';
  if (theirs > 21 || yours > theirs) return 'win';
  return yours === theirs ? 'draw' : 'lose';
}

function show(deck) {
  const { you, dealer } = hands(deck);
  const values = {
    'your-cards': names(deck, you),
    'your-total': total(deck, you) ?? '?',
    'dealer-cards': names(deck, dealer),
    'dealer-total': total(deck, dealer) ?? '?',
    awaited: deck.awaited.join(', '),
    broken: deck.broken,
  };
  for (const [id, value] of Object.entries(values)) document.getElementById(id).textContent = value;

  const state = stateOf(deck);
  for (const text of document.querySelectorAll('[data-when]')) text.hidden = text.dataset.when !== state;
  document.getElementById('moves').disabled = state !== 'your-turn';
}
show(decks[YOU]);

// 6. The library only knows cards from 0 to 51: what they are is up to the game.
function names(deck, places) {
  const cards = places.map((place) => deck.cardAt(place)); // null for one that we cannot see
  return cards.map((card) => (card === null ? '??' : 'A 2 3 4 5 6 7 8 9 10 J Q K'.split(' ')[card % 13] + '♠♥♦♣'[Math.floor(card / 13)])).join(' ');
}

function total(deck, places) {
  const cards = places.map((place) => deck.cardAt(place));
  if (cards.includes(null)) return null;
  const sum = cards.reduce((all, card) => all + Math.min((card % 13) + 1, 10), 0);
  return cards.some((card) => card % 13 === 0) && sum <= 11 ? sum + 10 : sum; // an ace is 1 or 11
}
