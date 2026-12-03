import { model, Schema } from "mongoose";

const id = { type: String, required: true } as const;
const author = new Schema({
  id,
  name: { type: String, required: true },
  instructor: { type: Boolean, required: true },
}, { _id: false });

const answer = new Schema({
  id,
  author: { type: author, required: true },
  details: { type: String, required: true },
  createdAt: { type: Date, required: true },
}, { _id: false });

const comment = new Schema({
  id,
  author: { type: author, required: true },
  text: { type: String, required: true },
  parentId: String,
  resolved: Boolean,
  createdAt: { type: Date, required: true },
}, { _id: false });

const post = new Schema({
  _id: id,
  course: id,
  type: { type: String, enum: ["question", "note"] as const, required: true },
  summary: { type: String, required: true },
  details: { type: String, required: true },
  preview: { type: String, required: true },
  folderIds: { type: [String], required: true },
  audience: { type: String, enum: ["class", "private"] as const, required: true },
  recipients: { type: [String], default: [] },
  instructors: { type: Boolean, default: false },
  author: { type: author, required: true },
  viewers: { type: [String], default: [] },
  answers: { type: [answer], default: [] },
  comments: { type: [comment], default: [] },
  createdAt: { type: Date, required: true },
}, { optimisticConcurrency: true });
post.index({ course: 1, createdAt: -1 });

const folder = new Schema({
  id,
  name: { type: String, required: true },
  key: { type: String, required: true },
}, { _id: false });

const settings = new Schema({
  _id: id,
  folders: { type: [folder], default: [] },
}, { optimisticConcurrency: true });

export const Post = model("PazzaPost", post, "pazzaPosts");
export const Settings = model("PazzaSettings", settings, "pazzaSettings");

export type PostDocument = InstanceType<typeof Post>;
export type Folder = { id: string; name: string; key: string };

export const defaultFolders: Folder[] = [
  "hw1", "hw2", "hw3", "hw4", "hw5", "hw6", "project", "exam", "logistics", "other", "office_hours",
].map((name) => ({ id: name, name, key: name }));
