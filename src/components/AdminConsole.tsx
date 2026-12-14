import { useCallback, useEffect, useState } from "react";
import { pendingPollInterval } from "../lib/device-flow";
import { githubAppInstallUrl } from "../lib/github-app";

type SessionView = {
  authenticated: true;
  user: { login: string; name: string | null };
  repository: string;
  expiresAt: number;
};

type DeviceView = {
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  intervalSeconds: number;
};

type RepositoryTree = {
  repository: string;
  branch: string;
  head: string;
  collections: Array<{ slug: string; entries: string[] }>;
};

type EditorState = {
  slug: string;
  title: string;
  description: string;
  body: string;
  dataText: string;
  frontmatter: Record<string, unknown>;
  markdownSha?: string;
  metadataSha?: string;
  head: string;
  isNew: boolean;
};

interface Props {
  initialSession: SessionView | null;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...init?.headers },
  });
  const body = await response.json().catch(() => ({})) as T & { message?: string };
  if (!response.ok) {
    const intervalSeconds = pendingPollInterval(
      response.status,
      body as { status?: string; intervalSeconds?: number },
      response.headers.get("Retry-After"),
    );
    if (intervalSeconds !== undefined) return { ...body, intervalSeconds };
    if (response.status === 401) window.dispatchEvent(new Event("sadf:reauthenticate"));
    throw new Error(body.message ?? `Request failed (${response.status}).`);
  }
  return body;
}

function markdownSource(editor: EditorState): string {
  const allowedKeys = ["title", "slug", "description", "coverImage", "date"];
  const frontmatter: Record<string, unknown> = {
    ...Object.fromEntries(Object.entries(editor.frontmatter).filter(([key]) => allowedKeys.includes(key))),
    title: editor.title,
    slug: editor.slug,
    description: editor.description,
  };
  const rows = Object.entries(frontmatter).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  return `---\n${rows.join("\n")}\n---\n\n${editor.body}`;
}

