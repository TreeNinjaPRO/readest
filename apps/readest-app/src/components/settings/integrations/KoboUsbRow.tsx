import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { AppService } from '@/types/system';
import { useLibraryStore } from '@/store/libraryStore';
import { requestStoragePermission } from '@/utils/permission';
import { checkKoboFolder, sendBooksToKobo } from '@/services/koboUsb';
import { BoxedList, SettingsRow } from '../primitives';

export default function KoboUsbRow({ app }: { app: AppService }) {
  const _ = useTranslation();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const send = async () => {
    setBusy(true);
    setStatus('');
    try {
      if (app.isAndroidApp && !(await requestStoragePermission())) {
        setStatus(_('All Files Access is required to send books over USB.'));
        return;
      }
      const root = await app.selectDirectory('write');
      if (!root) return;
      const check = await checkKoboFolder(app, root);
      if (check === 'unrecognized') {
        setStatus(_('The folder is not recognized as a Kobo folder.'));
        return;
      }
      if (check === 'sideload-required') {
        setStatus(_('Enable Sideloaded Mode on your Kobo before sending books.'));
        return;
      }
      const { library, libraryLoaded } = useLibraryStore.getState();
      const books = libraryLoaded ? library : await app.loadLibraryBooks();
      if (!(await app.ask(_('Send locally available EPUB and PDF files to this Kobo?')))) return;
      if ((await checkKoboFolder(app, root)) !== 'ready') {
        setStatus(_('The selected Kobo is no longer ready. Reconnect it and try again.'));
        return;
      }
      setStatus(_('Importing to Kobo...'));
      const { sent, skipped } = await sendBooksToKobo(app, root, books);
      setStatus(
        sent > 0
          ? _('Import success! {{sent}} files copied; {{skipped}} unavailable.', { sent, skipped })
          : _('No local EPUB or PDF files were available to send.'),
      );
    } catch {
      setStatus(_('Something went wrong with the import.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BoxedList>
      <SettingsRow label={_('Send to Kobo over USB')} asLabel={false}>
        <button
          type='button'
          className='btn btn-ghost btn-sm eink-bordered'
          disabled={busy}
          onClick={send}
        >
          {_('Choose Folder')}
        </button>
      </SettingsRow>
      <p className='text-base-content/65 px-4 pb-3 text-sm' role='status'>
        {status || _('Experimental feature. Sends local books to Kobo without deleting files.')}
      </p>
    </BoxedList>
  );
}
