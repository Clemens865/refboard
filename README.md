<p align="center"><img src="build/icon.png" width="112" alt="Refboard icon"></p>

# Refboard

A small Mac app for collecting web design references into a plain folder that Claude, or any other AI tool, can read.

Browsing for inspiration? Drop images, screenshots and links onto a little icon at the edge of your screen. Each project gets its own board, and each board is just a folder.

![The Refboard canvas with three captured pages and a note](docs/canvas.png)

## Install

1. Download the file for your Mac from the [latest release](https://github.com/Clemens865/refboard/releases/latest):
   - **Apple Silicon** (M1 or newer): the file ending in `arm64.dmg`
   - **Intel**: the file ending in `x64.dmg`
2. Open it and drag Refboard into Applications.
3. Open Refboard. macOS will block it the first time, because the app is not notarized by Apple.
4. Go to **System Settings > Privacy & Security**, scroll down and click **Open Anyway**.

Refboard has no Dock icon. Look for the floating icon at the right edge of the screen and the small one in the menu bar. It starts at login; you can turn that off in its menu.

## Use

1. Create a board for your project.
2. Add what you like while you browse.
3. Click **Copy path** and give the path to Claude, for example: "Read the references in this folder and design a landing page in that spirit."

| Shortcut | Action                                                      |
| -------- | ----------------------------------------------------------- |
| `⌃⌥V`    | Add whatever is on the clipboard: image, file, link or text |
| `⌃⌥S`    | Screenshot part of the screen into the board                |
| `⌃⌥L`    | Add the web page in the front browser                       |
| `⌃⌥B`    | Show or hide the canvas                                     |
| `⌘Z`     | Undo a move, note, tidy or deletion on the canvas           |

**The floating icon:** drop things on the tile, click the eye to open the canvas, click the tile for the menu, or drag it to move it.

**Notes:** click a reference and write what you like about it. That tells the AI what to take from it.

## What a board contains

Boards live in `~/Refboard`.

- `BOARD.md`: every reference with its source and your notes. For links it also lists the page's real fonts, sizes, colours, corner radii and spacing.
- `overview.jpg`: the whole canvas, numbered to match `BOARD.md`.
- `001-….png`, `002-…-1.jpg`: the references. A link becomes up to 8 screenshots, top to bottom.
- `board.json`: canvas positions.

## Privacy and permissions

Everything stays on your Mac. There is no account and no tracking. Refboard only goes online to open the links and download the images you add.

macOS asks for two permissions when they are first needed: **Screen Recording** for screenshots, and access to your **browser** to read the address of the page you are on.

## Limits

- Pages behind a login cannot be captured from a link. Use a screenshot instead.
- Heavily animated pages may be caught mid-animation.

## Development

Needs Node 24 or newer.

```sh
npm install
npm start              # run from source
npm test               # unit tests
npm run test:e2e       # drives the real app against a temporary folder
npm run typecheck
npm run lint
npm run install-app    # build and install into /Applications
npm run release        # build the DMGs into release/public
```
