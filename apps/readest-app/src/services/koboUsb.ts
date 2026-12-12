import { rename } from '@tauri-apps/plugin-fs';
import type { ClosableFile } from '@/utils/file';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { makeSafeFilename } from '@/utils/misc';
import { joinScannedPath } from '@/utils/path';

const configPath = '.kobo/Kobo/Kobo eReader.conf';
type KoboStorage = Pick<AppService, 'stats' | 'readFile' | 'openFile'>;
type KoboStatus = 'unrecognized' | 'sideload-required' | 'ready';

// Match KoboTouch's device markers without opening the reader's database for writes.
export async function checkKoboFolder(app: KoboStorage, root: string): Promise<KoboStatus> {
  const path = (name: string) => joinScannedPath(root, name);
  try {
    if (!(await app.stats(path('.kobo'), 'None')).isDirectory) return 'unrecognized';
    for (const name of ['.kobo/version', '.kobo/KoboReader.sqlite', configPath]) {
      if (!(await app.stats(path(name), 'None')).isFile) return 'unrecognized';
    }
    const version = await app.readFile(path('.kobo/version'), 'None', 'text');
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/.test(version.split(',')[2] ?? '')) {
      return 'unrecognized';
    }
    const database = await app.openFile(path('.kobo/KoboReader.sqlite'), 'None');
    try {
      if ((await database.slice(0, 16).text()) !== 'SQLite format 3\u0000') return 'unrecognized';
    } finally {
      await (database as ClosableFile).close?.();
    }
    const config = await app.readFile(path(configPath), 'None', 'text');
    if (typeof config !== 'string') return 'unrecognized';
    let section = '';
    let sideload = false;
    for (const raw of config.split(/\r?\n/)) {
      const line = raw.trim();
      const heading = /^\[([^\]]+)\]$/.exec(line)?.[1];
      if (heading) section = heading;
      const setting = /^SideloadedMode\s*=\s*(.*)$/.exec(line);
      if (section === 'ApplicationPreferences' && setting) sideload = setting[1] === 'true';
    }
    return sideload ? 'ready' : 'sideload-required';
  } catch {
    return 'unrecognized';
  }
}

export async function sendBooksToKobo(
  app: Pick<
    AppService,
    'resolveNativeBookFilePath' | 'createDir' | 'copyFile' | 'stats' | 'deleteFile'
  >,
  root: string,
  books: Book[],
) {
  const output = joinScannedPath(root, 'Readest-' + crypto.randomUUID());
  let sent = 0;
  let skipped = 0;
  for (const book of books) {
    if (book.deletedAt || (book.format !== 'EPUB' && book.format !== 'PDF')) continue;
    const source = await app.resolveNativeBookFilePath(book);
    const file = source ? await app.stats(source, 'None').catch(() => undefined) : undefined;
    if (!source || !file?.isFile || file.size === 0) {
      skipped++;
      continue;
    }
    if (sent === 0) await app.createDir(output, 'None');
    const title = makeSafeFilename(book.title).slice(0, 60) || 'Book';
    const target = joinScannedPath(
      output,
      title + '-' + (sent + 1) + '.' + book.format.toLowerCase(),
    );
    // A disconnected device may retain a .part file, but Nickel must never see it
    // as a finished ebook. Neither the source nor the Kobo database is touched.
    const partial = target + '.part';
    try {
      await app.copyFile(source, 'None', partial, 'None');
      if ((await app.stats(partial, 'None')).size !== file.size) {
        throw new Error('Incomplete Kobo transfer');
      }
      await rename(partial, target);
    } catch (error) {
      await app.deleteFile(partial, 'None').catch(() => {});
      throw error;
    }
    sent++;
  }
  return { sent, skipped };
}
