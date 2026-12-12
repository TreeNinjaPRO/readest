// @vitest-environment node
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import { checkKoboFolder, sendBooksToKobo } from '@/services/koboUsb';
import { rename } from '@tauri-apps/plugin-fs';

vi.mock('@tauri-apps/plugin-fs', () => ({ rename: vi.fn() }));

const storage = (missing = '', config = '[ApplicationPreferences]\nSideloadedMode=true\n') => ({
  openFile: vi.fn(async () => new File(['SQLite format 3\u0000'], 'KoboReader.sqlite')),
  stats: vi.fn(async (path: string) => {
    if (missing && path.endsWith(missing)) throw new Error('Missing');
    return {
      isDirectory: path.endsWith('/.kobo'),
      isFile: !path.endsWith('/.kobo'),
      size: 256,
      mtime: null,
      atime: null,
      birthtime: null,
    };
  }),
  readFile: vi.fn(async (path: string) => (path.endsWith('/version') ? 'TEST,0,4.42.0' : config)),
});

describe('Kobo USB preflight', () => {
  it('rejects a root missing its Kobo database before reading config', async () => {
    const fs = storage('KoboReader.sqlite');
    expect(await checkKoboFolder(fs, '/KOBOeReader')).toBe('unrecognized');
    expect(fs.readFile).not.toHaveBeenCalled();
  });

  it('requires SideloadedMode specifically in ApplicationPreferences', async () => {
    expect(await checkKoboFolder(storage('', '[Other]\nSideloadedMode=true'), '/KOBOeReader')).toBe(
      'sideload-required',
    );
    expect(await checkKoboFolder(storage(), '/KOBOeReader')).toBe('ready');
  });
});

it('rejects a fake database and closes the file handle', async () => {
  const close = vi.fn(async () => {});
  const fs = {
    ...storage(),
    openFile: vi.fn(async () => Object.assign(new File(['fake'], 'db'), { close })),
  };
  expect(await checkKoboFolder(fs, '/KOBOeReader')).toBe('unrecognized');
  expect(close).toHaveBeenCalledOnce();
});

const book = {
  hash: 'fixture',
  title: 'Fixture',
  format: 'EPUB',
  author: 'Tester',
  createdAt: 0,
  updatedAt: 0,
} satisfies Book;
const transfer = (copiedSize: number) => ({
  resolveNativeBookFilePath: vi.fn(async () => '/library/source.epub'),
  createDir: vi.fn(async () => {}),
  copyFile: vi.fn(async () => {}),
  deleteFile: vi.fn(async () => {}),
  stats: vi.fn(async (path: string) => ({
    isDirectory: false,
    isFile: true,
    size: path.endsWith('.part') ? copiedSize : 64,
    mtime: null,
    atime: null,
    birthtime: null,
  })),
});

it('stages the copy and only renames after verifying its size', async () => {
  vi.mocked(rename).mockClear();
  const app = transfer(64);
  expect(await sendBooksToKobo(app, '/KOBOeReader', [book])).toEqual({ sent: 1, skipped: 0 });
  expect(app.copyFile).toHaveBeenCalledWith(
    '/library/source.epub',
    'None',
    expect.stringMatching(/^\/KOBOeReader\/Readest-.+\/Fixture-1\.epub\.part$/),
    'None',
  );
  expect(rename).toHaveBeenCalledWith(
    expect.stringMatching(/\.part$/),
    expect.stringMatching(/\.epub$/),
  );
  expect(app.deleteFile).not.toHaveBeenCalled();
});

it('never promotes a short copy and only cleans up the partial file', async () => {
  vi.mocked(rename).mockClear();
  const app = transfer(20);
  await expect(sendBooksToKobo(app, '/KOBOeReader', [book])).rejects.toThrow(
    'Incomplete Kobo transfer',
  );
  expect(rename).not.toHaveBeenCalled();
  expect(app.deleteFile).toHaveBeenCalledOnce();
  expect(app.deleteFile).toHaveBeenCalledWith(expect.stringMatching(/\.epub\.part$/), 'None');
});

it('copies a local ebook to a simulated Kobo without changing existing files or SQLite', async () => {
  const fixtures = await fs.mkdtemp(join(tmpdir(), 'readest-kobo-test-'));
  const root = join(fixtures, 'kobo');
  const source = join(fixtures, 'source.epub');
  const dbPath = join(root, '.kobo', 'KoboReader.sqlite');
  try {
    await fs.mkdir(join(root, '.kobo', 'Kobo'), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE content (Title TEXT); INSERT INTO content VALUES ('Existing');");
    db.close();
    const before = await fs.readFile(dbPath);
    const oldBook = join(root, 'existing.epub');
    await fs.writeFile(oldBook, 'existing book');
    await fs.writeFile(source, 'local fixture bytes');
    await fs.writeFile(join(root, '.kobo', 'version'), 'TEST,0,4.42.0');
    await fs.writeFile(
      join(root, '.kobo', 'Kobo', 'Kobo eReader.conf'),
      '[ApplicationPreferences]\nSideloadedMode=true\n',
    );
    const app = {
      async stats(path: string) {
        const f = await fs.stat(path);
        return {
          isDirectory: f.isDirectory(),
          isFile: f.isFile(),
          size: f.size,
          mtime: f.mtime,
          atime: f.atime,
          birthtime: f.birthtime,
        };
      },
      readFile: (path: string) => fs.readFile(path, 'utf8'),
      async openFile(path: string) {
        return new File([new Uint8Array(await fs.readFile(path))], 'sqlite');
      },
      resolveNativeBookFilePath: async () => source,
      createDir: async (path: string) => {
        await fs.mkdir(path);
      },
      copyFile: async (from: string, _fromBase: string, to: string) => {
        await fs.copyFile(from, to);
      },
      deleteFile: async (path: string) => {
        await fs.unlink(path);
      },
    };
    vi.mocked(rename).mockImplementationOnce(async (from, to) =>
      fs.rename(String(from), String(to)),
    );
    expect(await checkKoboFolder(app, root)).toBe('ready');
    expect(await sendBooksToKobo(app, root, [book])).toEqual({ sent: 1, skipped: 0 });
    const output = (await fs.readdir(root)).find((name) => name.startsWith('Readest-'));
    expect(output).toBeDefined();
    expect(await fs.readdir(join(root, output!))).toEqual(['Fixture-1.epub']);
    expect(await fs.readFile(join(root, output!, 'Fixture-1.epub'), 'utf8')).toBe(
      'local fixture bytes',
    );
    expect(await fs.readFile(oldBook, 'utf8')).toBe('existing book');
    expect(await fs.readFile(dbPath)).toEqual(before);
  } finally {
    await fs.rm(fixtures, { recursive: true, force: true });
  }
});
