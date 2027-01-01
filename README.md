# MUHA AI COMPANY

MUHA AI COMPANY is an experimental, owner-operated AI workspace built on Cloudflare Workers, Workers AI, and Durable Objects. It combines a Russian-language AI CEO chat, task orchestration, a persistent task journal, and a 3D office interface.

> **Project status:** experimental prototype under active development. It is not a production-ready autonomous company and is not equivalent to ChatGPT, Claude, or a fully independent multi-agent platform.

## Current capabilities

- Private owner access protected by the `OWNER_KEY` Worker secret.
- AI CEO chat powered by Cloudflare Workers AI.
- Task intake and persistent task history in a Durable Object SQLite database.
- A durable alarm-backed task queue that resumes queued or interrupted tasks after a Worker isolate restart.
- For each task, the AI CEO creates a short plan and assigns up to three role-based specialist prompts.
- A final model call combines the specialist outputs into a report.
- Website tasks can produce a downloadable single-file HTML artifact when the generated document passes basic structural checks.
- A 3D office interface shows the 30-role roster across seven departments.

## Important architecture limits

The 30 listed employees are **role profiles**, not 30 independent, continuously running AI agents. The current implementation calls one configured Workers AI model sequentially with different role prompts. There is no independent agent memory, separate model session per employee, autonomous background workforce, web search, code execution, or access to the owner's external accounts.

The 3D staff movement and ambient office messages are visual simulation. They are not evidence that an agent is working. Real task status is based on the task-processing code and stored results.

The application does not publish generated websites or perform external actions such as purchases, sending messages, account changes, or deployments. Generated files and reports require owner review.

The stored state is bounded to the newest 100 tasks, 200 activity entries, and 80 chat messages. Generated HTML files are stored under separate Durable Object keys and removed when their task is deleted or pruned. This limits growth of the shared state record, but it is not an archival or backup system.

Task execution is sequential per Durable Object and driven by persisted alarms rather than an in-memory promise queue. If an execution is interrupted, a non-terminal task is retried from the beginning after a 45-minute progress lease expires. A still-active task is not started twice just because a watchdog alarm fires. Because model calls are external operations, a crash during inference can cause that inference to be repeated; this is at-least-once recovery, not exactly-once execution.

## Architecture

- **Cloudflare Worker:** API routing and owner-key verification.
- **Workers AI:** model inference using `@cf/meta/llama-3.1-8b-instruct-fast`.
- **Durable Object SQLite:** persistent office state, task history, chat, and artifacts.
- **Static assets:** responsive web interface and Three.js 3D office.

The active Cloudflare entry point is `src/index.js`; deployment configuration is `wrangler.jsonc`.

The repository also retains an older FastAPI/Render prototype (`app.py`, `static/`, and `render.yaml`). Those files are not the active Cloudflare implementation and are not the recommended deployment path.

## Deploy to Cloudflare

1. Open Cloudflare Dashboard → Workers & Pages → Create application → Workers Builds.
2. Connect GitHub and select `DanilVibe/dantube`, branch `main` (or your own test branch).
3. Use the repository's `wrangler.jsonc` configuration.
4. Add a Worker secret named `OWNER_KEY` containing a long random value. Never commit this secret.
5. Confirm the Worker has the AI binding named `AI` and Durable Object binding `OFFICE`, as declared in `wrangler.jsonc`.
6. Open the deployed `workers.dev` URL and enter the owner key in the access panel.

For local development, install Wrangler and use `npx wrangler dev`. Keep local secrets in `.dev.vars`, which is ignored by Git.

## Configuration and privacy

| Setting | Purpose |
| --- | --- |
| `OWNER_KEY` | Required Worker secret for protected API routes |
| `AI` | Workers AI binding declared in `wrangler.jsonc` |
| `OFFICE` | Durable Object binding declared in `wrangler.jsonc` |

The browser stores the owner key in local storage on the device where it is entered. Do not use a shared or untrusted device. Do not share screenshots containing the key.

Task text and chat messages are sent to the configured Workers AI model for processing and stored in the Durable Object state. Do not submit passwords, payment details, private keys, or sensitive personal information.

## Development checks

GitHub Actions checks Worker and frontend JavaScript syntax, runs the task-queue recovery and state-retention unit tests with Node.js, and runs a Wrangler dry-run build. These checks do not deploy the Worker and do not prove that the Cloudflare account has the required bindings, secrets, or available AI quota.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).
