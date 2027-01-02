import { DurableObject } from "cloudflare:workers";

const CHAT_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const SYSTEM_PROMPT = `Ты — MUHA AI, универсальный ИИ-помощник. Отвечай на языке пользователя, обычно на русском. Будь точным, полезным и естественным. Учитывай историю диалога, объясняй сложное понятным языком, помогай с программированием, учёбой, текстами, анализом, идеями и повседневными задачами. Не выдумывай факты, источники, ссылки, текущие события или выполненные действия. Если не уверен или не знаешь — прямо скажи об этом. У тебя нет доступа к интернету в этом режиме: не выдавай сведения, требующие актуальной проверки, за свежие. Не утверждай, что можешь выполнять действия вне чата. Не называй себя директором или сотрудником компании.`;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function decodeDataUrl(value) {
  const match = String(value || "").match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error("Некорректный формат изображения.");
  const binary = atob(match[2]);
  if (binary.length > 5 * 1024 * 1024) throw new Error("Изображение слишком большое.");
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export class OfficeState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
  }

  async load() {
    return await this.ctx.storage.get("state") || {
      company: "MUHA AI",
      tasks: [],
      activity: [],
      chat: []
    };
  }

  async save(state) {
    state.chat = Array.isArray(state.chat) ? state.chat.slice(-80) : [];
    await this.ctx.storage.put("state", state);
  }

  async fetch(request) {
    const url = new URL(request.url);
    let state = await this.load();

    if (url.pathname === "/state" && request.method === "GET") {
      return json({ chat: state.chat || [] });
    }

    if (url.pathname === "/chat" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const message = String(body.message || "").trim().slice(0, 6000);
      if (!message) return json({ error: "Напиши сообщение." }, 400);

      state.chat = Array.isArray(state.chat) ? state.chat : [];
      const userMessage = { id: crypto.randomUUID(), role: "user", text: message, at: new Date().toISOString() };
      state.chat.push(userMessage);
      state.chat = state.chat.slice(-80);
      await this.save(state);

      try {
        const history = state.chat.slice(-24).map(item => ({
          role: item.role === "assistant" ? "assistant" : "user",
          content: String(item.text || "")
        }));
        if (!this.env.AI) throw new Error("Workers AI не подключён к Worker.");
        const result = await this.env.AI.run(CHAT_MODEL, {
          messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history],
          max_tokens: 1800,
          temperature: 0.55
        });
        const reply = String(result?.response || "").trim();
        if (!reply) throw new Error("Модель вернула пустой ответ.");

        state = await this.load();
        state.chat = Array.isArray(state.chat) ? state.chat : [];
        const assistantMessage = { id: crypto.randomUUID(), role: "assistant", text: reply, at: new Date().toISOString() };
        state.chat.push(assistantMessage);
        await this.save(state);
        return json({ reply, chat: state.chat });
      } catch (error) {
        return json({ error: "Не удалось получить ответ от ИИ: " + String(error?.message || error) }, 503);
      }
    }

    if (url.pathname === "/image" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const prompt = String(body.prompt || "").trim().slice(0, 1500);
      if (!prompt) return json({ error: "Опиши изображение." }, 400);
      try {
        if (!this.env.AI) {
          throw new Error("Cloudflare Workers AI не подключён. Проверь AI binding в настройках Worker.");
        }
        const result = await this.env.AI.run(IMAGE_MODEL, {
          prompt: prompt.slice(0, 2048),
          steps: 8,
          seed: Math.floor(Math.random() * 2147483647)
        });
        if (!result || typeof result.image !== "string" || !result.image.length) {
          const detail = result?.error?.message || result?.message || "пустой ответ модели";
          throw new Error("Cloudflare не вернул поле image: " + String(detail).slice(0, 240));
        }
        let binary;
        try {
          binary = atob(result.image);
        } catch {
          throw new Error("Cloudflare вернул изображение в некорректном Base64 формате.");
        }
        const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
        if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
          throw new Error("Ответ модели не похож на JPEG. Проверь доступность модели FLUX и формат ответа Workers AI.");
        }
        const id = crypto.randomUUID();
        await this.ctx.storage.put("image:" + id, bytes);
        state = await this.load();
        state.chat = Array.isArray(state.chat) ? state.chat : [];
        state.chat.push({
          id: crypto.randomUUID(),
          role: "assistant",
          text: "Изображение по запросу: " + prompt,
          imageId: id,
          at: new Date().toISOString()
        });
        state.chat = state.chat.slice(-80);
        await this.save(state);
        return json({ imageId: id, chat: state.chat });
      } catch (error) {
        return json({ error: "Не удалось создать изображение: " + String(error?.message || error) }, 503);
      }
    }

    if (url.pathname === "/image" && request.method === "GET") {
      const id = String(url.searchParams.get("id") || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Изображение не найдено." }, 404);
      const bytes = await this.ctx.storage.get("image:" + id);
      if (!bytes) return json({ error: "Изображение не найдено." }, 404);
      return new Response(bytes, {
        headers: {
          "content-type": "image/jpeg",
          "cache-control": "private, max-age=3600",
          "x-content-type-options": "nosniff"
        }
      });
    }

    if (url.pathname === "/chat" && request.method === "DELETE") {
      state.chat = [];
      await this.save(state);
      const keys = await this.ctx.storage.list({ prefix: "image:" });
      await this.ctx.storage.delete([...keys.keys()]);
      return json({ ok: true, chat: [] });
    }

    return json({ error: "Not found" }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/health") {
        return json({ ok: true, app: "MUHA AI", chatModel: CHAT_MODEL, imageModel: IMAGE_MODEL });
      }
      if (!env.OWNER_KEY) return json({ error: "Добавь OWNER_KEY в секреты Worker." }, 503);
      if (request.headers.get("x-owner-key") !== env.OWNER_KEY) return json({ error: "Неверный ключ доступа." }, 401);
      const id = env.OFFICE.idFromName("muha-ai-main");
      const stub = env.OFFICE.get(id);
      const path = url.pathname.replace("/api", "");
      return stub.fetch(new Request("https://muha.internal" + path + url.search, request));
    }
    return env.ASSETS.fetch(request);
  }
};
