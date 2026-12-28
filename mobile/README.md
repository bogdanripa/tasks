# Mustered for iPhone and Android

The Mustered app for iPhone, iPad and Android: an [Expo](https://expo.dev) (React Native) app that talks to the same REST API as the web app.

## What it does

- **Inbox:** notifications with the unread count on the tab and the app icon. Filter by *Everything*, *Needs me* or *Unread*, and mark them read. Swipe one left to reply or mark it read without opening it.
- **Push notifications:** turn them on from the Inbox prompt or **You → Notifications**. Choose *Everything* or *Only what needs me* (hand-offs from agents, mentions, reviews, stalled work). Tapping one opens the item and marks it read.
- **My work:** open items across your projects. Filter by assignee: me, agents, people, unassigned, anyone, or one member. Swipe an item left to move it or mark it done (also in a board's list view).
- **New issue from anywhere:** **+** on the Inbox and My work. It starts in the project you used last.
- **Priority, due dates and mentions:** set a priority and due date on an item; My work puts what's due soon first, then goes by priority. Type `@` in a comment or description to pick someone to notify.
- **Drafts:** a comment, new issue or description you haven't sent is kept on the phone (`src/lib/local.ts`) until you send or discard it. Signing out clears it.
- **Projects:** star the ones you use most to keep them on top.
- **Projects → board:** columns you swipe through, with a chip per column and its count. The board opens on the first column with open work. You can filter by type and assignee.
  - **Long-press a card** to move it to another column, or to the top or bottom of its own.
  - **Add an issue** at the bottom of any column.
  - **List view** and **Timeline** are in the ••• menu.
- **Item:** edit the title (tap it) and the description (Markdown). Set status, assignee and skill.
  - **Tasks:** listed in work order, and you can add new ones.
  - **Tasks:** tick the box to move a task to the last column (untick to reopen it).
  - **Links:** raise a triggered issue in any project, or link an existing item (relates to, blocks, is blocked by, triggered). Remove `blocks`/`relates` links.
  - **Comments:** add them, with photos from the camera or library.
  - Also on this screen: history, *Start now*, the live run on the web, a link to share, and delete.
- **Search** across every project. Before you type, it lists what you opened recently.
- Boards refresh every 10 s, items every 15 s and the inbox every 30 s, as long as the screen is open.
- Opening the app shows the view you had open last: a tab, a board or a timeline. An issue isn't reopened; you get the view you opened it from. Signing out forgets it.
- Light and dark mode use the web app's palette.

Settings for organizations, projects, agents, connectors and schedules stay on the web. The *You* tab links there.

## Sign-in

The app uses the server's OAuth for MCP clients (`server/src/oauth.ts`), so it needs no extra auth code on the server:

1. **Register:** the app registers once per server, as *Mustered for iPhone* or *Mustered for Android*, with the redirect `mustered://oauth`. Expo Go uses `exp://…/--/oauth` instead.
2. **Sign in:** the system sign-in sheet opens `/oauth/authorize`. You sign in with Google and approve the app.
3. **Token:** the app swaps the code for a token with PKCE and keeps it in the iOS Keychain (Android: encrypted with the Keystore).

The token is a personal API key named **"Mustered for iPhone (connected app)"** (or Android). Revoke it in **Settings → Personal API keys** on the web, and the app signs out. Sign-in always starts on **mustered.dev**. To use your own deployment, tap **"Use another server"** on the sign-in screen and enter its address.

Two other ways in:

- **Sign in with Apple** (iPhone only): iOS shows Apple's sheet and the app sends the signed result to `POST /auth/apple`. It links to an existing account with the same email. App Review requires it next to Google sign-in.
- **Use an API key:** paste a personal API key. App reviewers use this with a demo account, since Google may challenge a sign-in from an unknown place.

**You → Delete account** deletes the account on the server (`server/src/account.ts`). Both stores require it.

## Push notifications

When something lands in your inbox, the server sends a push through [Expo's push service](https://docs.expo.dev/push-notifications/overview/), which forwards it to Apple (APNs) or Google (FCM). Pushes go out after the same quiet period as the server's other deliveries (`AGENT_QUIET_SECONDS`), so a burst of edits becomes one push. An agent's hand-off goes out at once.

- **App:** `src/lib/push.ts` gets this phone's Expo push token and registers it with `POST /api/me/push-devices`. Sign-out removes it.
- **Server:** `server/src/push.ts`. The delivery worker sends what's due and drops devices Apple says are gone. Set `EXPO_ACCESS_TOKEN` if you turn on *enhanced push security* in your Expo account.

Push needs a real build and a real phone. Expo Go and the simulator can't receive it. Expo sends with two credentials, both stored at expo.dev under the project's **Credentials**:

- **iPhone:** an Apple push key (`.p8`) from the Apple developer site. Mustered's only works for `dev.mustered.app`, in Apple's production environment, so it covers TestFlight and the App Store but not builds run straight from Xcode.
- **Android:** an FCM V1 service account key from the Firebase project. The app also needs that project's `google-services.json` in `mobile/` before `npx expo prebuild`; `app.config.js` picks it up. It's git-ignored, and without it the app builds but can't get pushes.

If you publish under your own Apple or Expo account, run `npx eas-cli@latest init` to get your own project id.

## Run it on your phone

```bash
cd mobile
npm install
npx expo start          # scan the QR code with the Camera app; it opens in Expo Go
```

The app only uses modules that ship in Expo Go, so you don't need Xcode to try it. To sign in against a local server, run the API (see the root README) and enter its LAN address, e.g. `http://192.168.1.20:3000`, as the server. For that to work, `PUBLIC_URL` must be an address your phone can reach.

## Build on your Mac

You need Xcode, CocoaPods, Java 17, and the Android SDK with platform 37, build-tools 37.0.0, NDK 27.1.12297006 and CMake 3.30.5. Set `JAVA_HOME` and `ANDROID_HOME`, then:

```bash
npx expo prebuild                       # generates ios/ and android/ (git-ignored)
xcodebuild -workspace ios/Mustered.xcworkspace -scheme Mustered -configuration Release -sdk iphonesimulator -derivedDataPath ios/build
(cd android && ./gradlew assembleRelease -Pandroid.cmakeVersion=3.30.5)   # signed with the debug key: for testing only
```

`prebuild` rewrites the `ios` and `android` scripts in `package.json`; restore them before you commit.

## Build for the App Store

```bash
npx eas-cli@latest login
npx eas-cli@latest build --platform ios --profile production
npx eas-cli@latest submit --platform ios
```

The bundle id is `dev.mustered.app` (`app.json`). Change it if you publish under another Apple team. For TestFlight or ad-hoc installs, use `--profile preview`.

## Code

```
src/app/            screens (Expo Router: every file is a route)
  (tabs)/           Inbox, My work, Projects, You, Search (native tab bar)
  board/[org]/[key] board and timeline
  item/[org]/[ref]  an issue or task
  new-item, link-item  modals
src/lib/            API client, session and OAuth sign-in, polling hook, formatting
src/components/     Markdown renderer, option sheet, cards and rows
```

Before you commit, run `npm run typecheck` and `npm run lint`. `npm run icons` redraws `assets/images/icon.png` and `splash-icon.png` from the logo.

`npx expo export --platform web` renders the screens in a browser. That's handy for screenshots, but the token then lives in `localStorage`; the web app at `/app/` is the real web client.
