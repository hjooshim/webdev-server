import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { assignments, courses, enrollments, modules, users } from "../database";

export const assignmentDefaults = {
  title: "",
  description: "",
  points: 100,
  due: "",
  available: "",
  until: "",
  group: "ASSIGNMENTS",
  displayGrade: "PERCENTAGE",
  submissionType: "ONLINE",
  entryOptions: ["WEBSITE_URL"],
  assignTo: "Everyone",
  notes: "",
};

export const courseDefaults = {
  name: "",
  number: "",
  description: "",
  startDate: "",
  endDate: "",
  department: "",
  credits: 3,
  image: "/images/reactjs.jpg",
  term: "",
};

export const userDefaults = {
  username: "",
  firstName: "",
  lastName: "",
  email: "",
  role: "STUDENT",
  loginId: "",
  section: "",
  lastActivity: "",
  totalActivity: "",
  dob: "",
};

export type User = typeof userDefaults & { _id: string; passwordHash: string };
export type Enrollment = (typeof enrollments)[number];

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

export function passwordMatches(password: string, passwordHash: string) {
  const [salt, hash] = passwordHash.split(":");
  return timingSafeEqual(Buffer.from(hash, "hex"), scryptSync(password, salt, 32));
}

export function publicUser({ passwordHash: _passwordHash, ...user }: User) {
  return user;
}

export function createDatabase() {
  return {
    courses: structuredClone(courses),
    modules: structuredClone(modules),
    assignments: assignments.map((row) => ({ ...assignmentDefaults, ...row })),
    enrollments: structuredClone(enrollments),
    users: users.map(({ password, ...row }) => ({
      ...userDefaults,
      ...row,
      passwordHash: hashPassword(password),
    })),
  };
}
