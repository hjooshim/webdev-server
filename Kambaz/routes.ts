import { randomUUID } from "node:crypto";
import { Router, type ErrorRequestHandler, type Request } from "express";
import {
  assignmentDefaults,
  courseDefaults,
  createDatabase,
  hashPassword,
  passwordMatches,
  publicUser,
  userDefaults,
  type User,
} from "./database";

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function findRow<T extends { _id: string }>(rows: T[], id: string, label: string) {
  const row = rows.find((item) => item._id === id);
  if (!row) throw new ApiError(404, `${label} not found.`);
  return row;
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

function startSession(req: Request, user: User) {
  return new Promise<void>((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = user._id;
      req.session.save((saveError) => saveError ? reject(saveError) : resolve());
    });
  });
}

export default function kambazRoutes() {
  const router = Router();
  const db = createDatabase();

  function requireUser(req: Request) {
    const user = db.users.find((row) => row._id === req.session.userId);
    if (!user) throw new ApiError(401, "Sign in to continue.");
    return user;
  }

  function requireFaculty(req: Request) {
    if (!["FACULTY", "ADMIN"].includes(requireUser(req).role)) {
      throw new ApiError(403, "Faculty access is required.");
    }
  }

  function addEnrollment(user: string, course: string) {
    const existing = db.enrollments.find((row) => row.user === user && row.course === course);
    if (existing) return existing;
    const enrollment = { _id: randomUUID(), user, course };
    db.enrollments.push(enrollment);
    return enrollment;
  }

  function assertUniqueUsername(username: string, currentId?: string) {
    if (db.users.some((row) => row.username === username && row._id !== currentId)) {
      throw new ApiError(409, "That username is already in use.");
    }
  }

  function newUser(body: Record<string, unknown> | undefined, faculty = false): User {
    const username = requireText(body?.username, "Username");
    const password = body?.password;
    if (typeof password !== "string" || !password.trim()) {
      throw new ApiError(400, "Password is required.");
    }
    assertUniqueUsername(username);
    const fields = faculty ? updateFields(userDefaults, body) : {};
    return {
      ...userDefaults,
      ...fields,
      _id: randomUUID(),
      username,
      passwordHash: hashPassword(password),
    };
  }

  router.post("/users/signup", async (req, res) => {
    const user = newUser(req.body);
    db.users.push(user);
    try {
      await startSession(req, user);
    } catch (error) {
      db.users = db.users.filter((row) => row._id !== user._id);
      throw error;
    }
    res.status(201).json(publicUser(user));
  });
  router.post("/users/signin", async (req, res) => {
    const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
    const password = req.body?.password;
    const user = db.users.find((row) => row.username === username);
    if (!user || typeof password !== "string" || !passwordMatches(password, user.passwordHash)) {
      throw new ApiError(401, "Username or password is incorrect.");
    }
    await startSession(req, user);
    res.json(publicUser(user));
  });
  router.get("/users/profile", (req, res) => res.json(publicUser(requireUser(req))));
  router.post("/users/signout", (req, res, next) => {
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("kambaz.sid");
      res.sendStatus(204);
    });
  });
  router.put("/users/:userId", (req, res) => {
    const actor = requireUser(req);
    const user = findRow(db.users, req.params.userId, "User");
    const self = actor._id === user._id;
    if (!self) requireFaculty(req);
    const changes = updateFields(userDefaults, req.body);
    if (changes.username !== undefined) {
      changes.username = requireText(changes.username, "Username");
      assertUniqueUsername(changes.username, user._id);
    }
    if (self) delete changes.role;
    const password: unknown = req.body?.password;
    if (typeof password === "string" && password.trim()) {
      user.passwordHash = hashPassword(password);
    }
    Object.assign(user, changes);
    res.json(publicUser(user));
  });

  router.use(["/courses", "/modules", "/assignments"], (req, _res, next) => {
    if (["POST", "PUT", "DELETE"].includes(req.method)) requireUser(req);
    next();
  });

  router.get("/courses", (_req, res) => res.json(db.courses));
  router.get("/users/:userId/courses", (req, res) => {
    const userId = req.params.userId === "current"
      ? requireUser(req)._id
      : findRow(db.users, req.params.userId, "User")._id;
    const courseIds = new Set(
      db.enrollments.filter((row) => row.user === userId).map((row) => row.course),
    );
    res.json(db.courses.filter((row) => courseIds.has(row._id)));
  });
  router.get("/users/current/enrollments", (req, res) => {
    const userId = requireUser(req)._id;
    res.json(db.enrollments.filter((row) => row.user === userId));
  });
  router.post(["/courses", "/users/current/courses"], (req, res) => {
    const user = requireUser(req);
    const course = {
      ...courseDefaults,
      ...updateFields(courseDefaults, req.body),
      name: requireText(req.body?.name, "Course name"),
      _id: randomUUID(),
    };
    db.courses.push(course);
    addEnrollment(user._id, course._id);
    res.status(201).json(course);
  });
  router.get("/courses/:courseId", ({ params }, res) =>
    res.json(findRow(db.courses, params.courseId, "Course")),
  );
  router.put("/courses/:courseId", ({ params, body }, res) => {
    const course = findRow(db.courses, params.courseId, "Course");
    const changes = updateFields(courseDefaults, body);
    if (changes.name !== undefined) changes.name = requireText(changes.name, "Course name");
    Object.assign(course, changes);
    res.json(course);
  });
  router.delete("/courses/:courseId", ({ params }, res) => {
    const course = findRow(db.courses, params.courseId, "Course");
    db.courses = db.courses.filter((row) => row._id !== course._id);
    db.enrollments = db.enrollments.filter((row) => row.course !== course._id);
    db.modules = db.modules.filter((row) => row.course !== course._id);
    db.assignments = db.assignments.filter((row) => row.course !== course._id);
    res.sendStatus(204);
  });

  const enrollmentTarget = (req: Request) => {
    const actor = requireUser(req);
    const requestedUser = String(req.params.userId);
    const user = requestedUser === "current" ? actor : findRow(db.users, requestedUser, "User");
    if (user._id !== actor._id) requireFaculty(req);
    const course = findRow(db.courses, String(req.params.courseId), "Course");
    return { user: user._id, course: course._id };
  };
  router.post("/users/:userId/courses/:courseId", (req, res) => {
    const { user, course } = enrollmentTarget(req);
    res.json(addEnrollment(user, course));
  });
  router.delete("/users/:userId/courses/:courseId", (req, res) => {
    const { user, course } = enrollmentTarget(req);
    db.enrollments = db.enrollments.filter((row) => row.user !== user || row.course !== course);
    res.sendStatus(204);
  });

  router.param("courseId", (_req, _res, next, id: string) => {
    findRow(db.courses, id, "Course");
    next();
  });
  router.get("/courses/:courseId/modules", ({ params }, res) =>
    res.json(db.modules.filter((row) => row.course === params.courseId)),
  );
  router.post("/courses/:courseId/modules", ({ params, body }, res) => {
    const module = {
      _id: randomUUID(),
      name: requireText(body?.name, "Module name"),
      course: params.courseId,
      description: typeof body?.description === "string" ? body.description : "",
      lessons: [],
    };
    db.modules.push(module);
    res.status(201).json(module);
  });
  router.put("/modules/:moduleId", ({ params, body }, res) => {
    const module = findRow(db.modules, params.moduleId, "Module");
    const changes = updateFields({ name: "", description: "" }, body);
    if (changes.name !== undefined) changes.name = requireText(changes.name, "Module name");
    Object.assign(module, changes);
    res.json(module);
  });
  router.delete("/modules/:moduleId", ({ params }, res) => {
    const module = findRow(db.modules, params.moduleId, "Module");
    db.modules = db.modules.filter((row) => row._id !== module._id);
    res.sendStatus(204);
  });

  router.get("/courses/:courseId/assignments", ({ params }, res) =>
    res.json(db.assignments.filter((row) => row.course === params.courseId)),
  );
  router.post("/courses/:courseId/assignments", ({ params, body }, res) => {
    const assignment = {
      ...assignmentDefaults,
      ...updateFields(assignmentDefaults, body),
      title: requireText(body?.title, "Assignment title"),
      course: params.courseId,
      _id: randomUUID(),
    };
    db.assignments.push(assignment);
    res.status(201).json(assignment);
  });
  router.put("/assignments/:assignmentId", ({ params, body }, res) => {
    const assignment = findRow(db.assignments, params.assignmentId, "Assignment");
    const changes = updateFields(assignmentDefaults, body);
    if (changes.title !== undefined) changes.title = requireText(changes.title, "Assignment title");
    Object.assign(assignment, changes);
    res.json(assignment);
  });
  router.delete("/assignments/:assignmentId", ({ params }, res) => {
    const assignment = findRow(db.assignments, params.assignmentId, "Assignment");
    db.assignments = db.assignments.filter((row) => row._id !== assignment._id);
    res.sendStatus(204);
  });

  router.get("/courses/:courseId/users", (req, res) => {
    const ids = new Set(
      db.enrollments.filter((row) => row.course === req.params.courseId).map((row) => row.user),
    );
    const people = db.users.filter((row) => ids.has(row._id));
    const actor = db.users.find((row) => row._id === req.session.userId);
    const canManage = actor && ids.has(actor._id) && ["FACULTY", "ADMIN"].includes(actor.role);
    res.json(canManage ? people.map(publicUser) : people.map(
      ({ _id, firstName, lastName, loginId, section, role, lastActivity, totalActivity }) =>
        ({ _id, firstName, lastName, loginId, section, role, lastActivity, totalActivity }),
    ));
  });
  router.post("/courses/:courseId/users", (req, res) => {
    requireFaculty(req);
    const user = newUser(req.body, true);
    db.users.push(user);
    addEnrollment(user._id, req.params.courseId);
    res.status(201).json(publicUser(user));
  });

  const reportError: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof ApiError) {
      res.status(error.status).json({ error: error.message });
    } else {
      next(error);
    }
  };
  router.use(reportError);
  return router;
}
