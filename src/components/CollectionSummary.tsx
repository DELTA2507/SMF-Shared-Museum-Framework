interface Props {
  collections: number;
  entries: number;
}

export default function CollectionSummary({ collections, entries }: Props) {
  return (
    <p className="archive-summary" aria-label={`${collections} collections and ${entries} stories`}>
      <span>{String(collections).padStart(2, "0")}</span> collections
      <span className="summary-divider" aria-hidden="true">/</span>
      <span>{String(entries).padStart(2, "0")}</span> stories
    </p>
  );
}
