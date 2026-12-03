import { randomUUID } from "node:crypto";
import type { assignmentDefaults, courseDefaults, User } from "./database";
import { AssignmentModel, CourseModel, EnrollmentModel, ModuleModel, UserModel } from "./models";

const updated = { returnDocument: "after", runValidators: true } as const;
const directoryFields = "_id username firstName lastName role loginId section lastActivity totalActivity";
const profileFields = `${directoryFields} email dob`;
const writeFilter = (_id: string, guest: boolean) => guest ? { _id, guestEditable: true } : { _id };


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
  isGuest: (id: string) => UserModel.exists({ _id: id, guestEditable: true }),
  create: (user: User, guestEditable = false) => UserModel.create({ ...user, guestEditable }),
  update(id: string, changes: Partial<Omit<User, "_id">>, guest = false) {
    const keepProtected = changes.role && changes.role !== "STUDENT";
    const fields = keepProtected ? { ...changes, guestEditable: false } : changes;
    return UserModel.findOneAndUpdate(writeFilter(id, guest), { $set: fields }, updated)
      .select(guest ? directoryFields : profileFields)
      .lean();
  },
  remove: (id: string, guest = false) => UserModel.deleteOne(writeFilter(id, guest)),
};

export const courses = {
  findAll: () => CourseModel.find().lean(),
  isGuest: (id: string) => CourseModel.exists({ _id: id, guestEditable: true }),
  findById: (id: string) => CourseModel.findById(id).lean(),
  findByIds: (ids: string[]) => CourseModel.find({ _id: { $in: ids } }).lean(),
  create: (fields: CourseFields, guestEditable: boolean) =>
    CourseModel.create({ ...fields, guestEditable, _id: randomUUID() }),
  update: (id: string, changes: CourseFields, guest: boolean) =>
    CourseModel.findOneAndUpdate(writeFilter(id, guest), { $set: changes }, updated).lean(),
  remove: (id: string, guest = false) => CourseModel.deleteOne(writeFilter(id, guest)),
};

export const modules = {
  findForCourse: (course: string) => ModuleModel.find({ course }).lean(),
  create: (course: string, fields: ModuleFields, guestEditable: boolean) =>
    ModuleModel.create({ ...fields, course, guestEditable, _id: randomUUID() }),
  update: (id: string, changes: ModuleFields, guest: boolean) =>
    ModuleModel.findOneAndUpdate(writeFilter(id, guest), { $set: changes }, updated).lean(),
  remove: (id: string, guest = false) => ModuleModel.deleteOne(writeFilter(id, guest)),
  removeForCourse: (course: string) => ModuleModel.deleteMany({ course }),
};

export const assignments = {
  findForCourse: (course: string) => AssignmentModel.find({ course }).lean(),
  create: (course: string, fields: AssignmentFields, guestEditable: boolean) =>
    AssignmentModel.create({ ...fields, course, guestEditable, _id: randomUUID() }),
  update: (id: string, changes: AssignmentFields, guest: boolean) =>
    AssignmentModel.findOneAndUpdate(writeFilter(id, guest), { $set: changes }, updated).lean(),
  remove: (id: string, guest = false) => AssignmentModel.deleteOne(writeFilter(id, guest)),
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
