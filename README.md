# Kill Screen Arcade

Kill Screen Arcade is a lightweight Windows MAME frontend for cocktail arcade cabinets with portrait displays. Browse games with a joystick, watch gameplay previews, and flip the menu 180° for the player across the table. The interface runs locally in a browser and launches games using your existing MAME installation.

**[Download KillScreenArcade.exe for Windows x64](https://github.com/Emissary-Systems/KillScreenArcade/releases/latest/download/KillScreenArcade.exe)** · [Release notes and checksum](https://github.com/Emissary-Systems/KillScreenArcade/releases/latest)

No installer or separate Node.js installation is needed. You can try the demo library before configuring MAME.

## Screenshots

| Game library and gameplay preview | Cabinet setup and joystick controls |
| :---: | :---: |
| [![Street Fighter II selected in the portrait game library with a gameplay preview](docs/screenshots/game-browser.png)](docs/screenshots/game-browser.png) | [![Cabinet setup showing ROM scanning, artwork sources, display rotation, and joystick calibration](docs/screenshots/cabinet-setup.png)](docs/screenshots/cabinet-setup.png) |

Select either screenshot to see it at full size. Games shown are not included.

## Purpose

Kill Screen Arcade focuses on MAME and simple joystick navigation from either side of a cocktail cabinet. The name comes from the documentary *The King of Kong: A Fistful of Quarters*. A kill screen is a point where a game can no longer progress.

## Requirements

- Windows x64
- A web browser such as Chrome, Edge, or Firefox
- MAME and your own ROMs to play games

## Start the launcher

1. Download `KillScreenArcade.exe` from the [latest release](https://github.com/Emissary-Systems/KillScreenArcade/releases/latest) and save it wherever you want to keep it. The executable is unsigned, so Windows may show a publisher warning.
2. Double-click the executable. It opens [Kill Screen Arcade](http://127.0.0.1:17380/) in your default browser. Keep the console window open while playing. Press **Ctrl+C** in that window to stop the launcher.
3. Open **Cabinet setup** and enter the path to your MAME executable and ROM folder, such as `C:\MAME\mame.exe` and `C:\MAME\roms`. Select **Save & scan ROMs**. Before setup, the launcher shows an eight-game demo library.
4. Use the fullscreen button or press **F11**. If Windows already displays the monitor in portrait, keep **Launcher rotation** on **Use Windows display orientation**. If Windows is in landscape and the panel is mounted sideways, choose the matching 90° rotation. **Flip seats** turns the menu 180°.

The scan recognizes MAME short names from top-level ZIP and 7z archives and unpacked set directories, including the usual per-game CHD folders. It uses the configured MAME executable to identify sets, and skips BIOS, devices, and machines with software lists. Keep any required parent sets, BIOS archives, and CHDs in your MAME ROM path. The scan identifies candidates without auditing the contents of their ROM files.

Kill Screen Arcade starts MAME in the executable’s directory so it uses the cabinet’s existing settings and gameplay input mappings. **MAME game rotation** defaults to the existing MAME configuration. Its two override options pass MAME’s `-ror` or `-rol` switch. Cocktail DIP switches, per-game screen flips, and exiting games continue to use MAME’s own settings. [MAME command-line reference](https://docs.mamedev.org/commandline/commandline-all.html)

### Storage and updates

The executable keeps settings and cached data under `%LOCALAPPDATA%\KillScreenArcade`. To update, stop the launcher and replace the executable. If switching from the source version, close both launchers and copy `config.local.json` and the `data` folder from the project into that directory before first use. Run only one version at a time.

### Run or build from source

With Node.js 24 LTS or newer, double-click [Start Arcade.cmd](Start%20Arcade.cmd) or run `npm start` and open [the launcher](http://127.0.0.1:17380/). The source version stores settings and data in the project directory.

To build the executable on Windows x64 with Node.js 26 LTS, run `npm ci` followed by `npm run build:windows`. The build downloads the matching Node.js license and writes the executable and SHA-256 checksum to `dist`.

## Controls

| Action | Keyboard | Standard controller |
| --- | --- | --- |
| Move through games | ↑ / ↓, Page Up / Page Down | D-pad or stick up / down |
| Change library filter | ← / → | D-pad or stick left / right |
| Play the selected game | Enter | A / south |
| Back or clear the filter | Esc | B / east |
| Toggle favorite | F | X / west |
| Flip seats | R | Y / north |
| Cabinet setup | S | Start |
| Search | / | — |

Press a joystick button with the browser focused to wake up the device. If a Windows encoder appears in the browser but reports different axes or buttons, open **Cabinet setup → Calibrate joystick**. Calibrate each device individually. Mappings, the selected game, and display rotation are stored in that browser profile. If the browser cannot see your encoder after a button press, try a keyboard-mode encoder or map its inputs to the keyboard shortcuts above. [Browser Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API)

## Artwork and descriptions

- **Libretro** is the default. It tries screenshots, game logos and flyers by MAME title without an API key. Coverage varies by game. [Libretro MAME thumbnails](https://github.com/libretro-thumbnails/MAME)
- **Arcade Database** looks up ROM short names and can supply gameplay screenshots, original marquees, flyers, genres and game history. Contact the service operator before enabling it, as requested in its scraper documentation. [Arcade Database scraper](https://adb.arcadeitalia.net/service_scraper.php)
- **TheGamesDB** looks up titles on the Arcade platform and can supply overviews and artwork. Set `TGDB_API_KEY` in the environment before starting the server. The key stays on the server. [TheGamesDB API](https://api.thegamesdb.net/)
- **Local artwork** takes precedence. Point **Local artwork folder** at an extracted pack with `snap`, `marquee`, `flyer`, or `title` subfolders. Put images such as `marquee\ffight.png` in the appropriate folder. PNG, JPEG and WebP are supported. Choose **Local artwork only** to disable online lookups. [Progetto-SNAPS artwork packs](https://www.progettosnaps.net/)

The launcher looks up the selected title after a short pause. Use **Sync artwork** to prefetch the library in the background. It may take a while for a large collection. The online provider receives the title or short ROM name. SQLite keeps the downloaded artwork, metadata, favorites and play history in `data\arcade.sqlite`. Cabinet settings are written to `config.local.json`. The server listens on loopback only. You can set `PORT` to use a different local port.

## Gameplay previews

Leave a game selected for a moment to start a muted, looping gameplay clip in the artwork panel. The launcher looks up the MAME short name in a public video-snap collection and caches clips in `data\videos` so they can play offline after the first download. The screenshot remains visible while a clip loads or when a clip is unavailable. **Video previews** in Cabinet setup toggles autoplay. [MAME Video Snaps collection](https://archive.org/details/mame-videos-snaps)

To supply your own clips, put files such as `video\ffight.mp4` or `video\ffight.webm` under **Local artwork folder**. The launcher tries the exact ROM name first, then the parent set for a clone. **Local artwork only** allows local and cached videos and disables new downloads.

## Contributing

Improvements are welcome through pull requests. See the [contributing guide](CONTRIBUTING.md) for setup, testing, and review steps.

## License

Kill Screen Arcade is available under the [MIT license](LICENSE). The bundled Press Start 2P font has its own [SIL Open Font License](public/assets/PressStart2P-OFL.txt). Third-party game artwork and footage belong to their respective owners.
