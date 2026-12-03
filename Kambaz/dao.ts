import { randomUUID } from "node:crypto";
import type { assignmentDefaults, courseDefaults, User } from "./database";
import { AssignmentModel, CourseModel, EnrollmentModel, ModuleModel, UserModel } from "./models";

const updated = { returnDocument: "after", runValidators: true } as const;
const directoryFields = "_id username firstName lastName role loginId section lastActivity totalActivity";
const profileFields = `${directoryFields} email dob`;

type UserFilters = { role?: string; name?: string };
type CourseFields = Partial<typeof courseDefaults>;
type ModuleFields = { name?: string; description?: string };
type AssignmentFields = Partial<typeof assignmentDefaults>;

export const users = {
  findAll({ role, name }: UserFilters, includeDetails: boolean) {
    const partialName = name && new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const query = UserModel.find({
      ...(role && { role }),
      ...(partialName && { $or: [{ firstName: partialName }, { lastName: partialName }] }),
    });
    return query.select(includeDetails ? profileFields : directoryFields).lean();
  },
  findById(id: string, includeDetails = true) {
    return UserModel.findById(id).select(includeDetails ? profileFields : directoryFields).lean();
  },
  findByUsername(username: string) {
    return UserModel.findOne({ username }).select(`${profileFields} passwordHash`).lean();
  },
  findByIds(ids: string[], includeDetails: boolean) {
    return UserModel.find({ _id: { $in: ids } })
      .select(includeDetails ? profileFields : directoryFields)
      .lean();
  },
  create: (user: User) => UserModel.create(user),
  update: (id: string, changes: Partial<Omit<User, "_id">>) =>
    UserModel.findByIdAndUpdate(id, { $set: changes }, updated).select(profileFields).lean(),
  remove: (id: string) => UserModel.deleteOne({ _id: id }),
};

export const courses = {
  findAll: () => CourseModel.find().lean(),
  findById: (id: string) => CourseModel.findById(id).lean(),
  findByIds: (ids: string[]) => CourseModel.find({ _id: { $in: ids } }).lean(),
  create: (fields: CourseFields) => CourseModel.create({ ...fields, _id: randomUUID() }),
  update: (id: string, changes: CourseFields) =>
    CourseModel.findByIdAndUpdate(id, { $set: changes }, updated).lean(),
  remove: (id: string) => CourseModel.deleteOne({ _id: id }),
};

export const modules = {
  findForCourse: (course: string) => ModuleModel.find({ course }).lean(),
  create: (course: string, fields: ModuleFields) =>
    ModuleModel.create({ ...fields, course, _id: randomUUID() }),
  update: (id: string, changes: ModuleFields) =>
    ModuleModel.findByIdAndUpdate(id, { $set: changes }, updated).lean(),
  remove: (id: string) => ModuleModel.deleteOne({ _id: id }),
  removeForCourse: (course: string) => ModuleModel.deleteMany({ course }),
};

export const assignments = {
  findForCourse: (course: string) => AssignmentModel.find({ course }).lean(),
  create: (course: string, fields: AssignmentFields) =>
    AssignmentModel.create({ ...fields, course, _id: randomUUID() }),
  update: (id: string, changes: AssignmentFields) =>
    AssignmentModel.findByIdAndUpdate(id, { $set: changes }, updated).lean(),
  remove: (id: string) => AssignmentModel.deleteOne({ _id: id }),
  removeForCourse: (course: string) => AssignmentModel.deleteMany({ course }),
};

export const enrollments = {
  findForCourse: (course: string) => EnrollmentModel.find({ course }).lean(),
  findForUser: (user: string) => EnrollmentModel.find({ user }).lean(),
  add: (user: string, course: string) => EnrollmentModel.findOneAndUpdate(
    { user, course },
    { $setOnInsert: { _id: randomUUID() } },
    { upsert: true, returnDocument: "after" },
  ).lean(),
  remove: (user: string, course: string) => EnrollmentModel.deleteOne({ user, course }),
  removeForCourse: (course: string) => EnrollmentModel.deleteMany({ course }),
  removeForUser: (user: string) => EnrollmentModel.deleteMany({ user }),
};
