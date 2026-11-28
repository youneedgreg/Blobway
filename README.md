# Blobway

A daily slime-mould puzzle for Reddit. Join every oat in a petri dish to the slime using as little slime as you can.

## Overview

**What it is.** Every day Blobway posts a new petri dish with five to eight oats on it. You start with a small yellow blob of slime on one oat. Drag from the slime to an oat and a tendril grows there. Drag from the middle of a tendril and it branches. Branch points slide to the shortest spot by themselves, so the puzzle is deciding where to branch. When every oat is fed, tap **Set**. Your network's length is compared with the shortest possible network for that dish, which Blobway works out exactly.

**Who it is for.** Anyone who likes a short daily puzzle. One dish takes one to five minutes. There is nothing to read first: the first dish shows you each move with a hint.

**Why slime mould.** Real slime moulds (_Physarum polycephalum_) find short paths between food sources, and in a well-known experiment one grew a network close to the Tokyo rail system. Blobway lets you try the same problem by hand.

**How a day works.**

- A new dish is posted at 00:01 UTC. It gets harder through the week: five oats on Monday, up to eight at the weekend.
- On Wednesday, Friday and Sunday the dish has salt. Slime will not cross salt. Salt is only ever placed on tempting wrong paths, never on the shortest network, so a perfect score is always possible.
- Some days use a real map: oats sit on real cities, such as eight cities around Tokyo or eight towns across Kenya, labelled on the dish.
- At 23:50 UTC the stickied comment on the day's post is updated with the day's results: how many played, the share who found the perfect network, and who found it first.
- You get one set per dish. After setting you see one results card: your medal, your rank, how far you were from perfect, your streak, a chart of how everyone did, and every player's network faintly overlaid on the dish with the perfect network dashed in green.
- **Perfect** means your network ties the shortest possible length. **Within 2%** and **Every oat fed** are the other two results.
- Ties on the leaderboard go to whoever solved faster, timed by the server from when you opened the dish.

**Being part of the community.**

- **Comment my result** posts a short spoiler-free line (length, moves, streak) as a reply to the stickied results comment on that day's post. It only happens when you press the button.
- **Subscribe** joins the subreddit so the next dish turns up in your feed. It is a separate button and is never required.
- Your **streak** counts days in a row you set the daily dish. With the right moderator permissions, Blobway shows it in your user flair together with your count of perfect networks.
- **Make your own dish:** place four to nine oats and up to three salt crystals, name it, and post it to the subreddit as your own post. Anyone can play it, with its own leaderboard. The maker refuses salt that would sit on the shortest network.
- **Community Sunday:** each Sunday, the best-voted player-made dish of the past week (post score of at least 2) becomes the daily dish, credited to its maker.

**Playing without an account.** You can play any dish while logged out. Setting a result needs a Reddit account; your network is kept while you log in.

**What moderators need to know.**

- Install Blobway on your subreddit. It posts today's dish straight away and a new one every day after.
- Moderator menu items: **Blobway: post today's dish** (if the scheduled post is missing), **Blobway: post a practice dish** (an unranked dish for testing), **Blobway: post a map dish (practice)** (an unranked real-map dish, Tokyo then Kenya, to try or film a map day before its date) and **Blobway: post today's recap** (update the stickied results comment now).
- If you delete a dish post, Blobway deletes everything it stored about that dish.
- Blobway posts as its app account, except posts and comments a player explicitly asks for (player-made dishes and "Comment my result"), which are made as that player.

**Data it stores.** For each dish: each player's username, result, solve time and network shape, for 30 days. For each player: streak, best streak, number of sets and perfects, and whether they pressed Subscribe, for 30 days after they last played. No other personal data. Nothing leaves Reddit: Blobway makes no outside web requests.

## How to play

1. Drag from the yellow slime to an oat. A tendril grows.
2. Drag from the middle of a tendril to another oat. It branches, and the branch point slides into place.
3. Tap a tendril to cut it. Use **Undo** or **Reset** to try another shape.
4. If salt is in the way, drop a bud on bare agar (drag to an empty spot), then grow on from the bud.
5. When every oat is fed, tap **Set**.

The **Sound** button turns sound and vibration on or off. Vibration works only where the phone's web view allows it (Android browsers do; iOS has no web vibration).

## Setting up (developers)

Requirements: Node.js 24 (see `.nvmrc`; 22.6 or later also works), a Reddit account, and the Devvit CLI that `npm install` adds.

```bash
npm install
npm run local        # play in a browser at http://localhost:5173 with no Reddit login
npm test             # type check, lint, unit tests, build
npm run e2e          # headless Chrome play-through (set CHROME_PATH if needed)
npx devvit login
npx devvit upload    # creates the app listing at developers.reddit.com/apps/blobway
npm run playtest     # installs on your test subreddit and reloads on save
```

`npm run local` uses an in-memory store and a fake Reddit that prints posts, comments and flair to the terminal. Add `?user=yourname` to a page address to play signed in. `SEED_PLAYERS=20 npm run local` adds 20 fake local players so the results card has a crowd. They exist only on your machine.

Configuration lives in `devvit.json`: the inline splash (`splash.html`), the game (`game.html`, also used for direct launch), the dish maker (`maker.html`), two scheduled jobs (the daily dish at 00:01 UTC and the recap at 23:50 UTC), four moderator menu items, the app-install and post-delete triggers, and the app icon (`assets/icon.png`).

Real-map days are listed in `src/shared/maps.ts` (`MAP_DAYS`); each map's coordinates come from the Wikipedia pages listed beside it.

## How it is built

| Folder        | What is in it                                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/` | Game rules shared by client and server: geometry, the slime network, the exact solver, daily dishes, the dish maker rules, scoring |
| `src/server/` | Devvit Web server: endpoints, Redis storage, daily posts, streaks, flair, Community Sunday                                         |
| `src/client/` | Canvas game, inline splash and dish maker. No framework.                                                                           |
| `public/`     | HTML and CSS; built scripts land here                                                                                              |
| `tools/`      | Local harness, browser check, solver benchmark                                                                                     |

**The perfect network** is a Euclidean Steiner minimal tree. `src/shared/steiner.ts` finds it exactly with W. D. Smith's branch and bound over full Steiner topologies ("How to find Steiner minimal trees in Euclidean d-space", Algorithmica, 1992). Tests check it against known answers (an equilateral triangle, a square, regular polygons) and against brute force over every topology on 120 random dishes.

**The server checks every set.** It rebuilds the network from the submitted shape using the dish's own oat positions, rejects anything that is not a single tree through every oat or that crosses salt, and measures the length itself.

Built on Reddit's bare Devvit Web template. Code written with help from Claude (Anthropic).
