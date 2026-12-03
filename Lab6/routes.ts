import { randomUUID } from "node:crypto";
import { Router } from "express";
import mongoose, { model, Schema } from "mongoose";

const Todo = model("Todo", new Schema({
  _id: { type: String, required: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, default: "" },
  completed: { type: Boolean, default: false },
}, { versionKey: false }), "todos");

function todoFields(body: unknown) {
  if (!body || typeof body !== "object") return {};
  const { title, description, completed } = body as Record<string, unknown>;
  return {
    ...(typeof title === "string" && { title: title.trim() }),
    ...(typeof description === "string" && { description }),
    ...(typeof completed === "boolean" && { completed }),
  };
}

export default function lab6Routes() {
  const router = Router();

  router.get("/status", (_req, res) => {
    const mongo = mongoose.connection.readyState === 1;
    const configured = Boolean(process.env.DATABASE_CONNECTION_STRING?.trim());
    res.json({
      mongo,
      configured,
      note: configured
        ? mongo ? "MongoDB is connected." : "MongoDB is disconnected."
        : "DATABASE_CONNECTION_STRING is not set. Using the default local URI.",
    });
  });

  router.get("/todos", async ({ query }, res) => {
    const { completed } = query;
    if (completed !== undefined && completed !== "true" && completed !== "false") {
      res.status(400).json({ error: "Completed must be true or false." });
      return;
    }
    const filter = completed === undefined ? {} : { completed: completed === "true" };
    res.json(await Todo.find(filter).lean());
  });

  router.get("/todos/:todoId", async ({ params }, res) => {
    const todo = await Todo.findById(params.todoId).lean();
    if (!todo) {
      res.status(404).json({ error: "Todo not found." });
      return;
    }
    res.json(todo);
  });

  router.post("/todos", async ({ body }, res) => {
    const fields = todoFields(body);
    if (!fields.title) {
      res.status(400).json({ error: "Title is required." });
      return;
    }
    res.status(201).json(await Todo.create({ ...fields, _id: randomUUID() }));
  });

  router.put("/todos/:todoId", async ({ params, body }, res) => {
    const fields = todoFields(body);
    if (fields.title === "") {
      res.status(400).json({ error: "Title is required." });
      return;
    }
    const todo = await Todo.findByIdAndUpdate(params.todoId, { $set: fields }, {
      returnDocument: "after",
      runValidators: true,
    }).lean();
    if (!todo) {
      res.status(404).json({ error: "Todo not found." });
      return;
    }
    res.json(todo);
  });

  router.delete("/todos/:todoId", async ({ params }, res) => {
    const { deletedCount } = await Todo.deleteOne({ _id: params.todoId });
    if (!deletedCount) {
      res.status(404).json({ error: "Todo not found." });
      return;
    }
    res.sendStatus(204);
  });

  return router;
}
