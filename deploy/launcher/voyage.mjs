#!/usr/bin/env node
// The command `voyage`: opens BrandHub Voyage in a window of its own, from a terminal.
//
//   node voyage.mjs setup https://voyage.brandhub.ma     once per computer: remembers the address, installs the command
//   voyage                                               opens the application; it asks for the password
//   voyage remove                                        takes the command and its browser profile off this computer
//
// Windows, macOS and Linux, with Node 22 or newer. Uses only Node's standard library, needs no administrator right.
//
// It uses the browser already on the computer (Chrome, Edge, Brave or Chromium) with a profile kept for Voyage alone:
// no address bar, nothing in the history of the everyday browser, no extension that could read the pages. Closing the
// window ends that browser, so the next `voyage` starts at the password. What the application keeps for working offline
// is encrypted (apps/web/src/core/offline); this command itself stores the address and nothing else.
// With another browser only (Firefox, Safari) the application opens there as an ordinary page.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const home = os.homedir();
const localAppData = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');

const FOLDER = windows ? path.join(localAppData, 'Voyage') : mac ? path.join(home, 'Library', 'Application Support', 'Voyage') : path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'voyage');
const PROGRAM = path.join(FOLDER, 'voyage.mjs');
const SETTINGS = path.join(FOLDER, 'settings.json');
const PROFILE = path.join(FOLDER, 'browser');
// Folders that a terminal already searches for commands, without any administrator right.
const COMMAND = windows ? path.join(localAppData, 'Microsoft', 'WindowsApps', 'voyage.cmd') : path.join(home, '.local', 'bin', 'voyage');

class Stop extends Error {}

function readAddress(text) {
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Stop(`"${text}" is not an address. Example: https://voyage.brandhub.ma`);
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Stop('The address must start with https:// (the password travels to it).');
  if (url.username || url.password) throw new Stop('Give the address alone, without a name or a password in it.');
  return `${url.origin}/`;
}

function savedAddress() {
  try {
    return readAddress(JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).address);
  } catch {
    throw new Stop('This computer does not know the address yet. Once:\n\n    node voyage.mjs setup https://voyage.brandhub.ma');
  }
}

/** The browsers that can open a site as an application window, in the order they are tried. */
function browserCandidates() {
  if (windows) {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], localAppData].filter(Boolean);
    const inside = ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'Chromium\\Application\\chrome.exe'];
    return inside.flatMap((file) => roots.map((root) => path.join(root, file)));
  }
  if (mac) {
    const names = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'];
    return names.flatMap((name) => ['/Applications', path.join(home, 'Applications')].map((root) => path.join(root, `${name}.app`, 'Contents', 'MacOS', name)));
  }
  const names = ['google-chrome-stable', 'google-chrome', 'microsoft-edge-stable', 'microsoft-edge', 'brave-browser', 'chromium', 'chromium-browser'];
  const folders = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  return names.flatMap((name) => folders.map((folder) => path.join(folder, name)));
}

function findBrowser() {
  const chosen = process.env.VOYAGE_BROWSER;
  if (chosen) {
    if (!fs.existsSync(chosen)) throw new Stop(`VOYAGE_BROWSER names a file that does not exist: ${chosen}`);
    return chosen;
  }
  return browserCandidates().find((file) => fs.existsSync(file)) ?? null;
}

/** Starts a program that goes on by itself: the terminal is free again, and closing it does not close the application. */
function start(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function open() {
  const address = savedAddress();
  const browser = findBrowser();
  if (browser) {
    fs.mkdirSync(PROFILE, { recursive: true, mode: 0o700 });
    await start(browser, [`--app=${address}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions']);
    return;
  }
  console.log('No Chrome, Edge, Brave or Chromium here: opening in the usual browser instead.');
  if (windows) await start('rundll32', ['url.dll,FileProtocolHandler', address]);
  else await start(mac ? 'open' : 'xdg-open', [address]);
}

function onPath(folder) {
  const same = (a) => path.resolve(a) === path.resolve(folder);
  return (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).some(same);
}

function setup(text) {
  if (!text) throw new Stop('Give the address, for example:\n\n    node voyage.mjs setup https://voyage.brandhub.ma');
  const address = readAddress(text);
  if (fs.existsSync(COMMAND) && !fs.readFileSync(COMMAND, 'utf8').includes('voyage.mjs')) throw new Stop(`There is already another command at ${COMMAND}: nothing was changed.`);
  fs.mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
  const self = fileURLToPath(import.meta.url);
  if (path.resolve(self) !== path.resolve(PROGRAM)) fs.copyFileSync(self, PROGRAM);
  fs.writeFileSync(SETTINGS, `${JSON.stringify({ address }, null, 2)}\n`, { mode: 0o600 });
  fs.mkdirSync(path.dirname(COMMAND), { recursive: true });
  // Windows reads such a file line by line while it runs, and `voyage remove` deletes it: the jump to nowhere closes the
  // file first, then runs the rest of the line, whose result the terminal gets. npm's own commands do the same.
  if (windows) fs.writeFileSync(COMMAND, `@goto #_undefined_# 2>NUL || title %COMSPEC% & node "${PROGRAM}" %*\r\n`);
  else fs.writeFileSync(COMMAND, `#!/bin/sh\nexec node '${PROGRAM.replaceAll("'", `'\\''`)}' "$@"\n`, { mode: 0o755 });
  console.log(`Ready: type  voyage  in a terminal to open ${address}`);
  if (!onPath(path.dirname(COMMAND))) {
    console.log(`This terminal does not look in ${path.dirname(COMMAND)} yet. Add this line to ~/.profile (macOS: ~/.zprofile), then open a new terminal:`);
    console.log('\n    export PATH="$HOME/.local/bin:$PATH"');
  }
}

function remove() {
  // The profile first: while its window is open it cannot go (Windows), and the command must stay to try again.
  try {
    fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    throw new Stop('Close the Voyage window first, then type  voyage remove  again.');
  }
  if (fs.existsSync(COMMAND) && fs.readFileSync(COMMAND, 'utf8').includes('voyage.mjs')) fs.rmSync(COMMAND);
  fs.rmSync(FOLDER, { recursive: true, force: true, maxRetries: 3 });
  console.log('The command and its browser profile are gone from this computer. Nothing changed on the server.');
}

try {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Stop(`Node ${process.versions.node} is too old: install Node 22 or newer from nodejs.org`);
  const [command, value] = process.argv.slice(2);
  if (command === undefined) await open();
  else if (command === 'setup') setup(value);
  else if (command === 'remove') remove();
  else throw new Stop('Usage:\n    voyage                    open the application\n    voyage setup <address>    change its address\n    voyage remove             take it off this computer');
} catch (error) {
  console.error(error instanceof Stop ? error.message : `Voyage could not be opened: ${error.message}`);
  process.exitCode = 1;
}
