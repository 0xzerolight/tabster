-- `tracks` has the instrument each track of a file names, but a change on the
-- first beat may make the track start with another one. Only the file tells, so
-- the server reads every tab's file again after its start (see 017).

INSERT OR IGNORE INTO tracks_to_read (tab_id) SELECT id FROM tabs;
