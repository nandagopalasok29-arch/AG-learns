# AG Learns (Node.js + PostgreSQL)

Players sign up in the app and every account, score and finished lesson is saved in your PostgreSQL database.

## 1. Install (once)
- Node.js 18 or newer: https://nodejs.org
- PostgreSQL 14 or newer: https://www.postgresql.org/download (pgAdmin is included with the Windows installer)

## 2. Create the database
Open pgAdmin (or a terminal) and run:

    psql -U postgres -c "CREATE DATABASE aglearns"
    psql -U postgres -d aglearns -f schema.sql

(In pgAdmin: create a database called `aglearns`, open Query Tool, paste the contents of `schema.sql`, press Run.)

## 3. Start the app
    npm install
    set DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/aglearns     (Windows)
    export DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/aglearns  (Mac/Linux)
    set ADMIN_KEY=choose-a-secret                                                  (optional)
    npm start

Open http://localhost:3000 and sign up. Players on the same Wi-Fi can open http://YOUR_COMPUTER_IP:3000.

## 4. See who signed up
- In PostgreSQL (pgAdmin > aglearns > Schemas > public > Tables, right click > View/Edit Data), or in psql:

      SELECT id, full_name, nickname, points, created_at FROM players ORDER BY points DESC;
      SELECT * FROM leaderboard;
      SELECT * FROM active_players;            -- seen in the last 15 minutes
      SELECT course, count(*) FROM progress GROUP BY course;
      SELECT p.nickname, g.course, g.item_index, g.completed_at
        FROM progress g JOIN players p ON p.id = g.player_id ORDER BY g.completed_at DESC;

- In the browser: http://localhost:3000/admin?key=YOUR_ADMIN_KEY (default key `admin123`, change it).

## Tables
| Table | Purpose |
|---|---|
| players | name, nickname, bcrypt password hash, points. UNIQUE name_key and nick_key stop duplicate names and nicknames |
| sessions | one row per signed-in device; last_seen shows who is active |
| progress | one row per finished lesson (player, course, lesson number) |
| quiz_passed | one row per passed 5-mark quiz |
| leaderboard, active_players | views for quick reports |

## Notes
- Passwords are stored as bcrypt hashes, never as plain text.
- Points and progress come from the browser, so a determined player could fake them. For marks, move the scoring checks to the server.
- Use HTTPS if you put this on the internet.
