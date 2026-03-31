# PyClass Lab (Python in the Browser)

A static mini-site for teaching Python directly in the browser.

## What this includes

- Browser-only Python execution using Pyodide (no app backend needed)
- VSCode-like classroom layout:
  - Left: virtual file explorer stored in browser localStorage
  - Center: Python editor with syntax highlighting (Ace Editor)
  - Bottom: output console and stdin queue for `input()`
- IDE controls:
  - `Run` executes the active file
  - `Save` exports the full project as JSON
  - `Load` imports a saved project JSON
  - `Delete` removes the active file/folder

## Files

- `index.html` UI shell + CDN libraries
- `styles.css` responsive IDE styling
- `app.js` app logic (VFS, editor, runtime, import/export, audit)

## Local run

Because this uses browser module loading and CDN scripts, serve it with any static server:

```powershell
# Example from this folder
npx serve .
```

Then open the local URL.

## CDN deployment

Deploy these files to any static host:

- Cloudflare Pages
- Netlify
- Vercel static
- AWS S3 + CloudFront
- Azure Static Web Apps

## Security control for registered users (static-friendly)

Important: pure client-side auth checks are not secure by themselves.
Use one of these real enforcement patterns in front of your static site:

1. Cloudflare Access in front of your CDN site
2. CloudFront signed cookies/URLs + Cognito or external IdP
3. Netlify Identity + gated routes
4. Azure Entra ID with Static Web Apps auth rules

In `index.html`, set:

```html
window.APP_CONFIG = {
  requireAuth: true,
  authProvider: "your-provider",
  auditLogEndpoint: "https://your-edge-endpoint.example/log",
  appName: "PyClass Lab"
};
```

Your auth flow should populate:

```js
localStorage.setItem("pyclasslab.user", JSON.stringify({
  id: "student-123",
  isRegistered: true,
  email: "student@example.edu"
}));
```

## Audit log (static + edge)

The app can send audit events via `fetch` to `auditLogEndpoint`.
Recommended implementation:

- Edge function/worker receives POST logs
- Worker validates auth token/session claims
- Worker writes logs to a database or object storage

Logged events currently include:

- Session start
- Run / run errors
- File/folder create/delete
- Project import/export

## Stretch goal: `pip` packages in browser

Not implemented yet (as requested). For next phase, use Pyodide package loading:

- Built-in: `micropip.install(...)`
- Requires CORS-accessible wheels / package hosts
- Some CPython packages with native extensions are not supported in browser

## Notes

- Student files are stored in local browser storage, per browser profile.
- `Save`/`Load` is the portability path between machines.
- First load may take longer while Pyodide downloads.