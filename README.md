# SKY Studio

React / Express / tRPC / Drizzle starter, adapted from the Sandbox web-db-user template.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm check` / `pnpm test`: types and application tests.

## Free self-hosted Qwen Concierge

SKY uses only a self-hosted Qwen model through Ollama's OpenAI-compatible endpoint. It does not call Hugging Face or a managed LLM fallback. The default compose setup uses the `sky-qwen-guide` model built from `qwen3:4b` in `ollama/Modelfile`.

```bash
docker compose -f docker-compose.ollama.yml up -d
docker compose -f docker-compose.ollama.yml exec ollama ollama pull qwen3:4b
docker compose -f docker-compose.ollama.yml exec ollama ollama create sky-qwen-guide -f /sky-ollama/Modelfile
```

The SKY service connects with:

```env
QWEN_BASE_URL=http://ollama:11434/v1/chat/completions
QWEN_MODEL=sky-qwen-guide
QWEN_ALLOW_LOCAL_HTTP=true
```

The local HTTP exception applies only to supported controlled local service names. Public Qwen endpoints require HTTPS and host-enforced authentication or protected networking; an Ollama API key alone does not secure its listener. The recipe does not prove a trained model is deployed.

Self-hosting avoids per-token model-provider charges within the selected host allowance. CPU, RAM, storage, bandwidth and response budgets still limit service. SKY attempts a context-bound credit return after a failed funded Concierge turn and reports whether it was returned, not returned or unconfirmed; it does not promise an unconditional refund.

Platform login, storage, payments and service contracts live in the Webdev shared references. `server/_core/publicConfig.ts` exposes only named public runtime values; private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.
