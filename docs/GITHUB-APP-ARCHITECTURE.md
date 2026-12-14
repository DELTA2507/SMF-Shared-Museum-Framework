# SADF GitHub integration

Each deployment uses the official shared SADF GitHub App, its own repository ID, Vercel project, session key, and browser sessions. Repository content is read from and committed directly to that repository. There is no SADF content server or database.

## Authentication flow

The CMS uses GitHub App Device Flow. The App's Client ID starts the flow; no client secret, private key, callback, or webhook is used.

1. `POST /api/auth/device/start` checks the request origin and asks GitHub for a device code.
2. The server stores the device code in a short-lived AES-GCM encrypted, HttpOnly cookie. The response contains only the user code, GitHub verification URL, expiry, and polling interval.
3. The admin UI opens GitHub's device verification page and displays the user code. `POST /api/auth/device/poll` polls GitHub from the server at the required interval; the device code never reaches browser JavaScript.
4. The token exchange includes `GITHUB_REPOSITORY_ID`. The server then obtains the GitHub user, confirms the repo ID, confirms the SADF App's repository installation is accessible to that user, checks the installation's repository list and write permission, and checks the user's repository write permission.
5. On success, the server stores the user access token in an encrypted, host-only, Secure, HttpOnly, SameSite=Strict cookie. It does not request `offline_access`; sessions expire at the GitHub token expiry or after eight hours, whichever comes first.

GitHub user tokens only grant permissions that both the user and the App have. The repository ID restriction is an additional limit; the server still verifies the returned repository ID and routes every API request only to that configured repository. [GitHub App user tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)

The start and poll requests, logout, commits, and uploads require the configured same-origin `Origin`. Session cookies have no `Domain` attribute. Request payloads cannot choose a repository, branch, or unrestricted path.

## Repository API

`GitHubContentRepository` implements the content persistence contract with GitHub's REST API:

- Read the configured repo by numeric repository ID, then use its verified full name and default branch.
- Read the branch ref, commit tree, and allowed file contents. Collection listing is built from the repository tree.
- Entry creation and updates validate Markdown frontmatter, `data.json`, and the collection's `collection.json` schema before writing.
- Uploads accept PNG, JPEG, WebP, and GIF files up to 2.5 MB. The server checks extension and file signature and stores them under `public/images/`.
- Paths are limited to `content/collections/{collection}/collection.json`, `content/collections/{collection}/{entry}/index.md`, `data.json`, and `public/images/*`. Traversal, dot paths, source files, workflows, environment files, and code are rejected.
- Each save checks the branch HEAD and each changed file SHA. It creates blobs, one tree, one commit, then advances the branch without force. A moved branch or stale file SHA returns a conflict. Entry deletion removes `index.md` and `data.json` in one commit. Image deletion is disabled in the CMS.

GitHub's Contents permission supports content read/write. Git Data endpoints support one atomic commit for multiple paths. [GitHub repository contents API](https://docs.github.com/en/rest/repos/contents), [Git trees API](https://docs.github.com/en/rest/git/trees), [Git references API](https://docs.github.com/en/rest/git/refs)

The App requires Repository `Contents: Read & Write` and `Metadata: Read-only`. It needs no private key, client secret, webhook, organization, administration, workflow, or account permission for this flow.

## Environment

Every deployment needs these server-side values:

| Variable | Use |
| --- | --- |
| `GITHUB_APP_CLIENT_ID` | Client ID from the official GitHub App settings. |
| `GITHUB_REPOSITORY_ID` | Numeric ID of this deployment's repository. |
| `SITE_URL` | Exact site origin, such as the origin selected for local or production deployment. |
| `SESSION_SECRET` | At least 32 random bytes encoded as base64url; generate a separate value per deployment. |

Copy `.env.example` to `.env.local` for development. Vercel values belong in each project's server-only environment settings. Never use a `PUBLIC_` prefix, publish `.env.local`, or place credentials in browser code. No callback, setup, or webhook URL is required for Device Flow.

## Deployment and verification status

The official `@astrojs/vercel` adapter serves the public site as prerendered pages and builds `/admin` and API endpoints as serverless routes. Each fork can be deployed as an independent Vercel project.

Automated checks cover content metadata validation, repository path restrictions, and cookie encryption. A successful build or local test does not prove access to a real GitHub App installation. Complete the live flow with a separately selected test repository before enabling the CMS for production.
