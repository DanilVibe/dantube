import { DurableObject } from "cloudflare:workers";

const CHAT_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const SYSTEM_PROMPT = `Ты — MUHA AI, универсальный ИИ-помощник. Отвечай на языке пользователя, обычно на русском. Будь точным, полезным и естественным. Учитывай историю диалога, объясняй сложное понятным языком, помогай с программированием, учёбой, текстами, анализом, идеями и повседневными задачами. Не выдумывай факты, источники, ссылки, текущие события или выполненные действия. Если не уверен или не знаешь — прямо скажи об этом. Если вопрос требует свежих данных, используй подключённые инструменты, если они доступны в текущем запросе; если инструмента нет — честно скажи об ограничении. Не утверждай, что можешь выполнять действия вне чата. Не называй себя директором или сотрудником компании.`;


function decodeHtml(value) {
  return String(value || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}
function extractSearchResults(html) {
  const results = [];
  const pattern = /<a[^>]*class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html)) && results.length < 6) {
    let href = decodeHtml(match[1]);
    try {
      const parsed = new URL(href, "https://duckduckgo.com");
      const redirect = parsed.searchParams.get("uddg");
      if (redirect) href = redirect;
    } catch {}
    if (!/^https?:\/\//i.test(href)) continue;
    const title = decodeHtml(match[2].replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
    const tail = html.slice(pattern.lastIndex, pattern.lastIndex + 1800);
    const snippetMatch = tail.match(/class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|td|div)>/i);
    const snippet = snippetMatch ? decodeHtml(snippetMatch[1].replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim() : "";
    if (title && !results.some(item => item.url === href)) results.push({ title, url: href, snippet });
  }
  return results;
}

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

    if (url.pathname === "/weather" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const city = String(body.city || "").trim().slice(0, 100);
      if (!city) return json({ error: "Укажи город." }, 400);
      try {
        const normalizedCity = city.toLowerCase().replace(/ё/g, "е");
        let place = null;
        if (/набережн.*челн|naberezhn.*cheln/i.test(normalizedCity)) {
          place = { name: "Набережные Челны", admin1: "Татарстан", country: "Россия", latitude: 55.7435, longitude: 52.3958, timezone: "Europe/Moscow" };
        } else {
          const geoResponse = await fetch("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(city) + "&count=5&language=ru&format=json");
          if (!geoResponse.ok) throw new Error("Сервис поиска города временно недоступен.");
          const geo = await geoResponse.json();
          place = geo.results?.[0] || null;
        }
        if (!place) return json({ error: "Не нашёл такой город. Уточни название." }, 404);
        const forecastUrl = "https://api.open-meteo.com/v1/forecast?latitude=" + place.latitude + "&longitude=" + place.longitude + "&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2";
        const forecastResponse = await fetch(forecastUrl);
        if (!forecastResponse.ok) throw new Error("Сервис погоды временно недоступен.");
        const weather = await forecastResponse.json();
        const current = weather.current || {};
        const daily = weather.daily || {};
        const labels = {0:"ясно",1:"преимущественно ясно",2:"переменная облачность",3:"пасмурно",45:"туман",48:"изморозь",51:"слабая морось",53:"морось",55:"сильная морось",61:"небольшой дождь",63:"дождь",65:"сильный дождь",71:"небольшой снег",73:"снег",75:"сильный снег",80:"ливень",81:"сильный ливень",82:"очень сильный ливень",95:"гроза",96:"гроза с градом",99:"сильная гроза с градом"};
        const placeName = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
        const tomorrow = body.day === "tomorrow";
        const dayIndex = tomorrow ? 1 : 0;
        const dayLabel = tomorrow ? "Завтра" : "Сегодня";
        const dayDate = daily.time?.[dayIndex] || "";
        const dayWeather = labels[daily.weather_code?.[dayIndex]] || "условия не определены";
        const reply = tomorrow
          ? "Прогноз на завтра — " + placeName + (dayDate ? " (" + dayDate + ")" : "") + "\n" + dayWeather + ".\n" + "Температура: " + daily.temperature_2m_min?.[dayIndex] + "…" + daily.temperature_2m_max?.[dayIndex] + "°C.\n" + "Вероятность осадков: до " + daily.precipitation_probability_max?.[dayIndex] + "%.\nИсточник: Open-Meteo."
          : "Погода сейчас — " + placeName + "\n" + (labels[current.weather_code] || "условия не определены") + ", " + current.temperature_2m + "°C (ощущается как " + current.apparent_temperature + "°C).\n" + "Влажность: " + current.relative_humidity_2m + "%. Ветер: " + current.wind_speed_10m + " км/ч. Осадки сейчас: " + current.precipitation + " мм.\n" + "Сегодня: " + daily.temperature_2m_min?.[0] + "…" + daily.temperature_2m_max?.[0] + "°C; вероятность осадков до " + daily.precipitation_probability_max?.[0] + "%.\nИсточник: Open-Meteo. Обновлено: " + current.time + ".";
        return json({ reply });
      } catch (error) {
        return json({ error: "Не удалось получить погоду: " + String(error?.message || error) }, 503);
      }
    }
    if (url.pathname === "/search" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const query = String(body.query || "").trim().slice(0, 300);
      if (!query) return json({ error: "Укажи, что найти." }, 400);
      try {
        const response = await fetch("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query), {
          headers: { "accept": "text/html", "user-agent": "Mozilla/5.0 (compatible; MUHA-AI/1.0)" },
          signal: AbortSignal.timeout(12000)
        });
        if (!response.ok) throw new Error("Поисковик временно недоступен (HTTP " + response.status + ").");
        const html = await response.text();
        const results = extractSearchResults(html);
        if (!results.length) throw new Error("Поисковик не вернул результаты. Возможно, он временно ограничил запросы.");
        const reply = "Результаты поиска по запросу: " + query + "\n\n" + results.map((item, index) =>
          (index + 1) + ". " + item.title + "\n" + (item.snippet || "Краткое описание отсутствует.") + "\n" + item.url
        ).join("\n\n") + "\n\nИсточник поиска: DuckDuckGo. Открой ссылки, чтобы проверить подробности.";
        return json({ reply, results });
      } catch (error) {
        return json({ error: "Не удалось выполнить веб-поиск: " + String(error?.message || error) }, 503);
      }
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
