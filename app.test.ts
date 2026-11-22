import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { Duplex } from "node:stream";
import test from "node:test";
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
  const signup = (username: string) => request(server, "/api/users/signup", "POST", { username, password: "example-password" });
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
  assert.equal((await request(server, `${coursePath}/modules`, "POST", { name: "Guest module" })).status, 401);
  assert.equal((await request(server, `${coursePath}/assignments`, "POST", { title: "Guest assignment" })).status, 401);
  const myCourses = "/api/users/current/courses";
  assert.equal(((await request(server, myCourses, "GET", undefined, firstCookie)).read() as object[]).length, 1);
  assert.equal(((await request(server, myCourses, "GET", undefined, secondCookie)).read() as object[]).length, 0);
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
