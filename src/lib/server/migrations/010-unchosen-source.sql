-- A tab's audio source is now saved only once the owner chooses one; until
-- then the audio a Guitar Pro file carries plays. Before, every saved tab
-- state got "source": "synth" from the defaults, chosen or not, so those are
-- taken out: such a tab plays its file's audio again, if it has any.
UPDATE tab_states SET state = json_remove(state, '$.source')
WHERE json_extract(state, '$.source') = 'synth';
