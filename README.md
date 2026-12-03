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

## Pazza final project

Check out `hyunjoo-final-project` in this repository and the
[Next.js client](https://github.com/hjooshim/webdev-client/tree/hyunjoo-final-project).
Run the local setup above with a separate MongoDB database such as `pazza_demo`.
Set `PAZZA_DEMO=true` to load the demo accounts and courses listed in the
[client README](https://github.com/hjooshim/webdev-client/tree/hyunjoo-final-project#try-pazza).
The seed runs once per database. Use a dedicated demo database when enabling it.

The API is under `/api/courses/:courseId/pazza`. The board returns the current
user's visible summaries and counts. Opening a post records one view per user.
Posts hold answers and follow-ups together, and the API checks enrollment and
audience before reading or modifying a post. The instructor-only folder routes
use stable folder IDs, so a rename does not break post associations.

### Deploy Pazza

Create a Node web service for `hyunjoo-final-project` with `npm ci` as the build command
and `npm start` as the start command. Set the following on the API service.

| Variable | Value |
| --- | --- |
| `SERVER_ENV` | `production` |
| `CLIENT_URL` | Public Next.js origin |
| `SERVER_URL` | Public Express origin |
| `SESSION_SECRET` | Random secret for this service |
| `DATABASE_CONNECTION_STRING` | Atlas URI for a dedicated Pazza database |
| `PAZZA_DEMO` | `true` for the demo deployment |

Set `NEXT_PUBLIC_HTTP_SERVER` on the Next.js deployment to the Express HTTPS
origin before building. Verify the API at `/lab6/status` and sign in at the
deployed client. Render assigns `PORT` automatically.
