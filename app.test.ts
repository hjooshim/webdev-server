import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { Duplex } from "node:stream";
import test, { after, before } from "node:test";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { UserModel } from "./Kambaz/models";
import { seedDatabase } from "./Kambaz/seed";
import { createApp } from "./app";

function request(server: Server, path: string, method = "GET", body?: object, cookie?: string) {
  return new Promise<{ status: number; header: string; read: () => unknown }>((resolve, reject) => {
    const payload = body === undefined ? "" : JSON.stringify(body);
    const rawRequest = [
      `${method} ${path} HTTP/1.1`,
      "Host: localhost",
      "Connection: close",
      ...(cookie ? [`Cookie: ${cookie}`] : []),
      ...(payload ? ["Content-Type: application/json", `Content-Length: ${Buffer.byteLength(payload)}`] : []),
      "",
      payload,
    ].join("\r\n");
    const chunks: Buffer[] = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        chunks.push(chunk);
        callback();
      },
    });
    socket.once("error", reject);
    socket.once("finish", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const boundary = raw.indexOf("\r\n\r\n");
      const header = raw.slice(0, boundary);
      const data = raw.slice(boundary + 4);
      resolve({
        status: Number(header.split(" ")[1]),
        header,
        read: () => header.includes("application/json") ? JSON.parse(data) : data,
      });
    });
    server.emit("connection", socket);
    socket.push(rawRequest);
  });
}

let testDatabaseConnected = false;

before(async () => {
  const uri = process.env.TEST_DATABASE_CONNECTION_STRING ?? "mongodb://127.0.0.1:27017";
  await mongoose.connect(uri, {
    dbName: `kambaz_test_${randomUUID()}`,
    serverSelectionTimeoutMS: 3000,
  });
  testDatabaseConnected = true;
  await seedDatabase();
});

after(async () => {
  if (!testDatabaseConnected) return;
  try {
    await mongoose.connection.dropDatabase();
  } finally {
    await mongoose.disconnect();
  }
});

const createTestServer = () => createServer(createApp());

function sessionCookie(header: string) {
  const cookie = header.match(/^Set-Cookie: (kambaz\.sid=[^;]+)/im)?.[1];
  assert.ok(cookie);
  return cookie;
}

test("lab endpoints compute, edit objects, and share todo changes across request styles", async () => {
  const server = createTestServer();
  assert.equal((await request(server, "/lab5/welcome")).status, 200);
  assert.equal((await request(server, "/lab5/add/12/30")).read(), "42");
  assert.equal((await request(server, "/lab5/subtract/9/4")).read(), "5");
  assert.equal((await request(server, "/lab5/multiply/3/4")).read(), "12");
  assert.equal((await request(server, "/lab5/divide/9/3")).read(), "3");
  assert.equal((await request(server, "/lab5/calculator?operation=multiply&a=3&b=4")).read(), "12");
  assert.equal((await request(server, "/lab5/calculator?operation=divide&a=9&b=0")).status, 400);

  await request(server, "/lab5/assignment/title/API%20Lab");
  const title = await request(server, "/lab5/assignment/title");
  assert.match(title.header, /Content-Type: application\/json/i);
  assert.equal(title.read(), "API Lab");
  await request(server, "/lab5/assignment/score/95");
  await request(server, "/lab5/assignment/completed/true");
  assert.deepEqual((await request(server, "/lab5/assignment")).read(), {
    id: "1", title: "API Lab", score: 95, completed: true,
  });
  await request(server, "/lab5/module/name/Express");
  await request(server, "/lab5/module/description/Routes");
  const moduleName = await request(server, "/lab5/module/name");
  assert.match(moduleName.header, /Content-Type: application\/json/i);
  assert.equal(moduleName.read(), "Express");

  const response = await request(server, "/lab5/todos", "POST", { title: "My todo", completed: true });
  assert.equal(response.status, 201);
  const { id } = response.read() as { id: number };
  await request(server, `/lab5/todos/${id}/description/Practice`);
  assert.deepEqual(
    (await request(server, `/lab5/todos/${id}`)).read(),
    { id, title: "My todo", completed: true, description: "Practice" },
  );
  await request(server, `/lab5/todos/${id}`, "PUT", { title: "Updated todo" });
  const completed = (await request(server, "/lab5/todos?completed=true")).read() as { completed: boolean }[];
  assert.equal(completed.length, 2);
  assert.ok(completed.every((row) => row.completed));
  await request(server, `/lab5/todos/${id}/delete`);
  assert.equal((await request(server, `/lab5/todos/${id}`, "DELETE")).status, 404);
});

