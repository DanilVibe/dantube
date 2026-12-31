# MUHA AI COMPANY — Cloudflare edition

This repository is configured for Cloudflare Workers Builds (Git-connected deployment).

## Included
- Three.js 3D headquarters UI, mobile responsive.
- 30-role roster across 7 departments.
- AI CEO task planning and delegation to specialist roles.
- Specialist reports and CEO synthesis using Cloudflare Workers AI.
- Durable Object SQLite storage for task history and activity.
- Owner-key protection for API actions.

## Deploy
1. In Cloudflare Dashboard open Workers & Pages → Create application → Workers Builds.
2. Connect GitHub and select DanilVibe/dantube, branch main.
3. Deploy using the repository's `wrangler.jsonc`.
4. In the deployed Worker settings, add a secret named `OWNER_KEY` with a long random value. Do not publish or share it.
5. Confirm the Worker has the AI binding named `AI` (declared in wrangler.jsonc). The model is `@cf/meta/llama-3.1-8b-instruct-fast`.
6. Open the `workers.dev` URL and enter the OWNER_KEY in the Owner Access box.

No Render service is used. No Render config is required for this deployment.

## Important limits
This is event-driven AI orchestration: agents run when the owner submits a task. It does not keep 30 model sessions running continuously. A CEO plans each task, up to three specialist agents produce work, and the CEO combines the reports. Cloudflare Workers AI has a daily free allocation; requests stop when the account's free quota is exhausted. Check the current dashboard for usage and billing.

The app does not execute external actions such as purchases, publishing, sending messages, account changes, or destructive operations. It produces plans and deliverables for owner review.
