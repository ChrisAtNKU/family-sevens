// Sevens server. No packages to install: run it with "node server.js".
// Games live in memory, so restarting the server ends any round in progress.
// Running totals survive that: every player's browser keeps a copy of the score book in a cookie,
// and a new room picks the newest total for each name from the browsers that join it.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./game.js');

const PORT = process.env.PORT || 3000;
const BOT_DELAY = +process.env.BOT_DELAY || 1300;
const AWAY_MS = 20000;
const ROOM_LIFE_MS = 12 * 3600 * 1000;
const MAX_ROOMS = 300;
const BOT_NAMES = ['Dot', 'Gus', 'Mabel', 'Otis', 'Pearl', 'Walt', 'Ivy'];
const FILES = { '/': ['index.html', 'text/html'], '/game.js': ['game.js', 'text/javascript'] };

const rooms = new Map();

// ---- score book: { "lowercase name": [points, rounds won, updates] } ----
const MAX_BOOK = 24;
const key = name => name.toLowerCase();
const whole = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;
const newer = (a, b) => !b || a[2] > b[2];

function readBook(cookies) {
  const book = new Map(), m = /(?:^|;\s*)scores=([^;]*)/.exec(cookies || '');
  if (!m) return book;
  try {
    for (const [name, e] of JSON.parse(decodeURIComponent(m[1])).slice(0, MAX_BOOK))
      if (cleanName(name) === name && whole(e[0], 1e6) && whole(e[1], 1e6) && whole(e[2], 1e6)) book.set(key(name), [e[0], e[1], e[2]]);
  } catch {}
  return book;
}
function mergeBook(into, from) {
  for (const [name, e] of from) if (newer(e, into.get(name)) && (into.has(name) || into.size < MAX_BOOK)) into.set(name, e);
  return into;
}
// Bring in totals from someone's browser, then update anyone at the table whose total was older.
function openBook(room, book) {
  saveBook(room);
  mergeBook(room.book, book);
  if (room.game.phase === 'play') return;
  for (const p of room.game.players) {
    const e = !p.cpu && room.book.get(key(p.name));
    if (e && e[2] > p.n) { [p.points, p.wins, p.n] = e; room.game.v++; }
  }
}
function saveBook(room) {
  for (const p of room.game.players) if (!p.cpu && p.n) mergeBook(room.book, [[key(p.name), [p.points, p.wins, p.n]]]);
  return room.book;
}
const bookCookie = book => encodeURIComponent(JSON.stringify([...book].sort((a, b) => a[0] < b[0] ? -1 : 1)));

const isHuman = p => !p.bot;
const isAway = p => isHuman(p) && Date.now() - p.seen > AWAY_MS;
const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 14);

function newCode() {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  let code;
  do code = Array.from({ length: 4 }, () => letters[crypto.randomInt(letters.length)]).join('');
  while (rooms.has(code));
  return code;
}

function seat(room, name) {
  const token = crypto.randomBytes(16).toString('hex');
  const [points, wins, n] = room.book.get(key(name)) || [0, 0, 0];
  S.addPlayer(room.game, { name, token, seen: Date.now(), points, wins, n });
  return { code: room.code, token };
}

// Let computer players move, one at a time, while somebody is watching.
function wakeBots(room) {
  if (room.timer) return;
  const g = room.game, p = g.players[S.actor(g)];
  if (!p || !(p.bot || p.sub)) return;
  room.timer = setTimeout(() => {
    room.timer = null;
    const q = g.players[S.actor(g)];
    if (q && (q.bot || q.sub) && g.players.some(x => isHuman(x) && !isAway(x))) S.botMove(g);
    wakeBotsIfWatched(room);
  }, BOT_DELAY);
}
function wakeBotsIfWatched(room) {
  if (room.game.players.some(x => isHuman(x) && !isAway(x))) wakeBots(room);
}

const actions = {
  start: (g, i) => S.start(g, crypto.randomInt),
  play: (g, i, b) => S.play(g, i, String(b.card), b.end),
  // Type in totals, for example from a paper score sheet.
  scores(g, i, b) {
    if (g.phase === 'play') return 'Wait until this round is over.';
    if (!Array.isArray(b.totals) || !b.totals.every(t => Array.isArray(t) && whole(t[1], 1e6))) return 'Scores must be whole numbers.';
    for (const [name, points] of b.totals) {
      const p = g.players.find(x => !x.cpu && x.name === name);
      if (p && p.points !== points) { p.points = points; p.n++; }
    }
    g.v++;
  },
  give: (g, i, b) => S.give(g, i, String(b.card)),
  addBot(g) {
    if (g.phase === 'play') return 'Wait until this round is over.';
    if (g.players.length >= S.MAX_PLAYERS) return 'The table is full.';
    const name = BOT_NAMES.find(n => !g.players.some(p => p.name === n)) || 'Computer';
    S.addPlayer(g, { name, bot: true, cpu: true });
  },
  removeBot(g, i, b) {
    if (g.phase === 'play') return 'Wait until this round is over.';
    const p = g.players[b.seat];
    if (!p || !p.bot) return 'That seat is not a computer player.';
    g.players.splice(b.seat, 1);
    g.phase = 'lobby';
    g.v++;
  },
  aces(g, i, b) {
    if (g.phase === 'play') return 'Wait until this round is over.';
    if (b.points !== 10 && b.points !== 15) return 'Aces can be worth 10 or 15 points.';
    g.acePoints = b.points;
    g.v++;
  },
  // Someone lost their connection: the computer plays for them until they come back.
  sub(g, i, b) {
    const p = g.players[b.seat];
    if (!p || !isAway(p)) return 'That player is still here.';
    p.sub = true;
    g.v++;
  },
  leave(g, i) {
    const p = g.players[i];
    if (g.phase === 'play') { p.bot = true; p.token = null; } // the computer finishes the round
    else { g.players.splice(i, 1); g.phase = 'lobby'; }
    g.v++;
  }
};

