# Kambaz Pazza API

Express and MongoDB serve Pazza under `/api/courses/:courseId/pazza`.

[Live API status](https://webdev-server-pazza-hjooshim.onrender.com/lab6/status) · [Client and demo accounts](https://github.com/hjooshim/webdev-client/tree/hyunjoo-final-project#try-pazza) · [Homework 6 setup](https://github.com/hjooshim/webdev-server/tree/ch6#readme)

## Run locally

- Use Node.js 22 or later and start MongoDB.
- Run `cp .env.example .env`.
- In `.env`, set `DATABASE_CONNECTION_STRING=mongodb://127.0.0.1:27017/pazza_demo` and `PAZZA_DEMO=true`.
- Run `npm ci`, then `npm run dev`.
- Open the [MongoDB status endpoint](http://localhost:4000/lab6/status). Expect `"mongo": true`.

## Deploy

- In Render, create a Node web service from `hyunjoo-final-project`.
- Set the build command to `npm ci` and the start command to `npm start`.
- Set these variables in Render.
  - `SERVER_ENV=production`
  - `CLIENT_URL` to the Vercel preview origin
  - `SERVER_URL` to the Render service origin
  - `SESSION_SECRET` to a new random secret
  - `DATABASE_CONNECTION_STRING` to the Atlas URI for a dedicated demo database
  - `PAZZA_DEMO=true`
- In Vercel, set `NEXT_PUBLIC_HTTP_SERVER` to the Render origin for `hyunjoo-final-project` and redeploy.
- Check `/lab6/status` on Render and sign in on the preview.

## Checks

- Run `npm run typecheck` and `npm test`.
- Set `TEST_DATABASE_CONNECTION_STRING` if tests use another MongoDB instance.
