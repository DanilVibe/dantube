# Contributing to MUHA AI COMPANY

Thanks for your interest in the project. MUHA is an experimental Cloudflare Workers prototype; please read the README and current limitations before proposing changes.

## Workflow
1. Search existing issues before opening a new one.
2. For a substantial change, open an issue first and describe the problem and intended behavior.
3. Keep pull requests focused and explain how you tested them.
4. Do not commit API keys, owner keys, account credentials, or real user data.

## Local checks
Use Node.js 22 or later. Run `node --check src/index.js`. For the full CI-equivalent check, run the task queue and state-limit tests and a Wrangler dry-run build as described in the workflow under `.github/workflows/ci.yml`.

## Safety and scope
Use test data and a development Cloudflare environment. Do not run destructive operations against a live Durable Object. Do not claim that simulated office activity represents independent autonomous agents; document actual behavior and limitations.