test("sessions, CRUD, and enrollment are isolated and survive separate requests", async () => {
  const server = createTestServer();
  const signup = (username: string) => request(server, "/api/users/register", "POST", { username, password: "example-password" });
  const first = await signup("student-one");
  assert.equal(first.status, 201);
  const firstCookie = sessionCookie(first.header);
  const secondCookie = sessionCookie((await signup("student-two")).header);
  const profilePath = "/api/users/profile";
  assert.equal((await request(server, profilePath)).status, 401);
  assert.equal((await signup("student-one")).status, 409);
  const firstProfile = (await request(server, profilePath, "GET", undefined, firstCookie)).read() as {
    _id: string; username: string; password?: string; passwordHash?: string;
  };
  assert.equal(firstProfile.username, "student-one");
  assert.equal(firstProfile.password, undefined);
  assert.equal(firstProfile.passwordHash, undefined);
  const profileUpdate = await request(server, `/api/users/${firstProfile._id}`, "PUT", {
    firstName: "Student", role: "ADMIN",
  }, firstCookie);
  assert.equal((profileUpdate.read() as { firstName: string }).firstName, "Student");
  assert.equal((profileUpdate.read() as { role: string }).role, "STUDENT");
  assert.equal((await request(server, "/api/users/signin", "POST", { username: "student-one", password: "incorrect" })).status, 401);
  assert.equal((await request(server, profilePath, "GET", undefined, secondCookie)).status, 200);

  const courses = (await request(server, "/api/courses")).read() as { _id: string }[];
  assert.ok(courses.length >= 3);
  const listModules = async (cid: string) => (await request(server, `/api/courses/${cid}/modules`)).read() as { course: string }[];
  const [firstModules, secondModules] = await Promise.all([listModules(courses[0]._id), listModules(courses[1]._id)]);
  assert.ok(firstModules.length && secondModules.length);
  assert.ok(firstModules.every((row) => row.course === courses[0]._id));
  assert.ok(secondModules.every((row) => row.course === courses[1]._id));

  const created = await request(server, "/api/users/current/courses", "POST", { name: "HTTP course" }, firstCookie);
  assert.equal(created.status, 201);
  const cid = (created.read() as { _id: string })._id;
  const coursePath = `/api/courses/${cid}`;
  assert.equal((await request(server, coursePath, "DELETE")).status, 401);
  assert.equal((await request(server, `/api/users/${firstProfile._id}`, "DELETE")).status, 401);
  const myCourses = "/api/users/current/courses";
  assert.equal(((await request(server, myCourses, "GET", undefined, firstCookie)).read() as object[]).length, 1);
  assert.equal(((await request(server, myCourses, "GET", undefined, secondCookie)).read() as object[]).length, 0);
  const restartedServer = createTestServer();
  assert.equal((await request(restartedServer, coursePath)).status, 200);
  const restartedSignin = await request(restartedServer, "/api/users/signin", "POST", {
    username: "student-one", password: "example-password",
  });
  assert.equal((restartedSignin.read() as { _id: string })._id, firstProfile._id);

  const enrollPath = `/api/users/current/courses/${cid}`;
  await request(server, enrollPath, "POST", undefined, secondCookie);
  await request(server, enrollPath, "POST", undefined, secondCookie);
  assert.equal(((await request(server, "/api/users/current/enrollments", "GET", undefined, secondCookie)).read() as object[]).length, 1);
  await request(server, enrollPath, "DELETE", undefined, secondCookie);
  assert.equal(((await request(server, myCourses, "GET", undefined, secondCookie)).read() as object[]).length, 0);

  const module = (await request(server, `${coursePath}/modules`, "POST", { name: "Week 1" }, firstCookie)).read() as { _id: string };
  await request(server, `/api/modules/${module._id}`, "PUT", { name: "Week 2" }, firstCookie);
  assert.equal((await listModules(cid) as unknown as { name: string }[])[0].name, "Week 2");
  const assignment = (await request(server, `${coursePath}/assignments`, "POST", { title: "Homework" }, firstCookie)).read() as { _id: string };
  await request(server, `/api/assignments/${assignment._id}`, "PUT", { title: "Updated homework" }, firstCookie);
  const assignments = (await request(server, `${coursePath}/assignments`)).read() as { title: string }[];
  assert.equal(assignments[0].title, "Updated homework");
  await request(server, coursePath, "DELETE", undefined, firstCookie);
  assert.equal((await request(server, `/api/modules/${module._id}`, "DELETE", undefined, firstCookie)).status, 404);
  assert.equal((await request(server, `/api/assignments/${assignment._id}`, "DELETE", undefined, firstCookie)).status, 404);
  assert.deepEqual((await request(server, myCourses, "GET", undefined, firstCookie)).read(), []);

  await request(server, "/api/users/signout", "POST", undefined, firstCookie);
  assert.equal((await request(server, profilePath, "GET", undefined, firstCookie)).status, 401);
  assert.equal((await request(server, profilePath, "GET", undefined, secondCookie)).status, 200);
});

