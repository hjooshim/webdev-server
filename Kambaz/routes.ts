import { randomUUID } from "node:crypto";
import { Router, type ErrorRequestHandler, type Request } from "express";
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

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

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
  const actor = await requireUser(req);
  const requestedUser = String(req.params.userId);
  const course = requireFound(await courses.findById(String(req.params.courseId)), "Course");
  if (requestedUser !== "current" && requestedUser !== actor._id) {
    requireFaculty(actor.role);
    requireFound(await users.findById(requestedUser), "User");
    return { user: requestedUser, course: course._id };
  }
  return { user: actor._id, course: course._id };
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

export default function kambazRoutes() {
  const router = Router();

  router.post("/users/signup", async (req, res) => {
    const user = await users.create(newUser(req.body));
    try {
      await startSession(req, user);
    } catch (error) {
      await users.remove(user._id);
      throw error;
    }
    res.status(201).json(publicUser(user.toObject()));
  });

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
    const actor = await requireUser(req);
    if (actor.role !== "ADMIN") throw new ApiError(403, "Administrator access is required.");
    const user = await users.create(newUser(req.body, actor.role));
    res.status(201).json(publicUser(user.toObject()));
  });

  router.put("/users/:userId", async (req, res) => {
    const actor = await requireUser(req);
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
    const actor = await requireUser(req);
    const { userId } = req.params;
    if (actor._id !== userId && actor.role !== "ADMIN") {
      throw new ApiError(403, "Administrator access is required.");
    }
    const { deletedCount } = await users.remove(userId);
    await enrollments.removeForUser(userId);
    if (!deletedCount) throw new ApiError(404, "User not found.");
    res.sendStatus(204);
  });

  router.use(["/courses", "/modules", "/assignments"], async (req, _res, next) => {
    if (["POST", "PUT", "DELETE"].includes(req.method)) await requireUser(req);
    next();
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

  router.post(["/courses", "/users/current/courses"], async (req, res) => {
    const user = await requireUser(req);
    const course = await courses.create({
      ...updateFields(courseDefaults, req.body),
      name: requireText(req.body?.name, "Course name"),
    });
    try {
      await addEnrollment(user._id, course._id);
    } catch (error) {
      await courses.remove(course._id);
      throw error;
    }
    res.status(201).json(course);
  });

  router.get("/courses/:courseId", async ({ params }, res) => {
    res.json(requireFound(await courses.findById(params.courseId), "Course"));
  });

  router.put("/courses/:courseId", async ({ params, body }, res) => {
    const changes = updateFields(courseDefaults, body);
    if (changes.name !== undefined) changes.name = requireText(changes.name, "Course name");
    res.json(requireFound(await courses.update(params.courseId, changes), "Course"));
  });

  router.delete("/courses/:courseId", async ({ params }, res) => {
    const { courseId } = params;
    const { deletedCount } = await courses.remove(courseId);
    await Promise.all([
      enrollments.removeForCourse(courseId),
      modules.removeForCourse(courseId),
      assignments.removeForCourse(courseId),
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

  router.post("/courses/:courseId/modules", async ({ params, body }, res) => {
    const module = await modules.create(params.courseId, {
      name: requireText(body?.name, "Module name"),
      description: typeof body?.description === "string" ? body.description : "",
    });
    res.status(201).json(await keepCourseChild(params.courseId, module, modules.remove));
  });

  router.put("/modules/:moduleId", async ({ params, body }, res) => {
    const changes = updateFields({ name: "", description: "" }, body);
    if (changes.name !== undefined) changes.name = requireText(changes.name, "Module name");
    res.json(requireFound(await modules.update(params.moduleId, changes), "Module"));
  });

  router.delete("/modules/:moduleId", async ({ params }, res) => {
    const { deletedCount } = await modules.remove(params.moduleId);
    if (!deletedCount) throw new ApiError(404, "Module not found.");
    res.sendStatus(204);
  });

  router.get("/courses/:courseId/assignments", async ({ params }, res) => {
    res.json(await assignments.findForCourse(params.courseId));
  });

  router.post("/courses/:courseId/assignments", async ({ params, body }, res) => {
    const assignment = await assignments.create(params.courseId, {
      ...updateFields(assignmentDefaults, body),
      title: requireText(body?.title, "Assignment title"),
    });
    res.status(201).json(await keepCourseChild(params.courseId, assignment, assignments.remove));
  });

  router.put("/assignments/:assignmentId", async ({ params, body }, res) => {
    const changes = updateFields(assignmentDefaults, body);
    if (changes.title !== undefined) changes.title = requireText(changes.title, "Assignment title");
    res.json(requireFound(await assignments.update(params.assignmentId, changes), "Assignment"));
  });

  router.delete("/assignments/:assignmentId", async ({ params }, res) => {
    const { deletedCount } = await assignments.remove(params.assignmentId);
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
