import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const entries = defineCollection({
  loader: glob({
    base: "./content/collections",
    pattern: "**/index.md",
    generateId: ({ entry }) => entry.replace(/\\/g, "/").replace(/\/index\.md$/, ""),
  }),
  schema: z.object({
    title: z.string().min(1),
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    description: z.string().min(1),
    coverImage: z.string().optional(),
    date: z.coerce.date().optional(),
  }),
});

export const collections = { entries };