test("Mongo todos and user filters reflect stored documents", async () => {
  const server = createTestServer();
  const status = await request(server, "/lab6/status");
  assert.equal((status.read() as { mongo: boolean }).mongo, true);

  const created = await request(server, "/lab6/todos", "POST", { title: "Verify MongoDB" });
  assert.equal(created.status, 201);
  const { _id } = created.read() as { _id: string };
  const todoPath = `/lab6/todos/${_id}`;
  const restartedServer = createTestServer();
  assert.equal((await request(restartedServer, todoPath)).status, 200);
  await request(restartedServer, todoPath, "PUT", { completed: true });
  const completed = await request(server, "/lab6/todos?completed=true");
  assert.ok((completed.read() as { _id: string }[]).some((row) => row._id === _id));
  assert.equal((await request(server, todoPath, "DELETE")).status, 204);
  assert.equal((await request(restartedServer, todoPath)).status, 404);

  const filtered = await request(server, "/api/users?role=ADMIN&name=ick");
  const users = filtered.read() as { _id: string; role: string; passwordHash?: string }[];
  assert.equal(users.length, 1);
  assert.equal(users[0].role, "ADMIN");
  assert.equal(users[0].passwordHash, undefined);
  const detail = await request(server, `/api/users/${users[0]._id}`);
  assert.equal((detail.read() as { _id: string })._id, users[0]._id);
  assert.deepEqual((await request(server, "/api/users?name=%2E%2A")).read(), []);
});

test("signed-out clients can manage demo records without modifying protected data", async () => {
  const server = createTestServer();
  const seeded = (await request(server, "/api/courses")).read() as { _id: string }[];
  const seedCourse = `/api/courses/${seeded[0]._id}`;
  assert.equal((await request(server, seedCourse, "DELETE")).status, 401);
  const seedModules = (await request(server, `${seedCourse}/modules`)).read() as { _id: string }[];
  assert.equal((await request(server, `/api/modules/${seedModules[0]._id}`, "DELETE")).status, 401);

  const make = async (path: string, body: object) => {
    const result = await request(server, path, "POST", body);
    assert.equal(result.status, 201);
    return (result.read() as { _id: string })._id;
  };
  const course = await make("/api/courses/", { name: "Guest course" });
  const module = await make(`${seedCourse}/modules`, { name: "Guest module" });
  const assignment = await make(`${seedCourse}/assignments`, { title: "Guest assignment" });
  const user = await make("/api/users/signup/", { username: "guest-demo", password: "demo-password" });
  const userPath = `/api/users/${user}`;
  const signinResult = await request(server, "/api/users/signin", "POST", {
    username: "guest-demo", password: "demo-password",
  });
  assert.equal(signinResult.status, 200);
  assert.equal((await request(server, seedCourse, "DELETE", undefined, sessionCookie(signinResult.header))).status, 401);
  assert.equal((await request(server, userPath, "PUT", { firstName: "Guest", role: "ADMIN" })).status, 200);
  assert.equal(((await request(server, userPath)).read() as { role: string }).role, "STUDENT");

  const enrollmentPath = `${userPath}/courses/${seeded[0]._id}`;
  assert.equal((await request(server, enrollmentPath, "POST")).status, 200);
  const roster = () => request(server, `${seedCourse}/users`);
  assert.ok(((await roster()).read() as { _id: string }[]).some((row) => row._id === user));
  assert.equal((await request(server, enrollmentPath, "DELETE")).status, 204);
  assert.ok(!((await roster()).read() as { _id: string }[]).some((row) => row._id === user));

  for (const [path, change] of [
    [`/api/courses/${course}`, { name: "Updated course" }],
    [`/api/modules/${module}`, { name: "Updated module" }],
    [`/api/assignments/${assignment}`, { title: "Updated assignment" }],
    [userPath, { lastName: "Example" }],
  ] as const) {
    const update = await request(server, path, "PUT", change);
    assert.equal(update.status, 200);
    assert.ok(Object.entries(change).every(([key, value]) => (update.read() as Record<string, unknown>)[key] === value));
    assert.equal((await request(server, path, "DELETE")).status, 204);
  }
});

