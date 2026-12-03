# Kambaz Express Server

## Run Assignment 6 locally

Use Node.js 22 or later and a running MongoDB instance. Check out `ch6`
in this repository and [webdev-client](https://github.com/hjooshim/webdev-client/tree/ch6).
Run `npm ci` in both repositories. Copy `.env.example` to `.env` in the
server repository, then run `npm run dev` in both. Express defaults to port
4000 and Next.js defaults to port 3000.

The server imports the fixture data into MongoDB at first startup. The
seed marker prevents later restarts from restoring edited or deleted records.
Open [Lab 6](http://localhost:3000/labs/lab6) to check the connection.
Kambaz uses MongoDB for courses, modules, assignments, users, and enrollments.
Browser sessions remain in Express memory. The browser registers regular
accounts through `/api/users/register`. The course API also supports signed-out
CRUD for demo records created through its collection endpoints and
`/api/users/signup`. Existing course data and regular user accounts require
a session for updates and deletes.

Run `npm run typecheck` and `npm test` to verify the server. The tests use
a temporary database on the local MongoDB instance. Set
`TEST_DATABASE_CONNECTION_STRING` to use a different test instance.

## Deploy on Render

Create a separate Node web service for branch `ch6` with build command
`npm ci` and start command `npm start`. Set `SERVER_ENV=production`,
`CLIENT_URL` to the A6 Vercel preview origin, `SERVER_URL` to the Render
origin, `SESSION_SECRET` to a random secret, and `DATABASE_CONNECTION_STRING`
to the Atlas URI with `kambaz` in the path. Render provides `PORT`.
Set `KAMBAZ_ADMIN_PASSWORD` to a private generated password before the first
startup to sign in as the seeded `nick_fury` administrator. Local fixtures
use the course book's demo passwords.

Set `NEXT_PUBLIC_HTTP_SERVER` to the Render origin on the Vercel `ch6`
preview and redeploy. Check `/lab6/status` on the new Render service for
a live MongoDB connection.
