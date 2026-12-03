import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { Error as MongooseError } from "mongoose";
import { ApiError } from "../Kambaz/apiError";
import { courses, enrollments, users } from "../Kambaz/dao";
import { defaultFolders, Post, Settings, type PostDocument } from "./models";
import { identifiers, richText, textField } from "./validation";

type Person = { _id: string; firstName: string; lastName: string; username: string; role: string };
type Author = { id: string; name: string; instructor: boolean };
type Context = {
  course: { id: string; name: string };
  actor: Author;
  members: (Author & { student: boolean })[];
};

type Visibility = {
  author: { id: string };
  audience: "class" | "private";
  recipients: string[];
  instructors: boolean;
};

const describe = (person: Person): Author => ({
  id: person._id,
  name: [person.firstName, person.lastName].filter(Boolean).join(" ") || person.username,
  instructor: ["FACULTY", "ADMIN"].includes(person.role),
});

function visibleTo(actor: Author) {
  return {
    $or: [
      { audience: "class" as const },
      { "author.id": actor.id },
      { recipients: actor.id },
      ...(actor.instructor ? [{ instructors: true }] : []),
    ],
  };
}

function canView(post: Visibility, actor: Author) {
  return post.audience === "class" || post.author.id === actor.id ||
    post.recipients.includes(actor.id) || (post.instructors && actor.instructor);
}

function requireEditor(actor: Author, author: Author) {
  if (!actor.instructor && actor.id !== author.id) throw new ApiError(403, "Editing access is required.");
}

function requireInstructor(actor: Author) {
  if (!actor.instructor) throw new ApiError(403, "Instructor access is required.");
}

async function courseFolders(course: string) {
  const settings = await Settings.findById(course).lean();
  return settings?.folders ?? defaultFolders;
}

function context(res: Response): Context {
  return res.locals.pazza;
}

type PostInput = Omit<Visibility, "author"> & {
  type: "question" | "note";
  folderIds: string[];
  summary: string;
  details: string;
  preview: string;
};

async function postInput(body: Record<string, unknown> | undefined, ctx: Context): Promise<PostInput> {
  if (body?.type !== "question" && body?.type !== "note") {
    throw new ApiError(400, "Choose Question or Note.");
  }
  if (body.audience !== "class" && body.audience !== "private") {
    throw new ApiError(400, "Choose who can read this post.");
  }
  const folderIds = identifiers(body.folderIds ?? []);
  const allowedFolders = new Set((await courseFolders(ctx.course.id)).map((folder) => folder.id));
  if (!folderIds.length || folderIds.some((id) => !allowedFolders.has(id))) {
    throw new ApiError(400, "Select at least one current folder.");
  }
  const recipients = body.audience === "private" ? identifiers(body.recipients ?? []) : [];
  const instructors = body.audience === "private" && body.instructors === true;
  if (body.audience === "private" && !instructors && !recipients.length) {
    throw new ApiError(400, "Select at least one recipient.");
  }
  const roster = new Set(ctx.members.map((person) => person.id));
  if (recipients.some((id) => !roster.has(id))) {
    throw new ApiError(400, "Select recipients from the course roster.");
  }
  return {
    type: body.type, audience: body.audience, folderIds, recipients, instructors,
    summary: textField(body.summary, "Summary", 100),
    ...richText(body.details),
  };
}

function detailsFor(post: PostDocument, actor: Author) {
  const { _id, course: _course, __v: _version, viewers, recipients, instructors, ...data } = post.toObject();
  const canEdit = actor.instructor || post.author.id === actor.id;
  return {
    id: _id, ...data, views: viewers.length, canEdit,
    ...(canEdit ? { recipients, instructors } : {}),
  };
}

async function loadPost(id: string, ctx: Context) {
  const post = await Post.findOne({ _id: id, course: ctx.course.id, ...visibleTo(ctx.actor) });
  if (!post) throw new ApiError(404, "Post not found.");
  return post;
}

async function revisePost(id: string, ctx: Context, revise: (post: PostDocument) => void | Promise<void>) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const post = await loadPost(id, ctx);
    await revise(post);
    try {
      return await post.save();
    } catch (error) {
      if (error instanceof MongooseError.DocumentNotFoundError) throw new ApiError(404, "Post not found.");
      if (!(error instanceof MongooseError.VersionError)) throw error;
    }
  }
  throw new ApiError(409, "The post is being updated. Please try again.");
}

async function reviseFolders(course: string, revise: (settings: InstanceType<typeof Settings>) => void) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const settings = await Settings.findOneAndUpdate(
      { _id: course },
      { $setOnInsert: { folders: defaultFolders } },
      { upsert: true, returnDocument: "after" },
    );
    revise(settings);
    try {
      await settings.save();
      return;
    } catch (error) {
      if (!(error instanceof MongooseError.VersionError)) throw error;
    }
  }
  throw new ApiError(409, "The folders are being updated. Please try again.");
}

export async function hasPazzaData(course: string) {
  const [posts, folders] = await Promise.all([Post.exists({ course }), Settings.exists({ _id: course })]);
  return Boolean(posts || folders);
}

