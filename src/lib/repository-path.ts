const collectionSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const entrySlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const imagePathPattern = /^public\/images\/[a-z0-9][a-z0-9._-]*\.(?:png|jpe?g|webp|gif)$/i;

export function isAllowedRepositoryPath(path: string): boolean {
  if (
    path.includes("\\") || path.startsWith("/") || path.includes("..") ||
    path.split("/").some((segment) => !segment || segment.startsWith("."))
  ) return false;

  const parts = path.split("/");
  const isCollectionFile = parts.length === 4 && parts[0] === "content" && parts[1] === "collections" &&
    collectionSlugPattern.test(parts[2]!) && parts[3] === "collection.json";
  const isEntryFile = parts.length === 5 && parts[0] === "content" && parts[1] === "collections" &&
    collectionSlugPattern.test(parts[2]!) && entrySlugPattern.test(parts[3]!) &&
    ["index.md", "data.json"].includes(parts[4]!);
  return isCollectionFile || isEntryFile || imagePathPattern.test(path);
}

export function isConfiguredRepositorySession(sessionRepositoryId: number | string, configuredRepositoryId: string): boolean {
  return String(sessionRepositoryId) === configuredRepositoryId;
}
