import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import session from "express-session";
import { randomBytes } from "node:crypto";
import labRoutes from "./Lab5/routes";
import lab6Routes from "./Lab6/routes";
import kambazRoutes from "./Kambaz/routes";

declare module "express-session" {
  interface SessionData {
    userId?: string;
  }
}

export function createApp() {
  const app = express();
  const production = (process.env.SERVER_ENV ?? process.env.NODE_ENV) === "production";
  const clientOrigin = process.env.CLIENT_URL ?? "http://localhost:3000";
  const secret = process.env.SESSION_SECRET;
  if (production && !secret) throw new Error("SESSION_SECRET is required in production.");

  app.disable("x-powered-by");
  if (production) app.set("trust proxy", 1);
  app.use(express.json({ limit: "128kb" }));
  app.get("/", (_req, res) => res.send("Welcome to Full Stack Development!"));
  app.get("/hello", (_req, res) => res.send("Life is good!"));
  app.use("/lab5", cors(), labRoutes());
  app.use("/lab6", cors(), (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  }, lab6Routes());
  app.use(
    "/api",
    cors({ origin: clientOrigin, credentials: true }),
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    session({
      name: "kambaz.sid",
      secret: secret ?? randomBytes(32).toString("hex"),
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: production,
        maxAge: 24 * 60 * 60 * 1000,
      },
    }),
    kambazRoutes(),
  );
  app.use((_req, res) => res.status(404).json({ error: "Route not found." }));
  const reportError: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = error.status === 400 || error.status === 413 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? "Server error." : "Invalid request body." });
  };
  app.use(reportError);
  return app;
}