export default function AdminConsole({ initialSession }: Props) {
  const [session, setSession] = useState<SessionView | null>(initialSession);
  const [device, setDevice] = useState<DeviceView | null>(null);
  const [tree, setTree] = useState<RepositoryTree | null>(null);
  const [selectedCollection, setSelectedCollection] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [loading, setLoading] = useState(Boolean(initialSession));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadTree = useCallback(async () => {
    const current = await requestJson<RepositoryTree>("/api/repository/tree");
    setTree(current);
    setSelectedCollection((previous) => current.collections.some(({ slug }) => slug === previous)
      ? previous
      : current.collections[0]?.slug ?? "");
    return current;
  }, []);

  useEffect(() => {
    if (!session) {
      setLoading(false);
      return;
    }
    void loadTree().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "Could not load the repository.");
      setSession(null);
    }).finally(() => setLoading(false));
  }, [session?.repository, loadTree]);

  useEffect(() => {
    const reauthenticate = () => {
      setSession(null);
      setTree(null);
      setEditor(null);
      setDevice(null);
    };
    window.addEventListener("sadf:reauthenticate", reauthenticate);
    return () => window.removeEventListener("sadf:reauthenticate", reauthenticate);
  }, []);

  const pollDevice = useCallback(async () => {
    try {
      const result = await requestJson<{
        status?: string;
        intervalSeconds?: number;
        user?: SessionView["user"];
        repository?: string;
        expiresAt?: number;
      }>("/api/auth/device/poll", { method: "POST", body: "{}" });
      if (result.status === "authenticated" && result.user && result.repository && result.expiresAt) {
        setDevice(null);
        setSession({ authenticated: true, user: result.user, repository: result.repository, expiresAt: result.expiresAt });
        setNotice("GitHub account connected to the configured repository.");
        setError("");
        return;
      }
      setDevice((current) => current ? { ...current, intervalSeconds: result.intervalSeconds ?? current.intervalSeconds } : null);
    } catch (cause) {
      setDevice(null);
      setError(cause instanceof Error ? cause.message : "GitHub authorization failed.");
    }
  }, []);

  useEffect(() => {
    if (!device) return;
    const delay = Math.max(1, device.intervalSeconds) * 1000;
    const timer = window.setTimeout(() => void pollDevice(), delay);
    return () => window.clearTimeout(timer);
  }, [device, pollDevice]);

  const startSignIn = async () => {
    setError("");
    setNotice("");
    try {
      const result = await requestJson<DeviceView>("/api/auth/device/start", { method: "POST", body: "{}" });
      setDevice(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start GitHub sign-in.");
    }
  };

  const cancelSignIn = async () => {
    try {
      await requestJson("/api/auth/device/cancel", { method: "POST", body: "{}" });
      setDevice(null);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel sign-in.");
    }
  };

  const openEntry = async (collection: string, entry: string) => {
    setError("");
    setNotice("");
    try {
      const result = await requestJson<{
        slug: string;
        title?: string;
        description?: string;
        body: string;
        dataText: string;
        frontmatter: Record<string, unknown>;
        markdownSha: string;
        metadataSha: string;
        head: string;
      }>(`/api/repository/entry?collection=${encodeURIComponent(collection)}&entry=${encodeURIComponent(entry)}`);
      setSelectedCollection(collection);
      setEditor({
        slug: result.slug ?? entry,
        title: String(result.frontmatter.title ?? ""),
        description: String(result.frontmatter.description ?? ""),
        body: result.body,
        dataText: result.dataText,
        frontmatter: result.frontmatter,
        markdownSha: result.markdownSha,
        metadataSha: result.metadataSha,
        head: result.head,
        isNew: false,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load this entry.");
    }
  };

  const newEntry = () => {
    if (!selectedCollection) return;
    setEditor({
      slug: "",
      title: "",
      description: "",
      body: "",
      dataText: "{}",
      frontmatter: {},
      head: tree?.head ?? "",
      isNew: true,
    });
    setError("");
    setNotice("");
  };

  const saveEntry = async () => {
    if (!editor || !selectedCollection) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      JSON.parse(editor.dataText) as unknown;
      const prefix = `content/collections/${selectedCollection}/${editor.slug}`;
      const changes = [
        {
          path: `${prefix}/index.md`,
          operation: "upsert" as const,
          content: markdownSource(editor),
          encoding: "utf-8" as const,
          ...(editor.markdownSha ? { expectedSha: editor.markdownSha } : {}),
        },
        {
          path: `${prefix}/data.json`,
          operation: "upsert" as const,
          content: editor.dataText,
          encoding: "utf-8" as const,
          ...(editor.metadataSha ? { expectedSha: editor.metadataSha } : {}),
        },
      ];
      await requestJson("/api/repository/commit", {
        method: "POST",
        body: JSON.stringify({
          message: `${editor.isNew ? "Add" : "Update"} entry: ${editor.slug}`,
          expectedHead: editor.head,
          changes,
        }),
      });
      setNotice("Entry committed to GitHub.");
      const updatedTree = await loadTree();
      await openEntry(selectedCollection, editor.slug);
      setEditor((current) => current ? { ...current, head: updatedTree.head, isNew: false } : null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the entry.");
    } finally {
      setSaving(false);
    }
  };

  const deleteEntry = async () => {
    if (!editor || editor.isNew || !editor.markdownSha || !editor.metadataSha || !selectedCollection) return;
    if (!window.confirm(`Delete “${editor.title}” from the repository?`)) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await requestJson("/api/repository/commit", {
        method: "POST",
        body: JSON.stringify({
          message: `Delete entry: ${editor.slug}`,
          expectedHead: editor.head,
          changes: [
            { path: `content/collections/${selectedCollection}/${editor.slug}/index.md`, operation: "delete", expectedSha: editor.markdownSha },
            { path: `content/collections/${selectedCollection}/${editor.slug}/data.json`, operation: "delete", expectedSha: editor.metadataSha },
          ],
        }),
      });
      setEditor(null);
      setNotice("Entry deleted and committed to GitHub.");
      await loadTree();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the entry.");
    } finally {
      setSaving(false);
    }
  };

  const uploadImage = async (file: File | undefined) => {
    if (!file || !tree) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.set("image", file);
      form.set("expectedHead", tree.head);
      const result = await requestJson<{ path: string; revision: string }>("/api/repository/media", {
        method: "POST",
        body: form,
      });
      setEditor((current) => current ? {
        ...current,
        body: `${current.body.trimEnd()}\n\n![${file.name.replace(/[\[\]]/g, "")}](${result.path})\n`,
        head: result.revision,
      } : null);
      setNotice(`Image committed at ${result.path}. The Markdown reference was added to the entry.`);
      await loadTree();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload this image.");
    } finally {
      setSaving(false);
    }
  };

  const signOut = async () => {
    try {
      await requestJson("/api/auth/logout", { method: "POST", body: "{}" });
    } finally {
      setSession(null);
      setTree(null);
      setEditor(null);
      setNotice("Signed out.");
    }
  };

  const currentEntries = tree?.collections.find(({ slug }) => slug === selectedCollection)?.entries ?? [];

  return (
    <div className="admin-console">
      {error && <p className="admin-alert error" role="alert">{error}</p>}
      {notice && <p className="admin-alert success" role="status">{notice}</p>}

      {!session ? (
        <section className="admin-card auth-card">
          <p className="eyebrow">GitHub access</p>
          <h2>Connect the archive repository</h2>
          <p>First install the GitHub App for this repository. Then connect with an account that can write to it.</p>
          {device ? (
            <div className="device-code-panel">
              <p>Open GitHub and enter this one-time code:</p>
              <code className="device-code">{device.userCode}</code>
              <a href={device.verificationUri} target="_blank" rel="noreferrer">Open GitHub device verification ↗</a>
              <p className="muted">This page checks authorization every {device.intervalSeconds} seconds. The code expires in about {Math.max(0, Math.ceil((device.expiresAt - Date.now()) / 60000))} minutes.</p>
              <button className="button secondary" type="button" onClick={() => void cancelSignIn()}>Cancel sign-in</button>
            </div>
          ) : (
            <div className="auth-actions">
              <a className="button secondary" href={githubAppInstallUrl} target="_blank" rel="noopener noreferrer">
                Install SADF GitHub App ↗
              </a>
              <button className="button primary" type="button" onClick={startSignIn}>Continue with GitHub</button>
              <p className="muted">On GitHub, select this deployment’s repository and approve the installation. Then return here to connect your account.</p>
            </div>
          )}
        </section>
      ) : (
        <>
          <section className="admin-card connection-card">
            <div>
              <p className="eyebrow">Connected repository</p>
              <h2>{session.repository}</h2>
              <p>Signed in as <strong>{session.user.login}</strong>. Session expires {new Date(session.expiresAt).toLocaleTimeString()}.</p>
            </div>
            <button className="button secondary" type="button" onClick={signOut}>Sign out</button>
          </section>

          {loading ? <p>Loading repository content…</p> : tree && (
            <div className="admin-workspace">
              <aside className="admin-card collection-panel">
                <div className="panel-heading">
                  <div><p className="eyebrow">Repository content</p><h2>Collections</h2></div>
                  <button className="button primary compact" type="button" disabled={!selectedCollection || saving} onClick={newEntry}>New entry</button>
                </div>
                <label className="field-label" htmlFor="collection-select">Collection</label>
                <select id="collection-select" value={selectedCollection} onChange={(event) => { setSelectedCollection(event.target.value); setEditor(null); }}>
                  {tree.collections.map((collection) => <option value={collection.slug}>{collection.slug}</option>)}
                </select>
                <ul className="entry-select-list">
                  {currentEntries.map((slug) => (
                    <li key={slug}>
                      <button type="button" className={editor?.slug === slug ? "selected" : ""} onClick={() => void openEntry(selectedCollection, slug)}>{slug}</button>
                    </li>
                  ))}
                </ul>
                {currentEntries.length === 0 && <p className="muted">No entries in this collection yet.</p>}
              </aside>

              <section className="admin-card editor-panel">
                {editor ? (
                  <>
                    <div className="panel-heading">
                      <div><p className="eyebrow">{editor.isNew ? "Create entry" : "Edit entry"}</p><h2>{editor.title || "Untitled entry"}</h2></div>
                      <div className="button-row">
                        {!editor.isNew && <button className="button danger" type="button" disabled={saving} onClick={() => void deleteEntry()}>Delete</button>}
                        <button className="button primary" type="button" disabled={saving || !editor.slug || !editor.title || !editor.description} onClick={() => void saveEntry()}>{saving ? "Saving…" : "Save to GitHub"}</button>
                      </div>
                    </div>
                    <div className="editor-fields">
                      <label className="field-label">Title<input value={editor.title} onChange={(event) => setEditor({ ...editor, title: event.target.value })} /></label>
                      <label className="field-label">Slug<input value={editor.slug} disabled={!editor.isNew} onChange={(event) => setEditor({ ...editor, slug: event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") })} /></label>
                      <label className="field-label full-width">Description<input value={editor.description} onChange={(event) => setEditor({ ...editor, description: event.target.value })} /></label>
                      <label className="field-label full-width">Markdown body<textarea rows={12} value={editor.body} onChange={(event) => setEditor({ ...editor, body: event.target.value })} /></label>
                      <label className="field-label full-width">Collection metadata JSON<textarea rows={8} spellCheck={false} value={editor.dataText} onChange={(event) => setEditor({ ...editor, dataText: event.target.value })} /></label>
                    </div>
                    <div className="upload-row">
                      <label className="button secondary upload-button">Upload image
                        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={saving} onChange={(event) => { void uploadImage(event.target.files?.[0]); event.currentTarget.value = ""; }} />
                      </label>
                      <span className="muted">PNG, JPEG, WebP, or GIF; max 2.5 MB. Upload creates its own Git commit.</span>
                    </div>
                  </>
                ) : (
                  <div className="empty-editor"><p className="eyebrow">Entry editor</p><h2>Choose an entry or start a new one.</h2><p>Changes are validated and committed directly to this repository.</p></div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
