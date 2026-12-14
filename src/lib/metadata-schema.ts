import { readFile } from "node:fs/promises";
import { z } from "astro/zod";
import { parseFrontmatter } from "astro/markdown";

export const collectionFieldSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("string"), required: z.boolean().default(false) }),
  z.object({ type: z.literal("number"), required: z.boolean().default(false) }),
  z.object({ type: z.literal("boolean"), required: z.boolean().default(false) }),
  z.object({ type: z.literal("date"), required: z.boolean().default(false) }),
  z.object({
    type: z.literal("enum"),
    options: z.array(z.string()).min(1),
    required: z.boolean().default(false),
  }),
  z.object({ type: z.literal("string[]"), required: z.boolean().default(false) }),
]);

export const collectionDefinitionSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
  metadata: z.record(z.string(), collectionFieldSchema).default({}),
});

export const universalEntrySchema = z.object({
  title: z.string().min(1),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  description: z.string().min(1),
  coverImage: z.string().optional(),
  date: z.coerce.date().optional(),
  attachments: z
    .array(z.object({ src: z.string().min(1), alt: z.string().min(1) }))
    .default([]),
}).strict();

export type CollectionField = z.infer<typeof collectionFieldSchema>;
export type CollectionDefinition = z.infer<typeof collectionDefinitionSchema>;
export type UniversalEntry = z.infer<typeof universalEntrySchema>;

export function customMetadataSchema(fields: Record<string, CollectionField>) {
  const shape: Record<string, z.ZodType> = {};

  for (const [name, field] of Object.entries(fields)) {
    const base = field.type === "string" || field.type === "enum"
      ? field.type === "enum"
        ? z.enum(field.options as [string, ...string[]])
        : z.string()
      : field.type === "number"
        ? z.number()
        : field.type === "boolean"
          ? z.boolean()
          : field.type === "date"
            ? z.coerce.date()
            : z.array(z.string());
    shape[name] = field.required ? base : base.optional();
  }

  return z.object(shape).strict();
}

export function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, source: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid archive data in ${source}: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

export function validateEntryPayload(
  markdown: string,
  rawMetadata: unknown,
  rawCollection: unknown,
  expectedSlug?: string,
) {
  const collection = parseOrThrow(collectionDefinitionSchema, rawCollection, "collection.json");
  const dataRecord = parseOrThrow(z.record(z.string(), z.unknown()), rawMetadata, "data.json");
  let frontmatter: unknown;

  try {
    frontmatter = parseFrontmatter(markdown).frontmatter;
  } catch {
    throw new Error("Entry Markdown has invalid frontmatter.");
  }

  const universal = parseOrThrow(
    universalEntrySchema,
    { ...(frontmatter as Record<string, unknown>), attachments: dataRecord.attachments ?? [] },
    "entry frontmatter and attachments",
  );
  if (expectedSlug && universal.slug !== expectedSlug) {
    throw new Error(`Entry slug must match its folder: ${expectedSlug}.`);
  }
  const custom = parseOrThrow(
    customMetadataSchema(collection.metadata),
    Object.fromEntries(Object.entries(dataRecord).filter(([name]) => name !== "attachments")),
    "entry data.json",
  );

  return { collection, metadata: universal, custom };
}
