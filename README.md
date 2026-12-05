# Find Someone Who… — Human Bingo with live rooms

A mingling bingo game for big groups. The host builds a card from fully editable categories, creates a room with a **short code (up to 5 letters/numbers)**, and puts the code and QR code on screen. Players join on their phones, find people who fit each square, add a name or photo, and call bingo when they complete a row, column or diagonal.

Tested with **300 and 600 simulated players in one room** (see *Scale* below).

## What's in it

**Host** (`/host`)
- **Customizable categories:** the four starter lists (Icebreakers, Team & work, Party, Classroom) are fully editable. You can rename them, change the card title, edit the squares, duplicate, delete, add new categories, restore the built-ins, and export or import them as a JSON file to use on another device. You can also save any squares you typed as a new category.
- Card size 3 × 3, 4 × 4 or 5 × 5, with an optional free center. If you add more squares than a card holds, every player gets a different shuffled card.
- **How to win:** **1 line** (any row, column or diagonal) or **Blackout** (fill the whole card). It locks when the game starts.
- **Party themes:** pick **General**, **Christmas**, **Fun activities**, **Team building**, **Youthful** or **Minimal**. Each theme has its own colors, fonts, card style and name-tag style, plus a different **big-screen layout**:
  - **Christmas:** centered festive layout, falling snow, gift-wrapped QR
  - **Fun activities:** QR on the right like a sticker, polaroid photos, confetti
  - **Team building:** dashboard with a header bar, side stats and numbered squares
  - **Youthful:** neon sticker collage with a giant code
  - **Minimal:** black and white, lots of whitespace

  You can change the theme at any time, even mid-game; every phone and the big screen restyle instantly.
- **Checking cards:** with **Check each finished card before it counts** on (the default), a finished card shows as **"needs your check."** You open it, look at the names and photos, then tap **✓ Confirm winner** or **✗ Not valid**. A rejected player is told to fix their card and is checked again when they finish. Places follow the order players finished. The big screen shows "Checking: Ana…" and only celebrates once you confirm.
- **End automatically after N winners** (e.g. 3 or 5, or Off). You can change this mid-game too. The game ends by itself once the first N finishers are confirmed; an earlier unchecked card keeps it open, so nobody is skipped.
- **Room codes:** you get a random 5-character code (no look-alike characters such as 0/O or 1/I), or you can type your own (1–5 letters/numbers).
- A live dashboard with the code, a QR code, the join link, player counts (joined/online), every player's progress, and the winners in the order the server received them. Tap any player to see their card **with their photos**, and tap a photo to enlarge it.
- **Photo wall:** the newest photos stream in live on the host page, each shown whole (never cropped).
- **Big-screen photo style** (changeable any time):
  - **Grid** (default for most themes): every photo shown whole.
  - **Scrolling photos**: whole photos glide across in one or two rows.
  - **🎄 Christmas tree** (default for the Christmas theme): photos hang as ornaments on a tree, 21 at a time, paging through the newest 120. A spotlight beside the tree shows each photo in full.
- **Download all photos (.zip):** one click saves every uploaded photo, named like `001-Ana-with-Ben-Has a pet.jpg`. Ending the game deletes the photos, so you get a reminder to download first, both on **End game** and when confirming the winner that triggers auto-stop.
- **Big screen** (**Open big screen** or **Copy big-screen link**): a separate full-screen page for the projector, with its own view-only link that can't control the game. It shows only audience-friendly content:
  - **Before the start:** a giant room code and QR code, the join address, the "how to win" rule, the player count, and a **"Just joined"** row. From 12 players on, **everyone's name scrolls in a marquee** along the bottom (1–3 rows, alternating directions, styled per theme; still for viewers who reduce motion). Tested with 500 names in every theme.
  - **During the game:** a full-screen **BINGO! / BLACKOUT!** celebration (with confetti) for every winner, the winners list, and the photo wall. The wall is an **auto-grid**: tiles are sized to fill the panel and every photo is shown **whole**, never cropped. When there are more photos than fit at a comfortable size, it pages through them every 8 seconds, so everyone's photo appears; a new photo jumps to the front. The host can switch photos on or off for the big screen; when off, the big-screen link can't load photos at all. A large "Late? Join" QR and code stay at the top for latecomers. With many winners, the list switches to two columns and ends with "+ N more winners".
  - **After the game:** "Game over!" with a winners podium.
  - Press **Full screen** (or the F key). The mouse cursor hides itself.
