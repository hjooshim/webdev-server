import { courseDefaults, hashPassword, userDefaults } from "../Kambaz/database";
import { CourseModel, EnrollmentModel, UserModel } from "../Kambaz/models";
import mongoose from "mongoose";
import { defaultFolders, Post, Settings } from "./models";

const accounts = [
  { _id: "pazza-instructor", username: "pazza.instructor", firstName: "Morgan", lastName: "Reed", role: "FACULTY" },
  { _id: "pazza-student", username: "pazza.student", firstName: "Alex", lastName: "Rivera", role: "STUDENT" },
  { _id: "pazza-peer", username: "pazza.peer", firstName: "Sam", lastName: "Chen", role: "STUDENT" },
];
const course = "pazza-web-studio";
const secondCourse = "pazza-design-studio";

export const isPazzaDemoCourse = (id: string) => id === course || id === secondCourse;

function since(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

export async function seedPazzaDemo() {
  if (process.env.PAZZA_DEMO !== "true") return;
  const metadata = mongoose.connection.collection<{ _id: string }>("seedHistory");
  const marker = { _id: "pazza-demo-v1" };
  if (await metadata.findOne(marker)) return;

  for (const person of accounts) {
    await UserModel.updateOne({ _id: person._id }, {
      $setOnInsert: { ...userDefaults, ...person, passwordHash: hashPassword("PazzaDemo2026!") },
    }, { upsert: true });
  }

  for (const [id, name, number] of [
    [course, "Web Development Studio", "CS 5610"],
    [secondCourse, "Design Studio", "CS 5500"],
  ]) {
    await CourseModel.updateOne({ _id: id }, {
      $setOnInsert: { ...courseDefaults, _id: id, name, number, department: "Computer Science", term: "Fall 2026" },
    }, { upsert: true });
    const roster = id === course ? accounts : accounts.filter((person) => person._id !== "pazza-peer");
    for (const person of roster) {
      await EnrollmentModel.updateOne({ course: id, user: person._id }, {
        $setOnInsert: { _id: `${id}:${person._id}` },
      }, { upsert: true });
    }
  }

  const [faculty, student, peer] = accounts.map((person) => ({
    id: person._id, name: `${person.firstName} ${person.lastName}`, instructor: person.role === "FACULTY",
  }));
  const designFolder = { id: "critique", key: "critique", name: "critique" };
  await Settings.updateOne({ _id: secondCourse }, {
    $setOnInsert: { folders: [...defaultFolders, designFolder] },
  }, { upsert: true });

  const samples = [
    { id: "api", days: 0, author: peer, type: "question", folderIds: ["hw5", "project"],
      summary: "Where should the API base URL go?",
      preview: "I can run both servers locally. Which file should set the API URL for deployment?" },
    { id: "checklist", days: 1, author: faculty, type: "note", folderIds: ["project"],
      summary: "Project demo checklist",
      preview: "Prepare your live URL and two accounts before the demo. Start by showing a complete user flow." },
    { id: "atlas", days: 7, author: student, type: "question", folderIds: ["hw6"],
      summary: "Checking MongoDB persistence",
      preview: "What is the simplest way to confirm a change survives an API restart?" },
    { id: "hours", days: 17, author: faculty, type: "note", folderIds: ["office_hours"],
      summary: "Office hours for project questions",
      preview: "Bring the smallest example that shows where you’re stuck." },
    { id: "design-critique", days: 0, author: faculty, type: "note", folderIds: [designFolder.id],
      summary: "Bring a wireframe to critique",
      preview: "Share a screen you want feedback on and one question for the group." },
  ] as const;

  for (const { id, days, preview, ...fields } of samples) {
    const answer = {
      id: "atlas-answer",
      author: faculty,
      details: "<p>Create a record, restart Express, and open the same course again.</p>",
      createdAt: since(6),
    };
    await Post.updateOne({ _id: `pazza-sample-${id}` }, {
      $setOnInsert: {
        ...fields, course: id === "design-critique" ? secondCourse : course,
        preview, details: `<p>${preview}</p>`, createdAt: since(days),
        audience: "class", answers: id === "atlas" ? [answer] : [],
      },
    }, { upsert: true });
  }
  await metadata.updateOne(marker, { $setOnInsert: marker }, { upsert: true });
}
