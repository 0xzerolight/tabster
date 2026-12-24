-- Each track keeps its tuning's name and notes as they were when its file was
-- read. The names have changed since (a five-string bass with a high C was
-- "A Standard", it is "E Standard"), and so has the spelling (Drop C# has C#
-- and G#, not Db and Ab), so the Tuning filter disagreed with the player. Both
-- are worked out again from the notes, with functions db.ts defines.

UPDATE tracks SET tuning = respell_tuning(tuning), tuning_name = name_tuning(tuning)
WHERE tuning != '';
