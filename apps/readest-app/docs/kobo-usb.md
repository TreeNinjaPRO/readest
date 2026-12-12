# Send to Kobo over USB

1. Connect the Kobo and choose **Connect** on the reader. Open **Settings → Integrations → Send to Kobo over USB** and select the mounted Kobo root. Android must expose it as a folder readable by the file picker and grant All Files Access when prompted.
2. Readest checks the KoboTouch-style markers: `.kobo/version`, the SQLite signature of `.kobo/KoboReader.sqlite`, and the reader configuration. This integration requires Sideloaded Mode to be enabled before transfer. It does not change Kobo settings.
3. Confirm the transfer. Readest copies locally accessible EPUB/PDF files into a newly named `Readest-…` folder, preserving their embedded metadata, including metadata already embedded by Calibre. It verifies the copy size before giving the file its ebook extension. Eject safely so the Kobo can index the new files.

Transfer does not change existing books, the reader database, reading progress, or account configuration. Source formats are not converted, and Readest-only metadata is not injected. A failed transfer can leave already completed files in the new folder; retrying starts a new folder. Readest's KOReader progress integration is separate.

References: [KoboTouch driver](https://github.com/kovidgoyal/calibre/blob/master/src/calibre/devices/kobo/driver.py) and [Kobo USB sideloading](https://help.kobo.com/hc/en-us/articles/360024775093-Add-non-protected-PDF-and-ePub-files-to-your-Kobo-eReader-using-your-computer).
