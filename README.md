# MUHA AI

MUHA AI is an experimental, Russian-first AI chat built on Cloudflare Workers, Workers AI, and Durable Objects.

## Product direction

MUHA AI is a single general-purpose assistant. The previous virtual-company concept (30 role profiles, departments, simulated office activity, and task delegation) has been removed from the active interface and request flow.

## Current implementation

- Private access protected by the `OWNER_KEY` Worker secret.
- Persistent text conversation history stored in Durable Object SQLite.
- General chat powered by Meta Llama 4 Scout through Cloudflare Workers AI.
- Image generation powered by FLUX.1 [schnell] through Workers AI.
- Generated images are stored in Durable Object storage and can be reloaded with chat history.
- Responsive, mobile-first chat interface with a dedicated image-generation mode.

## Current limitations

This is an early prototype, not a feature-equivalent replacement for ChatGPT or Claude.

- No live web search or source citations are implemented yet. The assistant must not claim to know current information unless it has been checked elsewhere.
- Image understanding from user-uploaded images is not yet exposed in the interface.
- No PDF/document upload, voice input, speech output, user accounts, or multi-conversation history yet.
- Generated images are retained in the Durable Object until the chat is cleared. This is prototype storage, not a backup system.
- The model can make mistakes. Review important factual, medical, legal, financial, and technical answers.

## Architecture

- **Cloudflare Worker:** API routing and owner-key verification.
- **Workers AI:** Llama 4 Scout for chat and FLUX.1 [schnell] for image generation.
- **Durable Object SQLite:** chat history and generated image storage.
- **Static assets:** responsive web chat interface.

The active Cloudflare entry point is `src/index.js`; deployment configuration is `wrangler.jsonc`.

The repository retains legacy FastAPI/Render prototype files (`app.py`, `static/`, and `render.yaml`). They are not the active Cloudflare implementation.

## Deploy to Cloudflare

1. Open Cloudflare Dashboard → Workers & Pages → Create application → Workers Builds.
2. Connect GitHub and select `DanilVibe/dantube`, branch `main` (or your own branch).
3. Use the repository's `wrangler.jsonc` configuration.
4. Add a Worker secret named `OWNER_KEY` containing a long random value. Never commit this secret.
5. Confirm the Worker has the AI binding named `AI` and Durable Object binding `OFFICE`, as declared in `wrangler.jsonc`.
6. Open the deployed `workers.dev` URL and enter the owner key in the settings dialog.

For local development, install Wrangler and use `npx wrangler dev`. Keep local secrets in `.dev.vars`, which is ignored by Git.

## Privacy and configuration

Chat messages are sent to the configured Workers AI models and stored in Durable Object state. Generated images are stored in the same Durable Object. Do not submit passwords, payment details, private keys, or sensitive personal information.

| Setting | Purpose |
| --- | --- |
| `OWNER_KEY` | Required Worker secret |
| `AI` | Workers AI binding |
| `OFFICE` | Durable Object binding |
| `OPENAI_ENABLED` | Optional flag; must be exactly `true` to activate paid OpenAI chat. Disabled by default. |
| `OPENAI_API_KEY` | Optional Worker secret. Never commit it to Git. |
| `OPENAI_MODEL` | Optional model override; default is `gpt-6-luna`. |

## Optional OpenAI chat provider and budget guard

The Worker can use the OpenAI Responses API when both `OPENAI_ENABLED=true` and the `OPENAI_API_KEY` secret are configured. Otherwise, it continues using the existing Workers AI chat model. No paid OpenAI request is made by default.

The default OpenAI model is `gpt-6-luna`. The Worker records monthly input/output token usage in Durable Object storage and stops starting new OpenAI requests when its local estimate reaches a **$2.50 monthly ceiling**, leaving a $0.50 buffer against the owner's $3 target. The estimate uses the configured model's published standard token rates and actual usage returned by the API when available.

This is an application-level safeguard, not a guaranteed provider billing cap: provider prices can change, usage reporting can differ, and a request already in flight can complete after the preflight check. Configure a separate provider-side spending limit and alerts before enabling paid traffic. Web search, image APIs, and other paid tools are not included in this chat-only meter yet.

To activate later, add `OPENAI_API_KEY` as a Worker secret and set `OPENAI_ENABLED` to `true` in the Worker environment. Do not enable it until the provider-side spending controls are configured.

## Development checks

GitHub Actions checks Worker and frontend JavaScript syntax, runs the task-queue recovery and state-retention unit tests, and runs a Wrangler dry-run build. These checks do not deploy the Worker or prove that the Cloudflare account has available AI quota or that model inference succeeds.

## License

MIT. See [LICENSE](LICENSE).
