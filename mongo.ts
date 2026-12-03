import mongoose from "mongoose";
import { seedDatabase } from "./Kambaz/seed";
import { seedPazzaDemo } from "./Pazza/demo";

export async function connectDatabase() {
  const configuredUri = process.env.DATABASE_CONNECTION_STRING?.trim();
  const production = (process.env.SERVER_ENV ?? process.env.NODE_ENV) === "production";
  if (production && !configuredUri) {
    throw new Error("DATABASE_CONNECTION_STRING is required in production.");
  }
  await mongoose.connect(configuredUri || "mongodb://127.0.0.1:27017/kambaz", {
    serverSelectionTimeoutMS: 10_000,
  });
  await seedDatabase();
  await seedPazzaDemo();
}
