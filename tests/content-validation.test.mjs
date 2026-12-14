import assert from "node:assert/strict";
import { test } from "node:test";
import { validateEntryPayload } from "../src/lib/metadata-schema.ts";
import { isAllowedRepositoryPath } from "../src/lib/repository-path.ts";

const collection = {
  title: "Shared stories",
  description: "Stories held together by a community.",
  metadata: {
    place: { type: "string", required: true },
    year: { type: "number", required: true },
    theme: { type: "enum", options: ["care", "change"], required: true },
    voices: { type: "string[]", required: false },
  },
};

function markdown(slug = "shared-table") {
  return `---\ntitle: "The shared table"\nslug: "${slug}"\ndescription: "A neighborhood table."\n---\n\nA story held in common.`;
}

test("validates universal and collection-specific entry metadata", () => {
  const result = validateEntryPayload(markdown(), {
    place: "Northside",
    year: 1998,
    theme: "care",
    voices: ["Mara Ellis"],
    attachments: [],
  }, collection, "shared-table");

  assert.equal(result.metadata.slug, "shared-table");
  assert.equal(result.custom.place, "Northside");
  assert.equal(result.custom.year, 1998);
});

test("rejects missing required collection metadata", () => {
  assert.throws(() => validateEntryPayload(markdown(), { place: "Northside", theme: "care" }, collection, "shared-table"));
});

test("rejects metadata outside the collection schema", () => {
  assert.throws(() => validateEntryPayload(markdown(), {
    place: "Northside",
    year: 1998,
    theme: "care",
    inventedField: true,
  }, collection, "shared-table"));
});

test("rejects entry slugs that do not match the entry folder", () => {
  assert.throws(() => validateEntryPayload(markdown("other-entry"), {
    place: "Northside",
    year: 1998,
    theme: "care",
  }, collection, "shared-table"));
});

test("repository paths allow content and media but reject traversal and source files", () => {
  assert.equal(isAllowedRepositoryPath("content/collections/stories/entry/index.md"), true);
  assert.equal(isAllowedRepositoryPath("public/images/story-photo.webp"), true);
  assert.equal(isAllowedRepositoryPath("content/collections/../package.json"), false);
  assert.equal(isAllowedRepositoryPath("src/pages/index.astro"), false);
  assert.equal(isAllowedRepositoryPath(".github/workflows/deploy.yml"), false);
});
