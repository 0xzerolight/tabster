-- Search looks for each word anywhere in a tab's title, artist and album, with
-- both sides reduced to plain letters (db.ts, plain_text), so the index of word
-- beginnings and its triggers go. Names are kept in one form (Unicode's NFC;
-- `nfc` is defined in db.ts): file names from a Mac hold each accent as a
-- character of its own. They look the same as before.

DROP TRIGGER tabs_fts_insert;
DROP TRIGGER tabs_fts_delete;
DROP TRIGGER tabs_fts_update;
DROP TABLE tabs_fts;

UPDATE tabs SET title = nfc(title), artist = nfc(artist), album = nfc(album);
