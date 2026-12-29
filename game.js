// Rules of Sevens. Used by the server (online games) and the page (practice games).
// A card is a suit letter plus a number: "S7" is the 7 of spades, "H1" the ace of hearts, "D13" the king of diamonds.
(function (root) {
  const SUITS = ['S', 'H', 'C', 'D'];
  const SUIT_NAME = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };
  const MIN_PLAYERS = 3, MAX_PLAYERS = 6;
  const suit = c => c[0];
  const rank = c => +c.slice(1);
  const rankName = r => ({ 1: 'ace', 11: 'jack', 12: 'queen', 13: 'king' })[r] || String(r);
  const cardName = c => rankName(rank(c)) + ' of ' + SUIT_NAME[suit(c)];

  // Points for a card left in your hand when someone goes out.
  const points = (g, c) => rank(c) === 1 ? g.acePoints : Math.min(rank(c), 10);
  const total = (g, hand) => hand.reduce((a, c) => a + points(g, c), 0);

  function newGame() {
    return {
      phase: 'lobby', players: [], table: { S: null, H: null, C: null, D: null }, extras: [],
      turn: 0, pending: null, gift: null, last: [], log: [], winner: -1, dealer: -1,
      session: Date.now(), hands: [], // every finished hand: { t: when, s: [[name, points], ...] }
      acePoints: 10, aceHigh: null, v: 1
    };
  }

  function addPlayer(g, p) {
    // Someone coming back to the table picks up the points they had this session.
    const mine = g.hands.flatMap(h => h.s).filter(e => e[0].toLowerCase() === (p.name || '').toLowerCase());
    const points = mine.reduce((a, e) => a + e[1], 0), wins = mine.filter(e => e[2]).length;
    g.players.push(Object.assign({ name: 'Player', bot: false, sub: false, wins, points, round: 0, hand: [] }, p));
    g.v++;
  }

  // Spades lead: a card in another suit has to wait until the spade of the same number is down.
  function needsSpade(table, c) {
    const s = table.S, r = rank(c);
    if (suit(c) === 'S') return false;
    return !s || (r === 1 ? s[0] !== 1 && s[1] !== 14 : r < s[0] || r > s[1]);
  }

  // Where an ace fits right now: 'low' is next to the 2, 'high' is next to the king.
  // The ace of spades may take either end, and that settles the end for every ace this round.
  function aceEnds(g, c) {
    const pile = g.table[suit(c)], ends = [];
    if (!pile || needsSpade(g.table, c)) return ends;
    if (pile[0] === 2 && g.aceHigh !== true) ends.push('low');
    if (pile[1] === 13 && g.aceHigh !== false) ends.push('high');
    return ends;
  }

  function canPlay(g, c) {
    if (!g.table.S) return c === 'S7'; // the 7 of spades opens every round
    if (rank(c) === 1) return aceEnds(g, c).length > 0;
    if (needsSpade(g.table, c)) return false;
    const pile = g.table[suit(c)], r = rank(c);
    return pile ? r === pile[0] - 1 || r === pile[1] + 1 : r === 7;
  }

  // A pile is [lowest, highest]. An ace next to the king counts as 14.
  function place(g, c, end) {
    const pile = g.table[suit(c)];
    let r = rank(c);
    if (r === 1) {
      if ((end || aceEnds(g, c)[0]) === 'high') r = 14;
      g.aceHigh = r === 14;
    }
    if (!pile) g.table[suit(c)] = [7, 7];
    else if (r < pile[0]) pile[0] = r;
    else pile[1] = r;
    g.last.push(c);
  }

  const say = (g, text) => { g.log.push(text); if (g.log.length > 30) g.log.shift(); };

  // Leftover cards from the deal go down by themselves as soon as they fit.
  function playExtras(g) {
    for (let c; (c = g.extras.find(x => canPlay(g, x)));) {
      g.extras.splice(g.extras.indexOf(c), 1);
      place(g, c);
      say(g, 'The extra ' + cardName(c) + ' played itself.');
    }
  }

  function shuffle(a, rnd) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = rnd(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function start(g, rnd) {
    const n = g.players.length;
    if (g.phase === 'play') return 'The round has already started.';
    if (n < MIN_PLAYERS) return 'You need at least three players.';
    rnd = rnd || (m => Math.floor(Math.random() * m));
    const deck = [];
    for (const s of SUITS) for (let r = 1; r <= 13; r++) deck.push(s + r);
    shuffle(deck, rnd);
    const each = Math.floor(52 / n);
    g.dealer = (g.dealer + 1) % n;
    g.players.forEach(p => { p.hand = deck.splice(0, each); });
    g.extras = deck;
    g.table = { S: null, H: null, C: null, D: null };
    Object.assign(g, { phase: 'play', winner: -1, pending: null, gift: null, last: [], log: [], aceHigh: null });
    g.players.forEach(p => { p.round = 0; });
    const opener = g.players.findIndex(p => p.hand.includes('S7'));
    if (opener >= 0) {
      g.turn = opener;
      say(g, g.players[opener].name + ' has the 7 of spades and starts.');
    } else {
      playExtras(g); // the 7 of spades was left over
      g.turn = (g.dealer + 1) % n;
      settle(g);
    }
    g.v++;
    return null;
  }

  // If the player whose turn it is cannot play, the player on their left owes them a card.
  function settle(g) {
    const p = g.players[g.turn];
    g.pending = p.hand.some(c => canPlay(g, c)) ? null : { to: g.turn, from: (g.turn + 1) % g.players.length };
  }

  function advance(g) {
    g.turn = (g.turn + 1) % g.players.length;
    settle(g);
  }

  function finish(g, i) {
    g.phase = 'over';
    g.winner = i;
    g.pending = null;
    g.players[i].wins++;
    g.players.forEach(p => { p.round = total(g, p.hand); p.points += p.round; });
    g.hands.push({ t: Date.now(), s: g.players.map((p, k) => [p.name, p.round, k === i ? 1 : 0]) });
    say(g, g.players[i].name + ' is out of cards and wins!');
  }

  function play(g, i, c, end) {
    const p = g.players[i];
    if (g.phase !== 'play' || g.turn !== i || g.pending) return 'It is not your turn to play.';
    if (!p.hand.includes(c)) return 'You do not have that card.';
    if (!canPlay(g, c)) return 'That card does not fit yet.';
    if (rank(c) === 1) {
      const ends = aceEnds(g, c);
      if (ends.length === 1) end = ends[0];
      else if (!ends.includes(end)) return 'Choose which end the ace goes on.';
    }
    p.hand.splice(p.hand.indexOf(c), 1);
    g.last = [];
    g.gift = null;
    place(g, c, end);
    say(g, p.name + ' played the ' + cardName(c) + (c === 'S1' ? ' next to the ' + (g.aceHigh ? 'king' : '2') : '') + '.');
    if (!p.hand.length) finish(g, i);
    else { playExtras(g); advance(g); }
    g.v++;
    return null;
  }

  function give(g, i, c) {
    const p = g.players[i];
    if (g.phase !== 'play' || !g.pending || g.pending.from !== i) return 'You do not need to give a card.';
    if (!p.hand.includes(c)) return 'You do not have that card.';
    const to = g.players[g.pending.to];
    p.hand.splice(p.hand.indexOf(c), 1);
    to.hand.push(c);
    g.gift = { from: i, to: g.pending.to, card: c };
    g.last = [];
    say(g, to.name + ' could not play, so ' + p.name + ' gave them a card.');
    g.pending = null;
    if (!p.hand.length) finish(g, i);
    else advance(g); // being given a card ends your turn
    g.v++;
    return null;
  }

  // Whose move is it? -1 when nobody has to act.
  const actor = g => g.phase !== 'play' ? -1 : g.pending ? g.pending.from : g.turn;

  function botMove(g) {
    const i = actor(g);
    if (i < 0) return false;
    const hand = g.players[i].hand;
    const gap = (s, r) => { // how far suit s is from reaching r
      const pile = g.table[s];
      return !pile ? Math.abs(r - 7) + 1 : r < pile[0] ? pile[0] - r : r > pile[1] ? r - pile[1] : 0;
    };
    const reach = (s, r) => r > 1 ? gap(s, r) : g.aceHigh === null ? Math.min(gap(s, 1), gap(s, 14)) : gap(s, g.aceHigh ? 14 : 1);
    const away = c => reach(suit(c), rank(c)) + (suit(c) === 'S' ? 0 : reach('S', rank(c)));
    const worst = c => away(c) + points(g, c) / 5; // hard to play and costly to be caught with
    if (g.pending) {
      give(g, i, hand.slice().sort((a, b) => worst(b) - worst(a))[0]);
    } else {
      // Prefer cards that open the way for the rest of this hand.
      const helps = c => hand.filter(x => x !== c && suit(x) === suit(c) &&
        (rank(c) === 7 || (rank(c) < 7 ? rank(x) < rank(c) : rank(x) > rank(c)))).length +
        (suit(c) === 'S' ? hand.filter(x => x !== c && rank(x) === rank(c)).length : 0);
      const opens = c => suit(c) === 'S' ? 2 : rank(c) === 1 || rank(c) === 13 ? 0 : 1; // how much it helps the others
      const best = hand.filter(c => canPlay(g, c)).sort((a, b) => helps(b) - helps(a) || opens(a) - opens(b) || points(g, b) - points(g, a))[0];
      const high = hand.filter(c => rank(c) > 7).length > hand.filter(c => rank(c) > 1 && rank(c) < 7).length;
      play(g, i, best, high ? 'high' : 'low');
    }
    return true;
  }

  // What player i is allowed to see.
  function view(g, i) {
    const sorted = h => h.slice().sort((a, b) => SUITS.indexOf(suit(a)) - SUITS.indexOf(suit(b)) || rank(a) - rank(b));
    const me = g.players[i], act = actor(g);
    return {
      v: g.v, phase: g.phase, you: i, table: g.table, extras: g.extras, turn: g.turn, pending: g.pending,
      actor: act, last: g.last, log: g.log.slice(-5), winner: g.winner, acePoints: g.acePoints, session: g.session, hands: g.hands,
      players: g.players.map(p => ({ name: p.name, bot: p.bot, cpu: !!p.cpu, sub: p.sub, wins: p.wins, points: p.points, round: p.round, count: p.hand.length, away: !!p.away,
        left: g.phase === 'over' ? sorted(p.hand) : null })), // hands are shown only once the round is over
      aceHigh: g.aceHigh, aceEnds: act === i && !g.pending && me.hand.includes('S1') ? aceEnds(g, 'S1') : [],
      hand: sorted(me.hand),
      playable: act === i && !g.pending ? me.hand.filter(c => canPlay(g, c)) : [],
      gift: g.gift && (g.gift.to === i || g.gift.from === i) ? g.gift : null
    };
  }

  const api = { SUITS, MIN_PLAYERS, MAX_PLAYERS, suit, rank, cardName, points, needsSpade, newGame, addPlayer, canPlay, start, play, give, actor, botMove, view };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sevens = api;
})(typeof self !== 'undefined' ? self : this);
