import { Router, type Response } from "express";
import { calculate, operations } from "./calculator";

type Todo = {
  id: number;
  title: string;
  description: string;
  completed: boolean;
};

function sendCalculation(res: Response, operation: unknown, a: unknown, b: unknown) {
  const calculation = calculate(operation, a, b);
  if (calculation.error) {
    res.status(400).json({ error: calculation.error });
    return;
  }
  res.send(String(calculation.result));
}

function todoUpdates(body: unknown): Partial<Omit<Todo, "id">> {
  if (!body || typeof body !== "object") return {};
  const { title, description, completed } = body as Record<string, unknown>;
  return {
    ...(typeof title === "string" && title.trim() && { title: title.trim() }),
    ...(typeof description === "string" && { description }),
    ...(typeof completed === "boolean" && { completed }),
  };
}

export default function labRoutes() {
  const router = Router();
  const assignment = { id: "1", title: "NodeJS Assignment", score: 0, completed: false };
  const module = {
    id: "1",
    name: "HTTP APIs",
    description: "Build and use remote resources with Express.",
    course: "Web Development",
  };
  const todos: Todo[] = [
    { id: 1, title: "Learn Node.js", description: "Run JavaScript on the server", completed: true },
    { id: 2, title: "Learn Express", description: "Implement HTTP routes", completed: false },
    { id: 3, title: "Build a REST API", description: "Connect React to Express", completed: false },
  ];
  let nextTodoId = 4;

  router.get("/welcome", (_req, res) => res.send("Welcome to Lab 5"));
  for (const operation of Object.keys(operations)) {
    router.get(`/${operation}/:a/:b`, ({ params }, res) =>
      sendCalculation(res, operation, params.a, params.b),
    );
  }
  router.get("/calculator", ({ query }, res) =>
    sendCalculation(res, query.operation, query.a, query.b),
  );

  router.get("/assignment", (_req, res) => res.json(assignment));
  router.get("/assignment/title", (_req, res) => res.json(assignment.title));
  router.get("/assignment/title/:title", ({ params }, res) => {
    assignment.title = params.title;
    res.json(assignment);
  });
  router.get("/assignment/score/:score", ({ params }, res) => {
    const score = Number(params.score);
    if (!params.score.trim() || !Number.isFinite(score)) {
      res.status(400).json({ error: "Enter a valid score." });
      return;
    }
    assignment.score = score;
    res.json(assignment);
  });
  router.get("/assignment/completed/:completed", ({ params }, res) => {
    if (!["true", "false"].includes(params.completed)) {
      res.status(400).json({ error: "Completed must be true or false." });
      return;
    }
    assignment.completed = params.completed === "true";
    res.json(assignment);
  });

  router.get("/module", (_req, res) => res.json(module));
  router.get("/module/name", (_req, res) => res.json(module.name));
  router.get("/module/name/:name", ({ params }, res) => {
    module.name = params.name;
    res.json(module);
  });
  router.get("/module/description/:description", ({ params }, res) => {
    module.description = params.description;
    res.json(module);
  });

  const addTodo = (updates: Partial<Todo> = {}) => {
    const todo = { title: "New Todo", description: "", completed: false, ...updates, id: nextTodoId++ };
    todos.push(todo);
    return todo;
  };

  router.get("/todos", ({ query }, res) => {
    if (query.completed === undefined) {
      res.json(todos);
    } else if (query.completed === "true" || query.completed === "false") {
      res.json(todos.filter((todo) => todo.completed === (query.completed === "true")));
    } else {
      res.status(400).json({ error: "Completed must be true or false." });
    }
  });
  router.get("/todos/create", (_req, res) => {
    addTodo();
    res.json(todos);
  });
  router.post("/todos", ({ body }, res) => res.status(201).json(addTodo(todoUpdates(body))));

  router.param("todoId", (_req, res, next, id: string) => {
    const todo = todos.find((row) => String(row.id) === id);
    if (!todo) {
      res.status(404).json({ error: "Todo not found." });
      return;
    }
    res.locals.todo = todo;
    next();
  });
  router.get("/todos/:todoId", (_req, res) => res.json(res.locals.todo));
  router.get("/todos/:todoId/delete", (_req, res) => {
    todos.splice(todos.indexOf(res.locals.todo), 1);
    res.json(todos);
  });
  router.get("/todos/:todoId/:field/:value", ({ params }, res) => {
    const todo: Todo = res.locals.todo;
    const { field, value } = params;
    if (field === "title" || field === "description") {
      todo[field] = value;
    } else if (field === "completed" && ["true", "false"].includes(value)) {
      todo.completed = value === "true";
    } else {
      res.status(400).json({ error: "Invalid todo update." });
      return;
    }
    res.json(todos);
  });
  router.put("/todos/:todoId", ({ body }, res) => {
    res.json(Object.assign(res.locals.todo, todoUpdates(body)));
  });
  router.delete("/todos/:todoId", (_req, res) => {
    todos.splice(todos.indexOf(res.locals.todo), 1);
    res.sendStatus(204);
  });

  return router;
}