export function removePazzaForCourse(course: string) {
  return Promise.all([Post.deleteMany({ course }), Settings.deleteOne({ _id: course })]);
}

export default function pazzaRoutes(requireUser: (req: Request) => Promise<Person>) {
  const router = Router({ mergeParams: true });

  router.use(async (req, res, next) => {
    const person = await requireUser(req);
    const courseId = String(req.params.courseId);
    const [course, roster] = await Promise.all([
      courses.findById(courseId), enrollments.findForCourse(courseId),
    ]);
    if (!course) throw new ApiError(404, "Course not found.");
    if (!roster.some((row) => row.user === person._id)) {
      throw new ApiError(403, "Join this course to use Pazza.");
    }
    const members = await users.findByIds(roster.map((row) => row.user), false);
    res.locals.pazza = {
      course: { id: course._id, name: course.name },
      actor: describe(person),
      members: members.map((member) => ({ ...describe(member), student: member.role === "STUDENT" })),
    } satisfies Context;
    next();
  });

  router.get("/", async (_req, res) => {
    const { actor, course, members } = context(res);
    const [folders, rows] = await Promise.all([
      courseFolders(course.id),
      Post.find({ course: course.id, ...visibleTo(actor) })
        .sort({ createdAt: -1, _id: -1 })
        .select("type summary preview folderIds audience author viewers answers.author createdAt").lean(),
    ]);
    const posts = rows.map((post) => ({
      id: post._id, type: post.type, summary: post.summary, preview: post.preview,
      folderIds: post.folderIds, audience: post.audience, author: post.author, createdAt: post.createdAt,
      unread: post.author.id !== actor.id && !post.viewers.includes(actor.id),
    }));
    const responses = rows.flatMap((post) => post.answers.map((answer) => answer.author.instructor));
    res.json({
      actor, course, members: members.map(({ id, name, instructor }) => ({ id, name, instructor })),
      folders: folders.map(({ id, name }) => ({ id, name })), posts,
      counts: {
        unread: posts.filter((post) => post.unread).length,
        unanswered: rows.filter((post) => post.type === "question" && !post.answers.length).length,
        total: posts.length,
        instructorResponses: responses.filter(Boolean).length,
        studentResponses: responses.filter((instructor) => !instructor).length,
        students: members.filter((member) => member.student).length,
      },
    });
  });

  router.get("/folders", async (_req, res) => {
    const { actor, course } = context(res);
    requireInstructor(actor);
    res.json((await courseFolders(course.id)).map(({ id, name }) => ({ id, name })));
  });

  router.post("/folders", async (req, res) => {
    const { actor, course } = context(res);
    requireInstructor(actor);
    const name = textField(req.body?.name, "Folder name", 40);
    const folder = { id: randomUUID(), name, key: name.toLowerCase() };
    await reviseFolders(course.id, (settings) => {
      if (settings.folders.some((row) => row.key === folder.key)) {
        throw new ApiError(409, "A folder with that name already exists.");
      }
      settings.folders.push(folder);
    });
    res.status(201).json({ id: folder.id, name });
  });

  router.patch("/folders/:folderId", async (req, res) => {
    const { actor, course } = context(res);
    requireInstructor(actor);
    const { folderId } = req.params;
    const name = textField(req.body?.name, "Folder name", 40);
    await reviseFolders(course.id, (settings) => {
      const folder = settings.folders.find((row) => row.id === folderId);
      if (!folder) throw new ApiError(404, "Folder not found.");
      const key = name.toLowerCase();
      if (settings.folders.some((row) => row.id !== folderId && row.key === key)) {
        throw new ApiError(409, "A folder with that name already exists.");
      }
      Object.assign(folder, { name, key });
    });
    res.json({ id: folderId, name });
  });

  router.delete("/folders", async (req, res) => {
    const { actor, course } = context(res);
    requireInstructor(actor);
    const ids = identifiers(req.body?.ids);
    await reviseFolders(course.id, (settings) => {
      const remaining = settings.folders.filter((folder) => !ids.includes(folder.id));
      if (!remaining.length) throw new ApiError(400, "Keep at least one folder so the course can post.");
      settings.set("folders", remaining);
    });
    res.sendStatus(204);
  });

  router.post("/posts", async (req, res) => {
    const ctx = context(res);
    const fields = await postInput(req.body, ctx);
    const post = await Post.create({
      ...fields, _id: randomUUID(), course: ctx.course.id, author: ctx.actor, createdAt: new Date(),
    });
    if (!(await courses.findById(ctx.course.id))) {
      await Post.deleteOne({ _id: post._id });
      throw new ApiError(404, "Course not found.");
    }
    res.status(201).json(detailsFor(post, ctx.actor));
  });

  router.get("/posts/:postId", async (req, res) => {
    const ctx = context(res);
    res.json(detailsFor(await loadPost(req.params.postId, ctx), ctx.actor));
  });

  router.post("/posts/:postId/read", async (req, res) => {
    const ctx = context(res);
    const post = await Post.findOneAndUpdate(
      { _id: req.params.postId, course: ctx.course.id, ...visibleTo(ctx.actor) },
      { $addToSet: { viewers: ctx.actor.id } },
      { returnDocument: "after" },
    );
    if (!post) throw new ApiError(404, "Post not found.");
    res.json(detailsFor(post, ctx.actor));
  });

  router.patch("/posts/:postId", async (req, res) => {
    const ctx = context(res);
    const post = await revisePost(req.params.postId, ctx, async (record) => {
      requireEditor(ctx.actor, record.author);
      const fields = await postInput(req.body, ctx);
      if (fields.type !== record.type) throw new ApiError(400, "The post type cannot be changed.");
      if (!canView({ ...fields, author: record.author }, ctx.actor)) {
        throw new ApiError(400, "Include yourself or Instructors to retain access to this post.");
      }
      Object.assign(record, fields);
    });
    res.json(detailsFor(post, ctx.actor));
  });

  router.delete("/posts/:postId", async (req, res) => {
    const ctx = context(res);
    const post = await loadPost(req.params.postId, ctx);
    requireEditor(ctx.actor, post.author);
    await Post.deleteOne({
      _id: post._id, course: ctx.course.id, ...visibleTo(ctx.actor),
    });
    res.sendStatus(204);
  });

  router.post("/posts/:postId/answers", async (req, res) => {
    const ctx = context(res);
    const post = await revisePost(req.params.postId, ctx, (record) => {
      if (record.type !== "question") throw new ApiError(400, "Only questions accept answers.");
      if (record.answers.some((answer) => answer.author.instructor === ctx.actor.instructor)) {
        throw new ApiError(409, ctx.actor.instructor
          ? "This question already has an instructor answer."
          : "This question already has a student answer.");
      }
      record.answers.push({
        id: randomUUID(), author: ctx.actor, details: richText(req.body?.details).details, createdAt: new Date(),
      });
    });
    res.status(201).json(detailsFor(post, ctx.actor));
  });

  router.patch("/posts/:postId/answers/:answerId", async (req, res) => {
    const ctx = context(res);
    const post = await revisePost(req.params.postId, ctx, (record) => {
      const answer = record.answers.find((row) => row.id === req.params.answerId);
      if (!answer) throw new ApiError(404, "Answer not found.");
      requireEditor(ctx.actor, answer.author);
      answer.details = richText(req.body?.details).details;
    });
    res.json(detailsFor(post, ctx.actor));
  });

  router.delete("/posts/:postId/answers/:answerId", async (req, res) => {
    const ctx = context(res);
    const post = await revisePost(req.params.postId, ctx, (record) => {
      const answer = record.answers.find((row) => row.id === req.params.answerId);
      if (!answer) throw new ApiError(404, "Answer not found.");
      requireEditor(ctx.actor, answer.author);
      record.set("answers", record.answers.filter((row) => row.id !== answer.id));
    });
    res.json(detailsFor(post, ctx.actor));
  });

  router.post("/posts/:postId/comments", async (req, res) => {
    const ctx = context(res);
    const post = await revisePost(req.params.postId, ctx, (record) => {
      const { parentId, text } = req.body ?? {};
      if (parentId !== undefined && !record.comments.some((row) => row.id === parentId)) {
        throw new ApiError(404, "Parent reply not found.");
      }
      record.comments.push({
        id: randomUUID(), author: ctx.actor, text: textField(text, "Message", 4_000),
        createdAt: new Date(), ...(parentId === undefined ? { resolved: false } : { parentId }),
      });
    });
    res.status(201).json(detailsFor(post, ctx.actor));
  });

  router.patch("/posts/:postId/comments/:commentId", async (req, res) => {
    const ctx = context(res);
    const post = await revisePost(req.params.postId, ctx, (record) => {
      const comment = record.comments.find((row) => row.id === req.params.commentId);
      if (!comment) throw new ApiError(404, "Discussion message not found.");
      const { text, resolved } = req.body ?? {};
      if (text !== undefined) {
        requireEditor(ctx.actor, comment.author);
        comment.text = textField(text, "Message", 4_000);
      } else if (typeof resolved === "boolean" && !comment.parentId) {
        comment.resolved = resolved;
      } else {
        throw new ApiError(400, "Enter a message or choose a discussion status.");
      }
    });
    res.json(detailsFor(post, ctx.actor));
  });

  router.delete("/posts/:postId/comments/:commentId", async (req, res) => {
    const ctx = context(res);
    const post = await revisePost(req.params.postId, ctx, (record) => {
      const comment = record.comments.find((row) => row.id === req.params.commentId);
      if (!comment) throw new ApiError(404, "Discussion message not found.");
      requireEditor(ctx.actor, comment.author);
      // Parents are always appended before their descendants.
      const remove = new Set([comment.id]);
      for (const row of record.comments) {
        if (row.parentId && remove.has(row.parentId)) remove.add(row.id);
      }
      record.set("comments", record.comments.filter((row) => !remove.has(row.id)));
    });
    res.json(detailsFor(post, ctx.actor));
  });

  return router;
}
