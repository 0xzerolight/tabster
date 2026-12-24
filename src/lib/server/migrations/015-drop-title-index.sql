-- No query reads this index: names sort by their plain letters
-- (db.ts, plain_text), and nothing looks a tab up by its title.

DROP INDEX tabs_by_title;