- **Start / End / Resume.** Players who join before the start wait on a "get ready" screen. Late arrivals get a card immediately.
- Squares stay editable in the lobby and lock when the game starts. You can remove players.
- **Printable paper cards** (**Print paper cards**): a preview page with **2 cards per A4** (half A4 each) or **4 per A4** (quarter A4).
  - Cards follow the party theme's fonts and motif with **one accent color** to save ink, and there's a **black & white** option.
  - Every card is shuffled differently and has a name line, the win rule, and a writing line in every square. Long questions shrink to fit.
  - Dashed cut lines show where to cut. Print at 100%.

**Players** (`/join/CODE`, or type the code on the home page)
- **Long questions** always show in full: square text shrinks to fit (never below 10 px), and a row grows taller when it has to.
- **Photo first, then the name:** tapping an empty square opens the phone's camera/photo picker straight away, then the name box appears (already focused) with the photo shown. If they close the picker, they can still just type a name. Tapping a filled square opens it for checking or editing.
- Progress syncs to the server, so refreshing or losing signal doesn't lose the card. Changes made offline sync on reconnect.
- **Photos are a temporary session.** While the game runs, a smaller copy of each photo is uploaded so the host can see it. **Only the host and the player who took it can open it.** When the host presses **End game**, every uploaded photo is **deleted from the server**. Players keep the full-size originals on their own phones. As a safety net, an hourly sweep also deletes photos from rooms that ended or are older than a day.
- **Save card & photos:** creates one picture of the whole card (photos, names and the title) plus a captioned picture for each photo. Every photo appears **whole**, with the question above it and the name below it, never cropped. Players press and hold a picture to save it, which works on Android and iPhone, or use **Share** / **Download**, or just take a screenshot.
- Everyone sees the first 20 winners announced. Each player always sees their own place ("BINGO! You're #7").

## Run locally

Requires Node 22.5+ (uses the built-in `node:sqlite`).

```bash
npm install
npm start
```

Open http://localhost:3000.

| Env var | Default | |
|---|---|---|
| `PORT` | 3000 | |
| `DATA_DIR` | `./data` | SQLite database (`bingo.db`) |
| `MAX_PLAYERS` | 600 | Per room |
| `ROOMS_PER_IP_PER_HOUR` | 40 | Room-creation limit per network |
| `PHOTO_BUDGET_MB` | 400 | Safety limit for all stored photos together. When it's reached, new photos stay on players' phones and the game carries on. |

## Deploy on Railway

The repo includes a `Dockerfile` and `railway.json` (health check `/healthz`, single replica).

1. In Railway, open your service and go to **Settings → Source → Connect Repo**, then choose this repository. Every push to `main` redeploys.
2. Optional, but recommended: add a **Volume** mounted at `/data` so rooms survive redeploys.
3. Under **Settings → Networking**, the service's public domain is the address players use.

Keep **one replica**: rooms and live updates run in a single process. That process handles hundreds of players easily (see below).

## Scale

`tests/load-test.js` simulates a join rush (about 50 phones/second), a game start, and every player filling the whole card over about 40 seconds:

| Players | Joins | Cards dealt | Square saves (p95 / max) | Peak server memory |
|---|---|---|---|---|
| 300 (+1,800 photo uploads) | 300/300 | 59 ms | 3 ms / 16 ms (photos: 7 ms / 20 ms) | ~120 MB |
| 600 | 600/600 | 49 ms | 10 ms / 61 ms | — |

Photos are stored temporarily under `DATA_DIR/photos` (about 40–60 KB each: a 720 px copy, while the phone keeps the original) and deleted when each game ends.

**3 rooms × 500 players at the same time**, on one CPU core:
- 1,500 joins, 36,000 square saves and 1,500 host checks, with none failing.
- 99% of saves took under 0.1 s.
- Memory peaked at about 256 MB, under the 0.5 GB of Railway's Free plan.
- With 12,000 photos the 400 MB photo limit was reached. The extra photos stayed on phones and the games were unaffected.

The host dashboard and lobby counts are batched (at most a few updates per second), so a join rush doesn't flood phones.

```bash
BASE=http://localhost:3000 PLAYERS=300 node tests/load-test.js
```

```bash
BASE=http://localhost:3000 node tests/e2e.js
```

```bash
BASE=http://localhost:3000 node tests/themes.js
```

```bash
BASE=http://localhost:3000 node tests/wall.js
```

```bash
BASE=http://localhost:3000 node tests/long-text.js
```

```bash
BASE=http://localhost:3000 node tests/print.js
```

```bash
BASE=http://localhost:3000 node tests/marquee.js
```

The browser tests need `playwright`. They cover the full game flow, screenshots of every theme, the photo wall (no overlaps, whole photos, projector and iPad sizes, the zip download, saved pictures) and long questions on phones.
