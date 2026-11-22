# Kambaz Express Server

The A5 client is in [webdev-client](https://github.com/hjooshim/webdev-client/tree/a5).
Use Node.js 22 or later. Check out both repositories side by side, then run `npm ci` and
`npm run dev` in each. Express defaults to port 4000 and Next.js defaults to port 3000.

Run `npm run typecheck` and `npm test` to verify the server.

For Render, deploy branch `a5` as a Node web service. Use `npm ci` for the build
command and `npm start` for the start command. Set `SERVER_ENV=production`,
`CLIENT_URL` to the public Vercel preview origin, and `SESSION_SECRET` to a
random secret. Render provides `PORT`. Set `NEXT_PUBLIC_HTTP_SERVER` to the
public Render origin on the Vercel A5 preview and redeploy.

The A5 data and sessions live in server memory and reset when the server restarts.
The client proxies Kambaz requests through Next.js so browser session cookies
stay on the client origin. Lab 5 links and axios demos call Express directly.
