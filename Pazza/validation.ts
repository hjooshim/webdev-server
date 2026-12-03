import sanitizeHtml from "sanitize-html";
import { decodeHTML } from "entities";
import { ApiError } from "../Kambaz/apiError";

export function textField(value: unknown, label: string, maxLength: number) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length === 0) throw new ApiError(400, `${label} is required.`);
  if (text.length > maxLength) {
    throw new ApiError(400, `${label} must be ${maxLength} characters or fewer.`);
  }
  return text;
}

export function identifiers(value: unknown) {
  if (!Array.isArray(value) || value.length > 500 ||
      value.some((id) => typeof id !== "string" || !id || id.length > 128)) {
    throw new ApiError(400, "Invalid selection.");
  }
  return Array.from(new Set(value as string[]));
}

const allowedTags = [
  "p", "br", "strong", "b", "em", "i", "s", "u", "code", "pre",
  "blockquote", "ul", "ol", "li", "h2", "h3", "h4",
];

export function richText(value: unknown) {
  const source = textField(value, "Details", 24_000);
  const details = sanitizeHtml(source, {
    allowedTags,
    allowedAttributes: { ol: ["start"] },
  });
  const preview = decodeHTML(details.replace(/<\/?[a-z][^>]*>/gi, " "))
    .replace(/[\s\u200B-\u200D\uFEFF]+/g, " ")
    .trim();
  if (!preview) throw new ApiError(400, "Details are required.");
  return { details, preview };
}
