# 🎮 Interactive Profile Game

A Pokémon-style interactive portfolio website built with React, TypeScript, and Phaser 3. Navigate through a game world to explore different sections of the portfolio.

## ✨ Features

- **Walk-and-talk portfolio**: a snowy pixel-art camp; four locals each hold one section
- **Project landmarks**: each project has its own spot in the camp (glowing ◆ markers)
- **Secrets**: three hidden things to find, counted in the HUD and the finish card
- **Living camp**: falling snow, footprints, day / dusk / night from the visitor's clock, NPCs that notice you
- **Sound** (off by default): wind, campfire, footsteps, dialogue blips; all synthesized, no audio files
- **Summary page**: `?view=summary` shows everything on one scrollable, printable page, without loading the game
- **Fast first load**: Phaser is split into its own chunk and fetched while the intro card is showing
- **Link previews**: Open Graph / Twitter tags with `public/og-image.jpg`

## 🚀 Quick Start

### Prerequisites

- Node.js (v18 or higher)
- npm or yarn

### Installation

1. Clone the repository:
```bash
git clone https://github.com/raissuror/personal-website.git
cd profile-website-game
```

2. Install dependencies:
```bash
npm install
```

3. Start the development server:
```bash
npm run dev
```

4. Open your browser and navigate to `http://localhost:5173`

## 🎯 How to Play

### Controls
- **Move**: WASD or arrow keys (joystick on mobile)
- **Run**: hold Shift (push the joystick to the edge on mobile)
- **Talk / look**: E, Space or Enter when next to something (the **TALK** button on mobile)
- **Close**: Escape, E, or click outside
- **Sound on / off**: M, or the ♪ button
- **F2**: show collision boxes and talk radii (handy after editing the map)
- **Preview lighting**: add `?time=day`, `?time=dusk` or `?time=night` to the URL

### Who to find (around the campfire)
- **Penguin**: About me
- **Polar Bear**: Skills
- **Reindeer**: Projects
- **Snowy Owl**: Contact

Projects: lighthouse (HearthHold), husky sled (Go-Life), notice board (this site), radio tower (React STT and TTS), weather station (Mask Recognition).

## 🛠️ Tech Stack

- **Frontend**: React 19 + TypeScript
- **Game Engine**: Phaser 3
- **Maps**: Tiled (JSON `.tmj` with external `.tsj` tilesets)
- **Styling**: Tailwind CSS
- **Build Tool**: Vite

## 📁 Project Structure

```
public/
├── assets/world/           # Everything the game world loads at runtime
│   ├── maps/outpost.tmj    # The Tiled map (edit this)
│   ├── tilesets/           # ground.tsj (16px atlas) + props.tsj (image collection)
│   ├── sprites/            # Player, NPC, animal and prop PNGs
│   └── animations.json     # Spritesheet frame size / count / fps per animation
├── assets/projects/        # Project preview images
├── og-image.jpg            # Link preview image (1200×630)
└── favicon.png
world.tiled-project         # Open this in Tiled
src/
├── App.tsx                 # Game vs summary view, modal state, met / found progress
├── audio/sound.ts          # Synthesized ambience and effects (Web Audio)
├── content/                # ✏️ Your content: projects, contacts, career, secrets
├── components/
│   ├── GameCanvas.tsx      # Lazy-loads Phaser, talk prompt, mobile controls
│   ├── Hud.tsx             # Top-left chip, controls, locals, secrets, sound toggle
│   ├── WelcomeCard.tsx     # First-visit intro
│   ├── ProfileModal.tsx    # Dialogue box, section panel, project panel
│   ├── FieldReport.tsx     # Shown after meeting all four locals
│   ├── SummaryPage.tsx     # One-page version (?view=summary)
│   ├── ProjectCard.tsx
│   └── profile-modal/      # About / Skills / Projects / Contact content
└── game/
    ├── npcs.ts             # NPC names, sections, sprites and teaser lines
    ├── world.ts            # Loads the .tmj and its external tilesets
    ├── bridge.ts           # React ↔ Phaser events and registry keys
    └── WorldScene.ts       # The Phaser scene
```

## 🗺️ Editing the map in Tiled

Open `world.tiled-project` in Tiled, then `public/assets/world/maps/outpost.tmj`. Save as JSON and refresh the browser.

