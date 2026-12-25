-- One open task per ticket on a desk, held by the database so two presses at once can't open two. Changes made by hand don't count.
CREATE UNIQUE INDEX one_open_task ON tasks (desk, about) WHERE state IN ('working', 'paused', 'waiting', 'stopped') AND source <> 'hand';
