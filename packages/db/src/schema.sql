CREATE TABLE IF NOT EXISTS rooms (
  id text PRIMARY KEY,
  state jsonb NOT NULL,
  due_at bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS room_deadlines ON rooms (due_at) WHERE due_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS commands (
  room text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  actor text NOT NULL,
  id text NOT NULL,
  request jsonb NOT NULL,
  error text,
  version bigint NOT NULL,
  PRIMARY KEY (room, actor, id)
);

CREATE TABLE IF NOT EXISTS rounds (
  room text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  number integer NOT NULL,
  report jsonb NOT NULL,
  PRIMARY KEY (room, number)
);

CREATE TABLE IF NOT EXISTS score_logs (
  room text NOT NULL,
  number integer NOT NULL,
  player text NOT NULL,
  delta integer NOT NULL,
  total integer NOT NULL,
  PRIMARY KEY (room, number, player),
  FOREIGN KEY (room, number) REFERENCES rounds(room, number) ON DELETE CASCADE
);
