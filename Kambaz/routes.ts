import { randomUUID } from "node:crypto";
import { Router, type ErrorRequestHandler, type Request, type Response } from "express";
import {
  assignmentDefaults,
  courseDefaults,
  hashPassword,
  passwordMatches,
  publicUser,
  userDefaults,
  type User,
} from "./database";
import { assignments, courses, enrollments, modules, users } from "./dao";
import { Error as MongooseError, mongo } from "mongoose";

import { ApiError } from "./apiError";
import pazzaRoutes, { hasPazzaData, removePazzaForCourse } from "../Pazza/routes";
import { isPazzaDemoCourse } from "../Pazza/demo";

function requireFound<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new ApiError(404, `${label} not found.`);
  return value;
}

function requireText(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ApiError(400, `${label} is required.`);
  }
  return value.trim();
}

function updateFields<T extends object>(defaults: T, body: unknown): Partial<T> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const fields = body as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(defaults).flatMap(([key, fallback]) => {
      const value = fields[key];
      if (Array.isArray(fallback)) {
        return Array.isArray(value) && value.every((item) => typeof item === "string")
          ? [[key, value]]
          : [];
      }
      return typeof value === typeof fallback ? [[key, value]] : [];
    }),
  ) as Partial<T>;
}

function startSession(req: Request, user: { _id: string }) {
  return new Promise<void>((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = user._id;
      req.session.save((saveError) => saveError ? reject(saveError) : resolve());
    });
  });
}

const isFaculty = (role: string) => role === "FACULTY" || role === "ADMIN";

function currentUser(req: Request) {
  return req.session.userId ? users.findById(req.session.userId) : null;
}

async function requireUser(req: Request) {
  const user = await currentUser(req);
  if (!user) throw new ApiError(401, "Sign in to continue.");
  return user;
}

function requireFaculty(role: string) {
  if (!isFaculty(role)) throw new ApiError(403, "Faculty access is required.");
}

function newUser(body: Record<string, unknown> | undefined, actorRole?: string): User {
  const username = requireText(body?.username, "Username");
  const password = body?.password;
  if (typeof password !== "string" || !password.trim()) {
    throw new ApiError(400, "Password is required.");
  }
  const fields = updateFields(userDefaults, body);
  if (!actorRole) delete fields.role;
  if (fields.role === "ADMIN" && actorRole !== "ADMIN") {
    throw new ApiError(403, "Administrator access is required.");
  }
  return {
    ...userDefaults,
    ...fields,
    _id: randomUUID(),
    username,
    passwordHash: hashPassword(password),
  };
}

async function enrollmentTarget(req: Request) {
  const actor = await currentUser(req);
  const requestedUser = String(req.params.userId);
  const courseId = String(req.params.courseId);
  requireFound(await courses.findById(courseId), "Course");
  if (requestedUser === "current") {
    if (!actor) throw new ApiError(401, "Sign in to continue.");
    return { user: actor._id, course: courseId };
  }
  if (!actor) {
    if (!(await users.isGuest(requestedUser))) throw new ApiError(401, "Sign in to continue.");
  } else if (requestedUser !== actor._id) {
    requireFaculty(actor.role);
    requireFound(await users.findById(requestedUser), "User");
  }
  return { user: requestedUser, course: courseId };
}

async function keepCourseChild<T extends { _id: string }>(
  courseId: string,
  child: T,
  remove: (id: string) => PromiseLike<unknown>,
) {
  if (await courses.findById(courseId)) return child;
  await remove(child._id);
  throw new ApiError(404, "Course not found.");
}

async function addEnrollment(user: string, course: string) {
  const enrollment = await enrollments.add(user, course);
  const [person, parent] = await Promise.all([users.findById(user), courses.findById(course)]);
  if (person && parent) return enrollment;
  await enrollments.remove(user, course);
  throw new ApiError(404, person ? "Course not found." : "User not found.");
}

async function isGuestEditor(req: Request) {
  const user = await currentUser(req);
  return !user || Boolean(await users.isGuest(user._id));
}

