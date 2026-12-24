-- AG Learns database (PostgreSQL)
CREATE TABLE players (
  id            SERIAL PRIMARY KEY,
  full_name     VARCHAR(40)  NOT NULL,
  name_key      VARCHAR(40)  NOT NULL UNIQUE,   -- lower-case name: blocks duplicate names
  nickname      VARCHAR(16)  NOT NULL,
  nick_key      VARCHAR(16)  NOT NULL UNIQUE,   -- lower-case nickname: blocks duplicate nicknames
  password_hash TEXT         NOT NULL,          -- bcrypt hash, never the real password
  points        INT          NOT NULL DEFAULT 0 CHECK (points >= 0),
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE sessions (                          -- one row per signed-in device
  token      VARCHAR(64) PRIMARY KEY,
  player_id  INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE progress (                          -- one row per finished lesson
  player_id    INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  course       VARCHAR(8) NOT NULL CHECK (course IN ('os','java','c')),
  item_index   INT NOT NULL CHECK (item_index >= 0),
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, course, item_index)
);

CREATE TABLE quiz_passed (                       -- one row per passed 5-mark quiz
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  course    VARCHAR(8) NOT NULL CHECK (course IN ('os','java','c')),
  block     INT NOT NULL CHECK (block >= 0),
  passed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, course, block)
);

CREATE VIEW leaderboard AS
  SELECT p.nickname, p.points,
         (SELECT count(*) FROM progress g WHERE g.player_id = p.id) AS lessons_done
  FROM players p ORDER BY p.points DESC;

CREATE VIEW active_players AS                    -- seen in the last 15 minutes
  SELECT p.full_name, p.nickname, max(s.last_seen) AS last_seen
  FROM players p JOIN sessions s ON s.player_id = p.id
  WHERE s.last_seen > now() - interval '15 minutes'
  GROUP BY p.id;
