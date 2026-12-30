# Solipsis hub

The Solipsis apps, each on a card that shows its recent files and has a button to open it, and the files last opened in them (a click opens one in its app; Narrative keeps no such list, so it says No recent files). Apps open as `electron .` in its folder does, from source, so they are always the latest. An app with no source beside the hub opens as installed, and one that isn't on the computer has Download in place of Open: its newest installer from `releases` in `apps.json` (Coming Soon while there is none), checked against GitHub's SHA-256 and installed quietly for this user (`store.js`, Windows only; `npm test` tries it against a pretend GitHub). Run with `npm start`, or the Solipsis shortcut on the desktop.

The apps, their names and folders are in `apps.json`, their logos in `logos/<id>.png`. `data` is the app's folder in `%APPDATA%`, whose `recent.json` is read for its files. `stage` is the label on its card, set by hand: Stable, Beta or Early Access. A new app is a line there and a picture; when a folder is renamed, change its line. The icon is Solipsis S, the suite's own.

The title card as it starts is `splash.js`, the same file as the apps' (Pen's `CLAUDE.md` says how it works), with its words in `brand.js` and its artwork in `splash/art.svg`.

Verified Extensions lists what is in the apps' official libraries (`library` in `apps.json`: the project and the app's folder in it; `ext-library.js` is the apps' own file). A card's button starts the app with `--extension=<id>`, and the app shows it there, asks and installs it; the hub installs nothing itself. An app needs `library` in its line only once it has a library of its own.

It updates itself as the apps do (`updates/`, the apps' own two files: change all): the newest `hub-v…` release is downloaded quietly, and Update, at the foot of the menu, glows once it is ready; it goes in on that or as the Suite closes. Update All Apps, under it, does the same for every app installed on the computer, one after another; one that is open waits until Close and Update is pressed (or Not Now): it is asked to close as its × does (`close()` in `store.js`), so it still asks about unsaved work, and opens again once updated. A finished download is kept until it is in, and checked again before it is used. The bin on an installed app's card uninstalls it with its own uninstaller, after asking; its files and settings stay. Run from source, Update starts the Suite again once its files have changed, and glows when they have; `--updates-from=http://127.0.0.1:<port>/` tries it against a pretend GitHub.

## Installing it elsewhere

`npm run dist` makes the hub's installer in `dist/`: a setup in Narrative's look, for this user only (`electron-builder.config.js`; its pictures are drawn by `npx electron build/art.js` from the pages in `build/`). It takes a couple of minutes and isn't signed, so Windows warns about it when a browser downloaded it.

`install.ps1` installs it without that, pasted into PowerShell:

```powershell
irm https://raw.githubusercontent.com/charliolesen/solipsis-releases/HEAD/install.ps1 | iex
```

It takes the newest release tagged `hub-v…` in that project whose installer has GitHub's SHA-256, and checks it. Both work only once `install.ps1` and a release are up there. The apps' own releases go in the same project under the tags in `apps.json`.

## Licence

GNU General Public License, version 3 or later (`LICENSE`). The typeface Josefin Sans is under the SIL Open Font License (`fonts/JosefinSans-OFL.txt`).