| Layer | Purpose |
| --- | --- |
| Ground | 16px tile layer |
| Scenery | Prop tile objects (bottom-left anchor). Add an `animation` property to play an entry from `animations.json` |
| Spawns | Point named `player` (the player's feet) |
| Collision | Rectangles the player can't walk through (hidden in Tiled by default) |
| NPCs | Points of type `npc` named `about`, `skills`, `projects` or `contact` (the NPC's feet) |
| Projects | Points named after a project `id` in `src/content/projects.ts`; stand-here spot for that landmark |
| Secrets | Points named after a secret `id` in `src/content/secrets.ts` (`bottle` also draws the bottle) |
| Trail | Points in walking order; one signpost per entry in `src/content/career.ts` |

Moving a prop does **not** move its collision rectangle. Move both together. Only rectangle colliders are supported.

## 🎨 Customization

- **NPC text, names and sprites**: `src/game/npcs.ts`
- **Section content**: `src/components/profile-modal/*Content.tsx`
- **Projects** (text, tech, links, collaborators, image): `src/content/projects.ts`; images go in `public/assets/projects/`
- **Email and social links**: `src/content/contacts.ts`
- **Career trail**: `src/content/career.ts` (empty = no trail)
- **Secrets**: `src/content/secrets.ts`
- **Add a section**: add an entry to `NPCS` in `npcs.ts`, a content component in `profile-modal/index.ts`, and an `npc` point with that name on the map's `NPCs` layer.

## 🚀 Deployment

Everything runs on one **Cloudflare Worker** (`wrangler.jsonc`): it serves the static build from
`dist/` and the guestbook API under `/api/*`. Guestbook data lives in **Cloudflare D1**.

**Link previews** need absolute URLs. Production builds read `SITE_URL` from `.env.production`
(currently `https://raissabilullah.my.id`); a `SITE_URL` set in the build settings overrides it.

### Database changes

Cloudflare's Git builds don't run database migrations. When a pull request adds a file to
`migrations/`, apply it **before merging**: `npm run db:migrate`. Migrations here only add tables
and columns, so the live version keeps working with them.

### Moving from Cloudflare Pages to Workers (one time)

1. `npx wrangler login`
2. Create the database: `npx wrangler d1 create outpost-guestbook`, then paste the printed
   `database_id` into `wrangler.jsonc`.
3. Create the tables: `npm run db:migrate`
4. Create a **Turnstile** widget (Cloudflare dashboard → Turnstile → Add widget, hostname
   `raissabilullah.my.id`). The site key is public; the secret key is not.
5. Set the secrets:
   ```bash
   npx wrangler secret put TURNSTILE_SECRET     # Turnstile secret key
   npx wrangler secret put IP_SALT              # any long random string: openssl rand -hex 32
   npx wrangler secret put MOD_SECRET           # another long random string
   # optional notifications (set one or both)
   npx wrangler secret put TELEGRAM_BOT_TOKEN   # from @BotFather
   npx wrangler secret put TELEGRAM_CHAT_ID     # your chat id (message the bot, then open
                                                # https://api.telegram.org/bot<TOKEN>/getUpdates)
   npx wrangler secret put DISCORD_WEBHOOK_URL  # Server settings → Integrations → Webhooks
   ```
6. Put the Turnstile **site key** in `.env.production` as `VITE_TURNSTILE_SITE_KEY` (it's public),
   then deploy: `npm run deploy`
   (or connect the repo in Workers → Create → Import a repository, build command `npm run build`,
   deploy command `npx wrangler deploy`).
7. Move the custom domain: remove it from the old Pages project, then add it to the Worker
   (Worker → Settings → Domains & Routes). Delete the Pages project once the Worker serves the site.

## 📝 Guestbook

Visitors open it from the notice board in the camp, the HUD (**GUESTBOOK**), or the summary page.

- **Formatting**: Markdown plus `<b> <i> <u> <s> <em> <strong> <code> <mark> <br>` without attributes.
  `src/guestbook/markdown.ts` escapes everything first and only adds those tags back, so posts can't
  run scripts or inject HTML. `public/_headers` adds a Content-Security-Policy as a second layer.
- **Anti-spam**: Turnstile on every post, a honeypot field, 2 posts / 10 min and 5 / day per
  device or network, 150 posts / day for the whole board, duplicate messages refused, max 3 links.
  Limits live in `src/guestbook/rules.ts`.
- **Thumbs up**: one per device per post (tap again to undo), at most 3 per post from one network.
- **Comments**: short Markdown replies under a note, with the same Turnstile check, rate limits
  (5 per 10 min, 20 per day per visitor) and moderation as posts.
- **Sorting**: *Top* (thumbs up + comments, then newest) or *New*.
- **Notifications**: each new post or comment goes to Telegram and/or Discord with a signed **moderation link**.
- **Moderation**: the link opens a private page with *Hide*, *Ban author*, *Unban* and *Delete*.
  A ban is a **shadow ban**: the author's posts disappear for everyone else, new posts are hidden
  silently, but the author still sees their own posts, so they don't know to switch device.
  Bans match the device id *or* the hashed IP. Raw IPs are never stored.
- **Limits of bans**: without logins nobody can fully stop a determined person who clears their
  browser *and* changes network. Banning by IP can also hide posts from others on the same network
  (office, mobile carrier); use *Unban* if that happens.

Handy commands:

```bash
npx wrangler d1 execute outpost-guestbook --remote --command "SELECT id, name, status, created_at FROM posts ORDER BY created_at DESC LIMIT 20"
npx wrangler d1 execute outpost-guestbook --remote --command "DELETE FROM bans"   # unban everyone
```

## 🔧 Development

### Available Scripts

- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run preview` - Preview production build
- `npm run lint` - Run ESLint
- `npm run cf:dev` - Build and run the full site + guestbook API locally on http://localhost:8787
  (first time: `cp .dev.vars.example .dev.vars` and `npm run db:migrate:local`)
- `npm run deploy` - Build and deploy to Cloudflare
- `npm run db:migrate` - Apply database migrations to production D1

Wrangler 4.86 is pinned because newer versions need Node 22+.

### Adding New Features

1. **New Game Mechanics**: Extend the `WorldScene` class
2. **UI Components**: Create new React components in `components/`
3. **Profile Content**: Edit `src/content/` and `src/components/profile-modal/`

## 📝 License

MIT License - feel free to use this project for your own portfolio!

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Submit a pull request

## 📞 Support

If you have any questions or need help, feel free to open an issue on GitHub.

---

**Happy coding! 🎮✨**
