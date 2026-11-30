# GitHub connection setup

The Next.js app in `src/` provides a development GitHub App sign-in and session-only repository selection. The HTML prototype remains in `prototype/`.

1. Register a GitHub App. Set its callback URL to `http://localhost:3000/api/auth/callback` and grant repository Contents and Issues read-only permissions. Install the app on the repositories to connect; organization installations may need administrator approval.
2. Run `npm install`. Fill in the untracked `.env` file (or copy `.env.sample` to `.env`) with:

   ```dotenv
   BASE_URL=http://localhost:3000
   GITHUB_CLIENT_ID=your-app-client-id
   GITHUB_CLIENT_SECRET=your-app-client-secret
   GITHUB_APP_SLUG=your-app-slug
   ```

3. Run `npm run dev` and visit `http://localhost:3000`. Sign in, install or configure the app if necessary, refresh, and select a repository.

The GitHub App user token and selected repository are kept in server memory only; they expire within eight hours or on restart. GitHub access is checked again when listing or selecting repositories. This development setup is not suitable for multi-instance or production deployment: durable encrypted credentials, session storage, and operational controls are still needed. It does not yet connect the selected repository to the worker, list issues, or queue runs. No repository code is executed. Use HTTPS for non-local deployments; `BASE_URL` must be the exact public origin.