test("Pazza enforces course, audience and role while keeping reads and replies", async () => {
  const server = createTestServer();
  const signup = async (username: string) => {
    const response = await request(server, "/api/users/register", "POST", { username, password: "example-password" });
    return { id: (response.read() as { _id: string })._id, cookie: sessionCookie(response.header) };
  };
  const [owner, peer, faculty] = await Promise.all([signup("pazza-owner"), signup("pazza-peer"), signup("pazza-faculty")]);
  await UserModel.updateOne({ _id: faculty.id }, { $set: { role: "FACULTY" } });
  const makeCourse = async (name: string) => {
    const response = await request(server, "/api/users/current/courses", "POST", { name }, owner.cookie);
    return (response.read() as { _id: string })._id;
  };
  const course = await makeCourse("Pazza board");
  const otherCourse = await makeCourse("Separate Pazza board");
  for (const { cookie } of [peer, faculty]) {
    await request(server, `/api/users/current/courses/${course}`, "POST", undefined, cookie);
  }
  const path = `/api/courses/${course}/pazza`;
  const call = (cookie: string, suffix = "", method = "GET", body?: object) => request(server, path + suffix, method, body, cookie);
  assert.equal((await request(server, path)).status, 401);
  assert.equal((await request(server, `/api/courses/${otherCourse}/pazza`, "GET", undefined, peer.cookie)).status, 403);
  const board = (await call(owner.cookie)).read() as { folders: { id: string }[] };
  const folderIds = [board.folders[0].id];
  assert.equal((await call(peer.cookie, "/folders", "POST", { name: "Project review" })).status, 403);
  const folder = await call(faculty.cookie, "/folders", "POST", { name: "Project review" });
  assert.equal(folder.status, 201);
  const folderId = (folder.read() as { id: string }).id;
  assert.equal((await call(faculty.cookie, `/folders/${folderId}`, "PATCH", { name: "Studio" })).status, 200);

  const question = { type: "question", summary: "Private question", details: "<p><strong>Question</strong></p>", folderIds, audience: "private", recipients: [], instructors: true };
  assert.equal((await call(owner.cookie, "/posts", "POST", { ...question, folderIds: [] })).status, 400);
  const created = await call(owner.cookie, "/posts", "POST", question);
  assert.equal(created.status, 201);
  const { id } = created.read() as { id: string };
  const post = `/posts/${id}`;
  assert.equal((await call(peer.cookie, post)).status, 404);
  assert.equal((await request(server, `/api/courses/${course}`, "DELETE", undefined, peer.cookie)).status, 403);
  assert.deepEqual(((await call(peer.cookie)).read() as { posts: object[] }).posts, []);
  assert.equal((await request(server, `/api/courses/${otherCourse}/pazza${post}`, "GET", undefined, owner.cookie)).status, 404);
  for (let n = 0; n < 2; n++) {
    const opened = await call(faculty.cookie, `${post}/read`, "POST");
    assert.equal(opened.status, 200);
    assert.equal((opened.read() as { views: number }).views, 1);
  }
  const details = "<p><em>Answer</em></p>";
  for (const { cookie } of [owner, faculty]) {
    assert.equal((await call(cookie, `${post}/answers`, "POST", { details })).status, 201);
  }
  const discussion = await call(owner.cookie, `${post}/comments`, "POST", { text: "Can you clarify?" });
  assert.equal(discussion.status, 201);
  const commentId = (discussion.read() as { comments: { id: string }[] }).comments[0].id;
  assert.equal((await call(faculty.cookie, `${post}/comments`, "POST", { text: "Try the second example.", parentId: commentId })).status, 201);
  assert.equal((await call(faculty.cookie, `${post}/comments/${commentId}`, "PATCH", { resolved: true })).status, 200);
  const saved = (await call(owner.cookie, post)).read() as { answers: object[]; comments: { resolved?: boolean; parentId?: string }[] };
  assert.equal(saved.answers.length, 2);
  assert.equal(saved.comments[0].resolved, true);
  assert.equal(saved.comments[1].parentId, commentId);
  assert.equal((await call(faculty.cookie, "/folders", "DELETE", { ids: [folderId] })).status, 204);
  assert.equal((await call(faculty.cookie, "/folders", "DELETE", {
    ids: board.folders.map(({ id }) => id),
  })).status, 400);
});
