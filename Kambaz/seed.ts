import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { assignments, courses, enrollments, modules, users } from "../database";
import { assignmentDefaults, hashPassword, userDefaults } from "./database";
import { AssignmentModel, CourseModel, EnrollmentModel, ModuleModel, UserModel } from "./models";

const seedOperations = <T extends { _id: string }>(rows: T[]) => rows.map((row) => ({
  updateOne: {
    filter: { _id: row._id },
    update: { $setOnInsert: row },
    upsert: true,
  },
}));

export async function seedDatabase() {
  await Promise.all([UserModel.init(), EnrollmentModel.init()]);
  const metadata = mongoose.connection.collection<{ _id: string }>("seedHistory");
  const marker = { _id: "chapter-6-kambaz-fixtures" };
  if (await metadata.findOne(marker)) return;

  const production = (process.env.SERVER_ENV ?? process.env.NODE_ENV) === "production";
  const userFixtures = users.map(({ password, ...row }) => {
    const seedPassword = production
      ? (row.role === "ADMIN" ? process.env.KAMBAZ_ADMIN_PASSWORD : undefined) || randomBytes(32).toString("hex")
      : password;
    return { ...userDefaults, ...row, passwordHash: hashPassword(seedPassword) };
  });

  await Promise.all([
    CourseModel.bulkWrite(seedOperations(courses)),
    ModuleModel.bulkWrite(seedOperations(modules)),
    AssignmentModel.bulkWrite(seedOperations(assignments.map((row) => ({ ...assignmentDefaults, ...row })))),
    UserModel.bulkWrite(seedOperations(userFixtures)),
    EnrollmentModel.bulkWrite(seedOperations(enrollments)),
  ]);
  await metadata.updateOne(marker, { $setOnInsert: marker }, { upsert: true });
}
