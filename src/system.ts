import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export const run = promisify(execFile);

/** Height divided by width, read with the macOS image tool. Null if it is not a bitmap. */
export const imageRatio = async (file: string): Promise<number | null> => {
  try {
    const { stdout } = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
    const w = Number(/pixelWidth: (\d+)/.exec(stdout)?.[1]);
    const h = Number(/pixelHeight: (\d+)/.exec(stdout)?.[1]);
    return w > 0 && h > 0 ? h / w : null;
  } catch {
    return null;
  }
};

export const toPng = async (from: string, to: string): Promise<void> => {
  await run('/usr/bin/sips', ['-s', 'format', 'png', from, '--out', to]);
};

/** Quick Look preview, for videos, PDFs, SVGs and anything else macOS can render. */
export const quickLook = async (from: string, to: string): Promise<boolean> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'refboard-'));
  try {
    await run('/usr/bin/qlmanage', ['-t', '-s', '1600', '-o', dir, from], { timeout: 20_000 });
    const [made] = await fs.readdir(dir);
    if (!made) return false;
    await fs.copyFile(path.join(dir, made), to);
    return true;
  } catch {
    return false;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
};

const BROWSERS: Record<string, string> = {
  'com.apple.Safari': 'URL of front document',
  'com.google.Chrome': 'URL of active tab of front window',
  'com.brave.Browser': 'URL of active tab of front window',
  'com.microsoft.edgemac': 'URL of active tab of front window',
  'com.vivaldi.Vivaldi': 'URL of active tab of front window',
  'company.thebrowser.Browser': 'URL of active tab of front window',
  'company.thebrowser.dia': 'URL of active tab of front window',
};

export type FrontPage = { url: string } | { error: 'not-a-browser' | 'no-access' };

/** Address of the page in the frontmost browser. macOS asks for permission once per browser. */
export const frontPage = async (): Promise<FrontPage> => {
  try {
    const { stdout: asn } = await run('/usr/bin/lsappinfo', ['front']);
    const { stdout } = await run('/usr/bin/lsappinfo', ['info', '-only', 'bundleid', asn.trim()]);
    const id = /="([^"]+)"/.exec(stdout)?.[1] ?? '';
    const query = BROWSERS[id];
    if (!query) return { error: 'not-a-browser' };
    const script = `tell application id "${id}" to get ${query}`;
    const { stdout: url } = await run('/usr/bin/osascript', ['-e', script], { timeout: 60_000 });
    return /^https?:/.test(url) ? { url: url.trim() } : { error: 'not-a-browser' };
  } catch {
    return { error: 'no-access' };
  }
};
