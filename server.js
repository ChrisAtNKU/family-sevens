// Sevens server. No packages to install: run it with "node server.js".
// Games live in memory, so restarting the server ends any round in progress.
// Each player's browser keeps the score sheets of the sessions it was in, so finished hands are not lost.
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

const isHuman = p => !p.bot;
const hasLeft = p => p.bot && !p.cpu; // walked away mid-round; the computer is finishing for them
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
  S.addPlayer(room.game, { name, token, seen: Date.now() });
  room.game.phase = 'lobby';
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
  start(g) {
    if (g.phase !== 'play') {
      const names = list => list.map(p => p.name).join(' and ');
      const left = g.players.filter(hasLeft), away = g.players.filter(isAway);
      if (left.length) { g.phase = 'lobby'; g.v++; return names(left) + ' left the game. Check the players, then deal.'; }
      if (away.length) return names(away) + (away.length > 1 ? ' are' : ' is') + ' offline. Wait for them, or remove them with Change players.';
    }
    return S.start(g, crypto.randomInt);
  },
  play: (g, i, b) => S.play(g, i, String(b.card), b.end),
  give: (g, i, b) => S.give(g, i, String(b.card)),
  addBot(g) {
    if (g.phase === 'play') return 'Wait until this round is over.';
    if (g.players.length >= S.MAX_PLAYERS) return 'The table is full.';
    const name = BOT_NAMES.find(n => !g.players.some(p => p.name === n)) || 'Computer';
    S.addPlayer(g, { name, bot: true, cpu: true });
    g.phase = 'lobby';
  },
  removeBot(g, i, b) {
    if (g.phase === 'play') return 'Wait until this round is over.';
    const p = g.players[b.seat];
    if (!p || b.seat === i || !(p.bot || isAway(p))) return 'That player is still here.';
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

function handle(route, b) {
  if (route === 'health') return { ok: true, app: 'sevens' };
  if (route === 'create') {
    const name = cleanName(b.name);
    if (!name) return { error: 'Please enter your name.' };
    if (rooms.size >= MAX_ROOMS) return { error: 'The server is full. Try again later.' };
    const room = { code: newCode(), game: S.newGame(), touched: Date.now(), timer: null };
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
    if (b.type === 'leave') { wakeBotsIfWatched(room); return { left: true }; }
  } else if (route !== 'state') return { error: 'Unknown request.' };

  for (const p of g.players) {
    const away = isAway(p);
    if (away !== !!p.away) { p.away = away; g.v++; }
  }
  // Seats of people who left mid-round are cleared once the table is back at the setup screen.
  if (g.phase === 'lobby' && g.players.some(hasLeft)) { g.players = g.players.filter(p => !hasLeft(p)); g.v++; }
  wakeBots(room);
  if (!error && b.v === g.v) return { same: true };
  return { error: error || undefined, view: S.view(g, g.players.indexOf(me)) };
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  const send = (status, type, body) => {
    res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  };
  if (req.method === 'POST' && url.startsWith('/api/')) {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 4000) req.destroy(); });
    req.on('end', () => {
      let out;
      try {
        const data = JSON.parse(body || '{}');
        out = handle(url.slice(5), data && typeof data === 'object' ? data : {});
      } catch (e) {
        if (!(e instanceof SyntaxError)) console.error(e);
        out = { error: 'That did not work. Please try again.' };
      }
      send(200, 'application/json', JSON.stringify(out));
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
module.exports = { server, PORT };