async function registerUser(req: Request, res: Response, guest: boolean) {
  const user = await users.create(newUser(req.body), guest);
  try {
    await startSession(req, user);
  } catch (error) {
    await users.remove(user._id);
    throw error;
  }
  res.status(201).json(publicUser(user.toObject()));
}

async function createCourse(req: Request, res: Response, requireSession: boolean) {
  const user = requireSession ? await requireUser(req) : await currentUser(req);
  const guest = !user || Boolean(await users.isGuest(user._id));
  const course = await courses.create({
    ...updateFields(courseDefaults, req.body),
    name: requireText(req.body?.name, "Course name"),
  }, guest);
  if (user) {
    try {
      await addEnrollment(user._id, course._id);
    } catch (error) {
      await courses.remove(course._id);
      throw error;
    }
  }
  res.status(201).json(course);
}

export default function kambazRoutes() {
  const router = Router();
  router.use("/courses/:courseId/pazza", pazzaRoutes(requireUser));

  router.post("/users/signup", (req, res) => registerUser(req, res, true));
  router.post("/users/register", (req, res) => registerUser(req, res, false));

  router.post("/users/signin", async (req, res) => {
    const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
    const password = req.body?.password;
    const user = await users.findByUsername(username);
    if (!user || typeof password !== "string" || !passwordMatches(password, user.passwordHash)) {
      throw new ApiError(401, "Username or password is incorrect.");
    }
    await startSession(req, user);
    res.json(publicUser(user));
  });

  router.get("/users/profile", async (req, res) => res.json(await requireUser(req)));

  router.post("/users/signout", (req, res, next) => {
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("kambaz.sid");
      res.sendStatus(204);
    });
  });

  router.get("/users", async (req, res) => {
    const role = typeof req.query.role === "string" ? req.query.role.trim() : undefined;
    const name = typeof req.query.name === "string" ? req.query.name.trim() : undefined;
    if (name && name.length > 100) throw new ApiError(400, "Name is too long.");
    const actor = await currentUser(req);
    res.json(await users.findAll({ role, name }, actor?.role === "ADMIN"));
  });

  router.get("/users/:userId", async (req, res) => {
    const actor = await currentUser(req);
    const { userId } = req.params;
    const includeDetails = actor?.role === "ADMIN" || actor?._id === userId;
    res.json(requireFound(await users.findById(userId, includeDetails), "User"));
  });

  router.post("/users", async (req, res) => {
    const actor = await currentUser(req);
    if (actor && actor.role !== "ADMIN") throw new ApiError(403, "Administrator access is required.");
    const user = await users.create(newUser(req.body, actor?.role), !actor);
    res.status(201).json(publicUser(user.toObject()));
  });

  router.put("/users/:userId", async (req, res) => {
    const actor = await currentUser(req);
    if (!actor) {
      const { userId } = req.params;
      const changes = updateFields({ firstName: "", lastName: "", section: "" }, req.body);
      const user = await users.update(userId, changes, true);
      if (!user) throw new ApiError(401, "Sign in to continue.");
      res.json(user);
      return;
    }
    const self = actor._id === req.params.userId;
    if (!self) requireFaculty(actor.role);
    const changes: Partial<Omit<User, "_id">> = updateFields(userDefaults, req.body);
    if (changes.username !== undefined) changes.username = requireText(changes.username, "Username");
    if (self) delete changes.role;

    if (!self && actor.role !== "ADMIN") {
      const user = requireFound(await users.findById(req.params.userId), "User");
      if (user.role === "ADMIN" || changes.role === "ADMIN") {
        throw new ApiError(403, "Administrator access is required.");
      }
    }
    const password: unknown = req.body?.password;
    if (typeof password === "string" && password.trim()) changes.passwordHash = hashPassword(password);
    res.json(requireFound(await users.update(req.params.userId, changes), "User"));
  });

  router.delete("/users/:userId", async (req, res) => {
    const actor = await currentUser(req);
    const { userId } = req.params;
    if (actor && actor._id !== userId && actor.role !== "ADMIN") {
      throw new ApiError(403, "Administrator access is required.");
    }
    if (!actor && !(await users.isGuest(userId))) throw new ApiError(401, "Sign in to continue.");
    const { deletedCount } = await users.remove(userId, !actor);
    if (!actor && !deletedCount) throw new ApiError(401, "Sign in to continue.");
    await enrollments.removeForUser(userId);
    if (!deletedCount) throw new ApiError(404, "User not found.");
    res.sendStatus(204);
  });

  router.get("/courses", async (_req, res) => res.json(await courses.findAll()));

  router.get("/users/:userId/courses", async (req, res) => {
    const userId = req.params.userId === "current"
      ? (await requireUser(req))._id
      : requireFound(await users.findById(req.params.userId), "User")._id;
    const rows = await enrollments.findForUser(userId);
    res.json(await courses.findByIds(rows.map((row) => row.course)));
  });

  router.get("/users/current/enrollments", async (req, res) => {
    const userId = (await requireUser(req))._id;
    res.json(await enrollments.findForUser(userId));
  });

  router.post("/courses", (req, res) => createCourse(req, res, false));
  router.post("/users/current/courses", (req, res) => createCourse(req, res, true));

  router.get("/courses/:courseId", async ({ params }, res) => {
    res.json(requireFound(await courses.findById(params.courseId), "Course"));
  });

  router.put("/courses/:courseId", async (req, res) => {
    const { params, body } = req;
    const guest = await isGuestEditor(req);
    const changes = updateFields(courseDefaults, body);
    if (changes.name !== undefined) changes.name = requireText(changes.name, "Course name");
    const course = await courses.update(params.courseId, changes, guest);
    if (guest && !course) throw new ApiError(401, "Sign in to continue.");
    res.json(requireFound(course, "Course"));
  });

  router.delete("/courses/:courseId", async (req, res) => {
    const { courseId } = req.params;
    if (isPazzaDemoCourse(courseId)) throw new ApiError(403, "The demo courses are maintained by Pazza.");
    if (await hasPazzaData(courseId)) {
      const actor = await requireUser(req);
      const roster = await enrollments.findForCourse(courseId);
      if (!isFaculty(actor.role) || !roster.some(({ user }) => user === actor._id)) {
        throw new ApiError(403, "Only an instructor in this course can delete its Pazza discussions.");
      }
    }
    const guest = await isGuestEditor(req);
    const { deletedCount } = await courses.remove(courseId, guest);
    if (guest && !deletedCount) throw new ApiError(401, "Sign in to continue.");
    await Promise.all([
      enrollments.removeForCourse(courseId),
      modules.removeForCourse(courseId),
      assignments.removeForCourse(courseId),
      removePazzaForCourse(courseId),
    ]);
    if (!deletedCount) throw new ApiError(404, "Course not found.");
    res.sendStatus(204);
  });

  router.use("/courses/:courseId", async (req, _res, next) => {
    requireFound(await courses.findById(req.params.courseId), "Course");
    next();
  });

  router.post("/users/:userId/courses/:courseId", async (req, res) => {
    const { user, course } = await enrollmentTarget(req);
    res.json(await addEnrollment(user, course));
  });

  router.delete("/users/:userId/courses/:courseId", async (req, res) => {
    const { user, course } = await enrollmentTarget(req);
    await enrollments.remove(user, course);
    res.sendStatus(204);
  });

  router.get("/courses/:courseId/modules", async ({ params }, res) => {
    res.json(await modules.findForCourse(params.courseId));
  });

  router.post("/courses/:courseId/modules", async (req, res) => {
    const { params, body } = req;
    const guest = await isGuestEditor(req) || Boolean(await courses.isGuest(params.courseId));
    const module = await modules.create(params.courseId, {
      name: requireText(body?.name, "Module name"),
      description: typeof body?.description === "string" ? body.description : "",
    }, guest);
    res.status(201).json(await keepCourseChild(params.courseId, module, modules.remove));
  });

  router.put("/modules/:moduleId", async (req, res) => {
    const { params, body } = req;
    const guest = await isGuestEditor(req);
    const changes = updateFields({ name: "", description: "" }, body);
    if (changes.name !== undefined) changes.name = requireText(changes.name, "Module name");
    const module = await modules.update(params.moduleId, changes, guest);
    if (guest && !module) throw new ApiError(401, "Sign in to continue.");
    res.json(requireFound(module, "Module"));
  });

  router.delete("/modules/:moduleId", async (req, res) => {
    const guest = await isGuestEditor(req);
    const { deletedCount } = await modules.remove(req.params.moduleId, guest);
    if (guest && !deletedCount) throw new ApiError(401, "Sign in to continue.");
    if (!deletedCount) throw new ApiError(404, "Module not found.");
    res.sendStatus(204);
  });

  router.get("/courses/:courseId/assignments", async ({ params }, res) => {
    res.json(await assignments.findForCourse(params.courseId));
  });

  router.post("/courses/:courseId/assignments", async (req, res) => {
    const { params, body } = req;
    const guest = await isGuestEditor(req) || Boolean(await courses.isGuest(params.courseId));
    const assignment = await assignments.create(params.courseId, {
      ...updateFields(assignmentDefaults, body),
      title: requireText(body?.title, "Assignment title"),
    }, guest);
    res.status(201).json(await keepCourseChild(params.courseId, assignment, assignments.remove));
  });

  router.put("/assignments/:assignmentId", async (req, res) => {
    const { params, body } = req;
    const guest = await isGuestEditor(req);
    const changes = updateFields(assignmentDefaults, body);
    if (changes.title !== undefined) changes.title = requireText(changes.title, "Assignment title");
    const assignment = await assignments.update(params.assignmentId, changes, guest);
    if (guest && !assignment) throw new ApiError(401, "Sign in to continue.");
    res.json(requireFound(assignment, "Assignment"));
  });

  router.delete("/assignments/:assignmentId", async (req, res) => {
    const guest = await isGuestEditor(req);
    const { deletedCount } = await assignments.remove(req.params.assignmentId, guest);
    if (guest && !deletedCount) throw new ApiError(401, "Sign in to continue.");
    if (!deletedCount) throw new ApiError(404, "Assignment not found.");
    res.sendStatus(204);
  });

  router.get("/courses/:courseId/users", async (req, res) => {
    const [rows, actor] = await Promise.all([
      enrollments.findForCourse(req.params.courseId),
      currentUser(req),
    ]);
    const ids = rows.map((row) => row.user);
    const canManage = Boolean(actor && ids.includes(actor._id) && isFaculty(actor.role));
    const people = await users.findByIds(ids, canManage);
    res.json(canManage ? people : people.map(
      ({ _id, firstName, lastName, loginId, section, role, lastActivity, totalActivity }) =>
        ({ _id, firstName, lastName, loginId, section, role, lastActivity, totalActivity }),
    ));
  });

  router.post("/courses/:courseId/users", async (req, res) => {
    const actor = await requireUser(req);
    requireFaculty(actor.role);
    const user = await users.create(newUser(req.body, actor.role));
    try {
      await addEnrollment(user._id, req.params.courseId);
    } catch (error) {
      await users.remove(user._id);
      throw error;
    }
    res.status(201).json(publicUser(user.toObject()));
  });

  const reportError: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof ApiError) {
      res.status(error.status).json({ error: error.message });
    } else if (error instanceof mongo.MongoServerError && error.code === 11000 && error.keyPattern?.username) {
      res.status(409).json({ error: "That username is already in use." });
    } else if (error instanceof MongooseError.ValidationError) {
      res.status(400).json({ error: "One or more fields are invalid." });
    } else {
      next(error);
    }
  };
  router.use(reportError);
  return router;
}