function handle(route, b, book, out) {
  if (route === 'health') return { ok: true, app: 'sevens' };
  if (route === 'create') {
    const name = cleanName(b.name);
    if (!name) return { error: 'Please enter your name.' };
    if (rooms.size >= MAX_ROOMS) return { error: 'The server is full. Try again later.' };
    const room = { code: newCode(), game: S.newGame(), touched: Date.now(), timer: null, book };
    rooms.set(room.code, room);
    return seat(room, name);
  }

  const room = rooms.get(String(b.code || '').toUpperCase().trim());
  if (!room) return { error: 'No game has that code. Check it, or start a new game.', gone: true };
  const g = room.game;
  room.touched = Date.now();

  if (route === 'join') {
    const name = cleanName(b.name);
    if (!name) return { error: 'Please enter your name.' };
    openBook(room, book);
    const same = g.players.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (same) {
      // Same name and that seat has gone quiet: they are coming back on another device.
      if (same.cpu || (!same.bot && !isAway(same))) return { error: 'Someone at the table already has that name.' };
      same.token = crypto.randomBytes(16).toString('hex');
      same.seen = Date.now();
      same.bot = same.sub = false;
      g.v++;
      return { code: room.code, token: same.token };
    }
    if (g.phase === 'play') return { error: 'A round is in progress. Join when it ends.' };
    if (g.players.length >= S.MAX_PLAYERS) return { error: 'The table is full.' };
    return seat(room, name);
  }

  const i = typeof b.token === 'string' ? g.players.findIndex(p => p.token && p.token === b.token) : -1;
  if (i < 0) return { error: 'You are no longer at this table.', gone: true };
  const me = g.players[i];
  me.seen = Date.now();
  if (me.sub) { me.sub = false; g.v++; }

  let error;
  if (route === 'act') {
    const act = Object.hasOwn(actions, b.type) && actions[b.type];
    error = act ? act(g, i, b) : 'Unknown action.';
    out.book = saveBook(room);
    if (b.type === 'leave') { wakeBotsIfWatched(room); return { left: true }; }
  } else if (route !== 'state') return { error: 'Unknown request.' };

  for (const p of g.players) {
    const away = isAway(p);
    if (away !== !!p.away) { p.away = away; g.v++; }
  }
  out.book = saveBook(room);
  wakeBots(room);
  if (!error && b.v === g.v) return { same: true };
  return { error: error || undefined, view: S.view(g, i) };
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  const send = (status, type, body, cookie) => {
    if (cookie) res.setHeader('Set-Cookie', cookie);
    res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  };
  if (req.method === 'POST' && url.startsWith('/api/')) {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 4000) req.destroy(); });
    req.on('end', () => {
      let out, cookie;
      try {
        const data = JSON.parse(body || '{}');
        const mine = readBook(req.headers.cookie), side = {};
        out = handle(url.slice(5), data && typeof data === 'object' ? data : {}, new Map(mine), side);
        if (side.book && side.book.size) {
          const before = bookCookie(mine), after = bookCookie(mergeBook(mine, side.book));
          if (after !== before) cookie = 'scores=' + after + '; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax' +
            (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');
        }
      } catch (e) {
        if (!(e instanceof SyntaxError)) console.error(e);
        out = { error: 'That did not work. Please try again.' };
      }
      send(200, 'application/json', JSON.stringify(out), cookie);
    });
    return;
  }
  const file = Object.hasOwn(FILES, url) && FILES[url];
  if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) return send(404, 'text/plain', 'Not found');
  fs.readFile(path.join(__dirname, file[0]), (err, data) => err ? send(500, 'text/plain', 'Missing file: ' + file[0]) : send(200, file[1], data));
});

setInterval(() => {
  for (const [code, r] of rooms) if (Date.now() - r.touched > ROOM_LIFE_MS) { clearTimeout(r.timer); rooms.delete(code); }
}, 600000).unref();

server.listen(PORT, () => console.log('Sevens is running at http://localhost:' + PORT));
