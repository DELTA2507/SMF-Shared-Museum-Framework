import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { getCollection, render } from "astro:content";
import { z } from "astro/zod";
import {
  collectionDefinitionSchema,
  customMetadataSchema,
  parseOrThrow,
  readJson,
  universalEntrySchema,
  type CollectionField,
} from "./metadata-schema";

export type { CollectionField } from "./metadata-schema";
export type CollectionInfo = z.infer<typeof collectionDefinitionSchema> & { slug: string };
export type ArchiveEntry = {
  collection: string;
  metadata: z.infer<typeof universalEntrySchema> & { custom: Record<string, unknown> };
  Content: Awaited<ReturnType<typeof render>>["Content"];
};

export type Archive = {
  collections: CollectionInfo[];
  entries: ArchiveEntry[];
};

function ensurePublicAsset(src: string, source: string): void {
  if (!src.startsWith("/") || src.startsWith("//") || src.includes("..")) {
    throw new Error(`Asset path in ${source} must be root-relative and stay within public/.`);
  }
}

export async function loadArchive(): Promise<Archive> {
  const root = process.cwd();
  const entriesFromAstro = await getCollection("entries");
  const collectionDirectories = await readdir(resolve(root, "content/collections"), {
    withFileTypes: true,
  });
  const collections: CollectionInfo[] = [];

  for (const directory of collectionDirectories.filter((item) => item.isDirectory())) {
    const source = `content/collections/${directory.name}/collection.json`;
    const parsed = parseOrThrow(collectionDefinitionSchema, await readJson(resolve(root, source)), source);
    collections.push({ ...parsed, slug: directory.name });
  }

  collections.sort((a, b) => a.title.localeCompare(b.title));
  const collectionBySlug = new Map(collections.map((collection) => [collection.slug, collection]));
  const entries: ArchiveEntry[] = [];
  const seenSlugs = new Set<string>();

  for (const entry of entriesFromAstro) {
    const [collectionSlug, entrySlug, ...unexpected] = entry.id.split("/");
    if (!collectionSlug || !entrySlug || unexpected.length > 0) {
      throw new Error(`Entry ID must be collection/entry: ${entry.id}`);
    }
    const collection = collectionBySlug.get(collectionSlug);
    if (!collection) throw new Error(`Entry ${entry.id} has no collection.json definition.`);
    if (entry.data.slug !== entrySlug) {
      throw new Error(`Entry ${entry.id} must use slug "${entrySlug}" in its frontmatter.`);
    }
    const key = `${collectionSlug}/${entrySlug}`;
    if (seenSlugs.has(key)) throw new Error(`Duplicate entry slug: ${key}`);
    seenSlugs.add(key);

    const source = `content/collections/${key}`;
    const data = await readJson(resolve(root, "content/collections", collectionSlug, entrySlug, "data.json"));
    const dataRecord = parseOrThrow(z.record(z.string(), z.unknown()), data, `${source}/data.json`);
    const metadata = parseOrThrow(
      universalEntrySchema,
      { ...entry.data, attachments: dataRecord.attachments ?? [] },
      source,
    );
    const custom = parseOrThrow(
      customMetadataSchema(collection.metadata as Record<string, CollectionField>),
      Object.fromEntries(Object.entries(dataRecord).filter(([name]) => name !== "attachments")),
      `${source}/data.json`,
    );

    for (const asset of [metadata.coverImage, ...metadata.attachments.map(({ src }) => src)].filter(
      (asset): asset is string => Boolean(asset),
    )) {
      ensurePublicAsset(asset, key);
      const publicPath = resolve(root, "public", asset.slice(1));
      try {
        await readFile(publicPath);
      } catch {
        throw new Error(`Missing public asset ${asset} referenced by ${key}.`);
      }
    }

    const { Content } = await render(entry);
    entries.push({ collection: collectionSlug, metadata: { ...metadata, custom }, Content });
  }

  entries.sort((a, b) => {
    const aDate = a.metadata.date?.getTime() ?? 0;
    const bDate = b.metadata.date?.getTime() ?? 0;
    return bDate - aDate || a.metadata.title.localeCompare(b.metadata.title);
  });

  return { collections, entries };
}

export function entriesForCollection(archive: Archive, slug: string): ArchiveEntry[] {
  return archive.entries.filter((entry) => entry.collection === slug);
}

export function collectionForSlug(archive: Archive, slug: string): CollectionInfo | undefined {
  return archive.collections.find((collection) => collection.slug === slug);
}
