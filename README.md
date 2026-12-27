<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="Gamenote/assets/gamenote/banners/GamenoteBannerDarkMode.png">
    <img src="Gamenote/assets/gamenote/banners/GamenoteBannerLightMode.png" width="305" alt="Gamenote">
  </picture>
</div>

<h2 align="center">Your gaming journal. Now on iOS.</h2>

<p align="center">Track what you play, organize your collection and look back on the year with Recap.</p>

<p align="center">
  <a href="https://testflight.apple.com/join/ZuYBvfu8">Join TestFlight</a> ·
  <a href="https://gamenote.eu">Web app</a> ·
  <a href="mailto:mario@barisa.me">Feedback</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-iOS-000000?logo=apple" alt="iOS">
  <img src="https://img.shields.io/badge/React_Native-0.88-20232A?logo=react&logoColor=61DAFB" alt="React Native 0.88">
  <img src="https://img.shields.io/badge/Expo-58-000020?logo=expo" alt="Expo SDK 58">
</p>

<picture>
  <source media="(max-width: 767px)" srcset="references/gamenote-mobile.webp">
  <img src="references/gamenote.webp" alt="Gamenote for iOS with TCG foil cards, the library, groups, play status, ratings, hours, IGDB game details, related titles and 2026 Recap">
</picture>

## Your library

- **Game tracking** — Log hours, rate games, track achievements and trophies, and leave yourself a note about where to pick up next time.
- **Play statuses** — Filter your library by Playing, Paused, Completed, Dropped, Backlog or Wishlist.
- **Groups** — Put a series or a weekend co-op shortlist in one place. See the total hours, average rating and completion progress, then share the group with friends.
- **Offline mode** — Keep a separate library on your device without an account. Add games by hand, create custom platforms and progress trackers, and back up your library to Files.

## Discover & explore

- **IGDB search** — Find a game by title and check its platforms, genres, release date and Metacritic score when available.
- **Game series** — Open a game to see which titles came before and after it. Tap either cover to explore the next entry.

## Made for iOS

- **TCG mode** — Tilt your iPhone to catch the foil on your cards. A 5/5 rating unlocks holo, 100% progress unlocks gold, and both together unlock prism.
- **Liquid Glass** — Move between your library, groups and search using native iOS tabs and controls.
- **Personalization** — Pick an accent color, switch between one and two cards per row, and choose whether game details open expanded or collapsed.

## Your gaming year

- **Profile stats** — See your total playtime, completion rate, favorite game and the most common genre among games you rated 4/5 or higher.
- **Gamenote Recap** — Revisit your busiest month and game of the year, then save or share a collectible card with your highlights.

## Screenshots

<details>
<summary>Home &amp; library</summary>

<p align="center">
  <img src="other/screenshots/ios-27/home.webp" width="260" alt="Currently playing, total playtime and backlog suggestions"/>
  <img src="other/screenshots/ios-27/library.webp" width="260" alt="Game library with status filters, ratings and progress"/>
</p>

</details>

<details>
<summary>Game tracking &amp; groups</summary>

<p align="center">
  <img src="other/screenshots/ios-27/tracking.webp" width="260" alt="Kena: Bridge of Spirits with PSN trophies, hours and rating"/>
  <img src="other/screenshots/ios-27/group.webp" width="260" alt="Fun games group with average rating and completion progress"/>
</p>

</details>

<details>
<summary>Search &amp; game details</summary>

<p align="center">
  <img src="other/screenshots/ios-27/search.webp" width="260" alt="IGDB search results for Monument Valley"/>
  <img src="other/screenshots/ios-27/details.webp" width="260" alt="Monument Valley II platforms, genres and Metacritic score"/>
</p>

</details>

<details>
<summary>Game series &amp; Recap</summary>

<p align="center">
  <img src="other/screenshots/ios-27/series.webp" width="260" alt="The Room Two with earlier and later games in the series"/>
  <img src="other/screenshots/ios-27/recap.webp" width="260" alt="2026 Recap with The Witcher 3: Wild Hunt as the favorite game"/>
</p>

</details>

## Installation

[Join the iOS beta on TestFlight](https://testflight.apple.com/join/ZuYBvfu8). Sign in with your Gamenote account or choose local mode to start without one.

<details>
<summary>Local mode and account mirroring</summary>

Your local profile and cloud account have separate libraries. Optional mirroring copies games and groups from your account to this device. Refreshing the mirror brings over changes and deletions. Local edits stay on the device.

Local IGDB search requires an internet connection and your own IGDB credentials. You can still add games manually while offline.

</details>

<details>
<summary>Sideloading an IPA</summary>

If you have a Gamenote IPA, you can sign and install it with AltStore Classic or Sideloadly. Re-signing with a personal Apple ID can prevent iOS from offering saved passwords for gamenote.eu.

</details>

## Development

<details>
<summary>Run on the iOS Simulator</summary>

Use macOS with Xcode, an iOS Simulator runtime, Node.js 24 and npm. From the repository root, run the following commands. If you use nvm, `nvm use` inside `Gamenote` selects the version in [`.nvmrc`](Gamenote/.nvmrc).

```sh
cd Gamenote
npm ci
cp -n .env.example .env.local
```

Fill in `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `GAMENOTE_API_KEY` in `.env.local` using [the example configuration](Gamenote/.env.example). These values ship with the app. Use only client-safe keys and keep private server credentials out of the build.

```sh
npm run ios
```

</details>

<details>
<summary>Check dependencies, types and tests</summary>

Run these checks from `Gamenote/`.

```sh
npx --no-install expo install --check
npm run lint
npx --no-install tsc --noEmit
node --test tests/*.test.cjs
```

If Expo reports incompatible package versions, run `npx expo install --fix` and review the dependency changes.

</details>

<details>
<summary>Verify iOS Password AutoFill</summary>

For gamenote.eu suggestions, the signed app needs the application identifier `NXVT8PYC2P.eu.gamenote.ios` and the Associated Domains entitlement `webcredentials:gamenote.eu`. After extracting the IPA, inspect the signed app.

```sh
codesign -d --entitlements - Payload/Gamenote.app
```

On an iPhone with Password AutoFill enabled, verify that a saved gamenote.eu credential fills both login fields and that registration offers a strong password for both password fields.

</details>

## License

The code is available under [PolyForm Noncommercial 1.0.0](LICENSE). When distributing copies, include the license or its URL and the required copyright notice.

## University project

Gamenote for iOS is Mario Bariša’s undergraduate thesis project at the Faculty of Informatics in Pula.

**Implementacija mobilne aplikacije za napredni dnevnik igranja pomoću programskog okvira React Native**

- **Autor** — Mario Bariša
- **Mentor** — izv. prof. dr. sc. Nikola Tanković
- **Ustanova** — Sveučilište Jurja Dobrile u Puli, Fakultet informatike
- **Akademska godina** — 2025./2026.

## Feedback

Send feedback to [mario@barisa.me](mailto:mario@barisa.me). For bug reports, include your device model, iOS version and the steps to reproduce the issue.

## Copyright

**Brand and artwork** are excluded from the [code license](LICENSE). Mario Bariša reserves all rights to the Gamenote name, logo, Lea mascot, and original graphics. Derivative projects must use a different name and their own artwork. Third-party licenses still apply.

Copyright © 2026–2027 Mario Bariša

<p align="center">
  <img src="references/lea-wishlist.webp" width="138" alt="Lea holding a pixel heart">
</p>
