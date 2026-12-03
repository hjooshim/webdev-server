import { model, Schema } from "mongoose";
import { assignmentDefaults, courseDefaults, userDefaults } from "./database";

const id = { type: String, required: true } as const;
const options = {
  versionKey: false,
  toJSON: {
    transform(_doc: unknown, result: Record<string, unknown>) {
      delete result.guestEditable;
      return result;
    },
  },
} as const;
const guestEditable = { type: Boolean, default: false, select: false } as const;
const userRoles: string[] = ["STUDENT", "TA", "FACULTY", "ADMIN", "USER"];


const userSchema = new Schema({
  _id: id,
  guestEditable,
  username: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true, select: false },
  firstName: { type: String, default: userDefaults.firstName },
  lastName: { type: String, default: userDefaults.lastName },
  email: { type: String, default: userDefaults.email },
  role: { type: String, default: userDefaults.role, enum: userRoles },
  loginId: { type: String, default: userDefaults.loginId },
  section: { type: String, default: userDefaults.section },
  lastActivity: { type: String, default: userDefaults.lastActivity },
  totalActivity: { type: String, default: userDefaults.totalActivity },
  dob: { type: String, default: userDefaults.dob },
}, options);

const courseSchema = new Schema({
  _id: id,
  guestEditable,
  name: { type: String, required: true },
  number: { type: String, default: courseDefaults.number },
  description: { type: String, default: courseDefaults.description },
  startDate: { type: String, default: courseDefaults.startDate },
  endDate: { type: String, default: courseDefaults.endDate },
  department: { type: String, default: courseDefaults.department },
  credits: { type: Number, default: courseDefaults.credits },
  image: { type: String, default: courseDefaults.image },
  term: { type: String, default: courseDefaults.term },
}, options);

const lessonSchema = new Schema({
  _id: id,
  name: String,
  description: String,
  module: String,
}, options);

const courseReference = { type: String, required: true, ref: "Course", index: true } as const;

const moduleSchema = new Schema({
  _id: id,
  guestEditable,
  course: courseReference,
  name: { type: String, required: true },
  description: { type: String, default: "" },
  lessons: [lessonSchema],
}, options);

const assignmentSchema = new Schema({
  _id: id,
  guestEditable,
  course: courseReference,
  title: { type: String, required: true },
  description: { type: String, default: assignmentDefaults.description },
  points: { type: Number, default: assignmentDefaults.points },
  due: { type: String, default: assignmentDefaults.due },
  available: { type: String, default: assignmentDefaults.available },
  until: { type: String, default: assignmentDefaults.until },
  group: { type: String, default: assignmentDefaults.group },
  displayGrade: { type: String, default: assignmentDefaults.displayGrade },
  submissionType: { type: String, default: assignmentDefaults.submissionType },
  entryOptions: { type: [String], default: assignmentDefaults.entryOptions },
  assignTo: { type: String, default: assignmentDefaults.assignTo },
  notes: { type: String, default: assignmentDefaults.notes },
}, options);

const enrollmentSchema = new Schema({
  _id: id,
  user: { type: String, required: true, ref: "User" },
  course: courseReference,
}, options);

enrollmentSchema.index({ user: 1, course: 1 }, { unique: true });

export const UserModel = model("User", userSchema, "users");
export const CourseModel = model("Course", courseSchema, "courses");
export const ModuleModel = model("Module", moduleSchema, "modules");
export const AssignmentModel = model("Assignment", assignmentSchema, "assignments");
export const EnrollmentModel = model("Enrollment", enrollmentSchema, "enrollments");
