# Strobel Family Sevens

The card game Sevens for 3 to 6 players, each on their own phone or computer.

## Put it online (free, about 15 minutes, easiest on a computer)

1. Unzip this folder.
2. Sign in at https://github.com (or make a free account). Choose **New repository**, name it `family-sevens`, and create it.
3. On the new repository's page, choose **uploading an existing file**. Drag in the files themselves (`server.js`, `game.js`, `index.html`, `package.json`, `README.md`), not the folder. Choose **Commit changes**.
4. Sign in at https://render.com with your GitHub account. Choose **New**, then **Web Service**, and pick `family-sevens`.
5. Use these settings, then create the service:
   - Language: **Node**
   - Build command: `npm install`
   - Start command: `node server.js`
   - Instance type: **Free**
6. After a few minutes Render shows your address, ending in `.onrender.com`. Open it, start a game, and send your family the invite link.

Button names on these sites may differ slightly.

## Good to know

- The free plan goes to sleep after 15 minutes without visitors. The first person to open it then waits about a minute.
- If the server sleeps or restarts, the round in progress is lost and you start a new room. Running totals are not lost.
- Each player's browser keeps a copy of the family's totals. When people join a new room, the newest total for each name is used. So always play under the same name, in the same browser.
- To carry on from a paper score sheet, gather everyone in a room and choose **Enter current scores**. Use the same button to fix a mistake.
- Clearing browser data erases that browser's copy. Jot down the totals now and then as a backup.
- If someone's phone dies, they can rejoin from any device with the same name and room code after about 20 seconds.

- **Show every card** and **Show large cards**, at the bottom of the game screen, switch how the played cards look. Each person's choice only affects their own screen.

## Rules as built

- All cards are dealt evenly. Leftover cards sit face up and play themselves as soon as they fit.
- Whoever holds the 7 of spades starts by playing it. If it is a leftover card, it plays itself and the player to the dealer's left goes first.
- On your turn, play a 7 or the next card up or down in a suit. If you can play, you must.
- Spades lead: a heart, club or diamond can only be played once the spade of the same number is down.
- An ace goes next to the 2 or the king. The ace of spades settles which end, and every other ace goes on that end for the rest of the round.
- If you can't play, the player to your left chooses a card to give you. Your turn then ends, even if that card would fit.
- The first player with no cards wins, even if their last card was given away.
- Everyone else scores the cards left in their hand: number cards at face value, jacks, queens and kings 10, and aces 10 or 15. You choose the ace value before dealing; it starts at 10, and **Change players** between rounds lets you change it. Points add up from round to round, and the lowest total is winning. A leftover card from the deal that never gets played counts against no one.

## Run it on your own computer

Install Node.js 18 or newer, open a terminal in this folder, run `node server.js`, and visit http://localhost:3000
