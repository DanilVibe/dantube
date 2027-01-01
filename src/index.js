import { DurableObject } from "cloudflare:workers";
import { recoverInterruptedTasks } from "./task-queue.js";

const MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const ROSTER = [
  ["Executive", ["AI CEO", "COO", "Chief of Staff"]],
  ["Engineering", ["CTO", "Backend Engineer", "Frontend Engineer", "Full-stack Engineer", "DevOps Engineer", "AI Engineer", "Automation Engineer"]],
  ["Research", ["Research Director", "Market Researcher", "Data Analyst", "Business Analyst"]],
  ["Marketing", ["CMO", "Brand Strategist", "Content Strategist", "Growth Marketer", "SEO Specialist"]],
  ["Creative", ["Creative Director", "Product Designer", "UI Designer", "UX Researcher"]],
  ["Operations", ["Operations Manager", "Project Manager", "Customer Success"]],
  ["Quality & Safety", ["QA Lead", "QA Engineer", "Security Reviewer", "Risk & Compliance"]]
];
const AGENTS = ROSTER.flatMap(([department, names]) => names.map((name, i) => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  name, department,
  status: name === "AI CEO" ? "online" : "standby",
  task: name === "AI CEO" ? "Ready to receive directives" : "Waiting for assignment"
})));

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function parseJson(text) {
  const match = String(text || "").match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

function cleanText(value) {
  const raw = String(value || "").replace(/\r/g, "").trim();
  const seen = new Set();
  const sentences = raw.match(/[^.!?\n]+[.!?]?|\n+/g) || [raw];
  const kept = [];
  for (const part of sentences) {
    const s = part.trim();
    if (!s) continue;
    const key = s.toLocaleLowerCase("ru").replace(/\s+/g, " ").replace(/[«»"'`]/g, "");
    if (key.length > 35 && seen.has(key)) continue;
    if (key.length > 35) seen.add(key);
    kept.push(s);
  }
  return kept.join(" ").replace(/\s+/g, " ").trim();
}

export class OfficeState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
  }
  async load() {
    return await this.ctx.storage.get("state") || {
      company: "MUHA AI COMPANY", agents: AGENTS,
      tasks: [], activity: [{ at: new Date().toISOString(), text: "MUHA AI COMPANY control room initialized." }], chat: []
    };
  }
  async save(state) {
    state.tasks = Array.isArray(state.tasks) ? state.tasks : [];
    state.activity = Array.isArray(state.activity) ? state.activity.slice(0, 200) : [];
    state.chat = Array.isArray(state.chat) ? state.chat.slice(-80) : [];
    // Store generated files separately so they do not inflate every state read.
    for (const task of state.tasks) {
      if (task.artifact?.content) {
        await this.ctx.storage.put("artifact:" + task.id, task.artifact.content);
        task.artifact = {
          filename: task.artifact.filename || "muha-deliverable.html",
          type: task.artifact.type || "text/html",
          createdAt: task.artifact.createdAt || new Date().toISOString()
        };
      }
    }
    const removed = state.tasks.slice(100);
    state.tasks = state.tasks.slice(0, 100);
    await Promise.all(removed.map(task => this.ctx.storage.delete("artifact:" + task.id)));
    await this.ctx.storage.put("state", state);
  }
  async callModel(prompt, max_tokens = 500) {
    if (!this.env.AI) throw new Error("Workers AI binding is missing. Add AI binding named AI in Cloudflare.");
    const result = await this.env.AI.run(MODEL, { prompt, max_tokens, temperature: 0.35 });
    return result?.response || JSON.stringify(result);
  }
  async fetch(request) {
    const url = new URL(request.url);
    let state = await this.load();
    if (url.pathname === "/state" && request.method === "GET") return json(state);
    if (url.pathname === "/chat" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const message = String(body.message || "").trim().slice(0, 3000);
      if (!message) return json({ error: "Введите сообщение." }, 400);
      state.chat = Array.isArray(state.chat) ? state.chat : [];
      state.chat.push({ role: "user", text: message, at: new Date().toISOString() });
      state.chat = state.chat.slice(-80);
      // Persist the owner's message before inference so a model/quota failure
      // does not silently erase the message from the conversation history.
      await this.save(state);
      const history = state.chat.slice(-10).map(m => (m.role === "user" ? "Владелец" : "CEO") + ": " + m.text).join("\\n");
      try {
        const reply = await this.callModel(
          "Ты — AI CEO компании MUHA AI COMPANY. Общайся с владельцем на русском языке, естественно, профессионально и кратко. Это живой рабочий чат, а не отчёт. Отвечай прямо на вопрос, учитывай контекст последних сообщений. Если владелец поручает задачу, предложи создать отдельную задачу через кнопку «В работу» в интерфейсе; не заявляй, что уже выполнил внешние действия. Не выдумывай доступ к интернету, файлам, аккаунтам или инструментам. Если информации недостаточно, задай один конкретный вопрос. Не используй английские заголовки.\n\nИстория диалога:\n" + history + "\nCEO:",
          650
        );
        state = await this.load();
        state.chat = Array.isArray(state.chat) ? state.chat : [];
        state.chat.push({ role: "assistant", text: String(reply).trim(), at: new Date().toISOString() });
        state.chat = state.chat.slice(-80);
        await this.save(state);
        return json({ reply: String(reply).trim(), chat: state.chat });
      } catch (error) {
        state = await this.load();
        state.chat = Array.isArray(state.chat) ? state.chat : [];
        state.chat.push({ role: "assistant", text: "Не удалось получить ответ: " + String(error?.message || error), at: new Date().toISOString() });
        await this.save(state);
        return json({ error: String(error?.message || error) }, 503);
      }
    }
    if (url.pathname === "/artifact" && request.method === "GET") {
      const task = state.tasks.find(t => t.id === url.searchParams.get("id"));
      if (!task || !task.artifact) return json({ error: "Файл ещё не создан или не найден." }, 404);
      const content = await this.ctx.storage.get("artifact:" + task.id) || task.artifact.content;
      if (!content) return json({ error: "Файл ещё не создан или не найден." }, 404);
      return new Response(content, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-disposition": "attachment; filename=muha-deliverable.html",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        }
      });
    }
    if (url.pathname === "/task" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const title = String(body.title || "").trim().slice(0, 1000);
      if (!title) return json({ error: "Task text is required." }, 400);
      const task = {
        id: "MUHA-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
        title, details: String(body.details || "").slice(0, 4000),
        status: "queued", createdAt: new Date().toISOString(),
        owner: "AI CEO", steps: [], result: ""
      };
      state.tasks.unshift(task);
      state.activity.unshift({ at: new Date().toISOString(), text: "CEO received: " + title });
      await this.save(state);
      // The alarm is durable: queued work survives an isolate restart.
      await this.ctx.storage.setAlarm(Date.now() + 1000);
      return json({ accepted: true, task });
    }
    if (url.pathname === "/task" && request.method === "DELETE") {
      const body = await request.json().catch(() => ({}));
      const existing = state.tasks.find(t => t.id === body.id);
      state.tasks = state.tasks.filter(t => t.id !== body.id);
      if (existing) await this.ctx.storage.delete("artifact:" + existing.id);
      await this.save(state);
      return json({ ok: true, state });
    }
    return json({ error: "Not found" }, 404);
  }
  async alarm() {
    let state = await this.load();
    // Do not start a second task while a previous task is still inside a slow
    // model call. Recover only after its persisted progress lease has expired.
    const recovery = recoverInterruptedTasks(state);
    if (recovery.activeTask) {
      if (recovery.recovered.length) await this.save(state);
      await this.ctx.storage.setAlarm(Date.now() + 10 * 60 * 1000);
      return;
    }
    const next = state.tasks
      .filter(task => task.status === "queued")
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
    if (!next) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    // Keep a watchdog alarm in case this execution is interrupted.
    await this.ctx.storage.setAlarm(Date.now() + 10 * 60 * 1000);
    await this.save(state);
    await this.processTask(next.id);
    state = await this.load();
    if (state.tasks.some(task => task.status === "queued")) {
      await this.ctx.storage.setAlarm(Date.now() + 1000);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }
  async processTask(taskId) {
    let state = await this.load();
    let task = state.tasks.find(t => t.id === taskId);
    if (!task) return;
    try {
      task.status = "planning";
      task.lastProgressAt = new Date().toISOString();
      state.activity.unshift({ at: new Date().toISOString(), text: "AI CEO is breaking down: " + task.title });
      await this.save(state);

      const rosterText = ROSTER.map(([d, names]) => d + ": " + names.join(", ")).join("\n");
      const planText = await this.callModel(
        "You are the CEO of MUHA AI COMPANY. Plan the user's task and delegate it to 1 to 3 specialists from the exact roster. Do not invent employees. Return ONLY valid JSON: {\"summary\":\"short plan\",\"steps\":[{\"agent\":\"exact role name\",\"objective\":\"specific deliverable\"}]}.\nRoster:\n" +
        rosterText + "\nUser task: " + task.title + "\nAdditional context: " + task.details, 550
      );
      const plan = parseJson(planText) || {};
      const allowed = new Set(AGENTS.map(a => a.name));
      let steps = Array.isArray(plan.steps) ? plan.steps.filter(s => allowed.has(s.agent) && s.agent !== "AI CEO" && s.objective).slice(0, 3) : [];
      const isWebsiteTask = /сайт|лендинг|html|website|landing page/i.test(task.title);
      if (!steps.length && isWebsiteTask) {
        steps = [
          { agent: "Frontend Engineer", objective: "Создать готовый адаптивный сайт в одном HTML-файле: разметка, CSS и JavaScript." },
          { agent: "UI Designer", objective: "Проверить визуальную иерархию, мобильную адаптацию, типографику и удобство интерфейса." },
          { agent: "QA Engineer", objective: "Проверить структуру HTML, интерактивность и отсутствие очевидных ошибок; перечислить найденные проблемы." }
        ];
      } else if (!steps.length) {
        steps = [
          { agent: "Business Analyst", objective: "Разобрать запрос и определить конкретный проверяемый результат." },
          { agent: "Project Manager", objective: "Собрать результаты и проверить, что ответ закрывает запрос владельца." }
        ];
      }
      task.steps = [];
      task.status = "in_progress";
      task.lastProgressAt = new Date().toISOString();
      task.plan = String(plan.summary || "Директор распределил работу между специалистами.");
      await this.save(state);

      let previous = "";
      for (const step of steps) {
        state = await this.load();
        task = state.tasks.find(t => t.id === taskId);
        if (!task) return;
        const agent = AGENTS.find(a => a.name === step.agent);
        const liveAgent = state.agents.find(a => a.name === step.agent);
        if (liveAgent) { liveAgent.status = "working"; liveAgent.task = step.objective; }
        task.lastProgressAt = new Date().toISOString();
        state.activity.unshift({ at: new Date().toISOString(), text: step.agent + " started work." });
        await this.save(state);

        const output = cleanText(await this.callModel(
          "Ты — специалист «" + step.agent + "», отдел " + (agent?.department || "Operations") +
          " компании MUHA AI COMPANY. Пиши ТОЛЬКО на русском языке. Выполни поручение по существу, а не описывай общие шаги и не повторяй запрос. Дай конкретный результат, выводы и следующие действия. Если для ответа нужны актуальные сведения из интернета, но у тебя нет доступа к поиску, честно напиши «Требуется проверка актуальных источников» и перечисли, что именно проверить. Не выдумывай факты, цифры, ссылки и не утверждай, что выполнил действия вне этой системы. Не используй английский, кроме названий продуктов, компаний и технических терминов. Максимум 5 коротких абзацев.\nЗадача компании: " +
          task.title + "\nТвоё конкретное поручение: " + step.objective + "\nКонтекст от коллег (используй только если полезен): " + previous.slice(0, 2500), 550
        ));
        state = await this.load();
        task = state.tasks.find(t => t.id === taskId);
        if (!task) return;
        task.steps.push({ agent: step.agent, objective: step.objective, output, at: new Date().toISOString() });
        previous += "\n\n" + step.agent + ": " + output;
        const doneAgent = state.agents.find(a => a.name === step.agent);
        if (doneAgent) { doneAgent.status = "standby"; doneAgent.task = "Assignment completed"; }
        state.activity.unshift({ at: new Date().toISOString(), text: step.agent + " submitted a result." });
        await this.save(state);
      }

      state = await this.load();
      task = state.tasks.find(t => t.id === taskId);
      if (!task) return;
      task.status = "review";
      task.lastProgressAt = new Date().toISOString();
      await this.save(state);
      const final = cleanText(await this.callModel(
        "Ты — CEO MUHA AI COMPANY. Подготовь владельцу итог ТОЛЬКО на русском языке. Не показывай внутренние рассуждения, повторы, шаблонные инструкции и отчёты ради отчётов. Структура ответа: 1) «Результат» — конкретный ответ; 2) «Что сделано» — только реально выполненное внутри этой задачи; 3) «Что осталось» — ограничения или необходимые проверки; 4) «Следующий шаг» — одно конкретное действие, если оно нужно. Если специалисты не получили фактических данных или не смогли выполнить работу, скажи это прямо и не выдавай план действий за готовый результат. Не утверждай, что код опубликован, файлы изменены, покупки совершены или внешние действия выполнены без подтверждения. Пиши кратко и понятно, без английских заголовков.\nЗадача владельца: " +
        task.title + "\nПлан CEO: " + task.plan + "\nРезультаты специалистов:\n" + previous, 700
      ));
      state = await this.load();
      task = state.tasks.find(t => t.id === taskId);
      if (!task) return;
      task.result = final;
      task.lastProgressAt = new Date().toISOString();
      const needsWebsite = /сайт|лендинг|html|website|landing page/i.test(task.title);
      if (needsWebsite) {
        const source = await this.callModel(
          "Ты — senior frontend engineer. Создай готовый одностраничный сайт по задаче ниже. Верни ТОЛЬКО полный HTML-документ, начиная с <!doctype html>, без markdown-ограждений и пояснений. Весь CSS и JavaScript должны быть внутри одного файла. Сайт должен быть адаптивным, визуально законченным, доступным и работать без сборки. Не утверждай, что он опубликован. Весь видимый текст — на русском.\nЗадача: " + task.title +
          "\nКонтекст команды: " + previous.slice(0, 5000), 3000
        );
        let html = String(source || "").trim();
        html = html.replace(/^\`\`\`(?:html)?\s*/i, "").replace(/\s*\`\`\`$/, "").trim();
        const doctypeAt = html.search(/<!doctype html>/i);
        if (doctypeAt > 0) html = html.slice(doctypeAt);
        const validHtml = /^<!doctype html>/i.test(html) && /<html[\s>]/i.test(html) && /<head[\s>]/i.test(html) && /<body[\s>]/i.test(html) && /<\/html>\s*$/i.test(html) && html.length > 500;
        if (validHtml) {
          task.artifact = { filename: "muha-studio.html", content: html, type: "text/html", createdAt: new Date().toISOString() };
          task.result += "\n\nСоздан готовый HTML-файл. Скачай его кнопкой «Скачать сайт». Он пока не опубликован в интернете.";
        } else {
          task.status = "needs_tools";
          task.result += "\n\nКод сайта не прошёл проверку целостности. Файл не создан, задача не считается выполненной.";
          state.activity.unshift({ at: new Date().toISOString(), text: "Website artifact validation failed for " + task.id });
          await this.save(state);
          return;
        }
      }
      task.status = "completed";
      task.completedAt = new Date().toISOString();
      state.activity.unshift({ at: new Date().toISOString(), text: "CEO delivered final report for " + task.id });
      await this.save(state);
    } catch (error) {
      state = await this.load();
      task = state.tasks.find(t => t.id === taskId);
      if (task) { task.status = "failed"; task.error = String(error?.message || error); }
      state.activity.unshift({ at: new Date().toISOString(), text: "Task failed: " + String(error?.message || error) });
      await this.save(state);
    } finally {
      state = await this.load();
      for (const a of state.agents) if (a.status === "working") { a.status = "standby"; a.task = "Waiting for assignment"; }
      await this.save(state);
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/health") return json({ ok: true, company: "MUHA AI COMPANY", version: "1.0-cloudflare" });
      if (!env.OWNER_KEY) return json({ error: "Owner access is not configured. Add OWNER_KEY as a Worker secret in Cloudflare settings." }, 503);
      if (request.headers.get("x-owner-key") !== env.OWNER_KEY) return json({ error: "Unauthorized" }, 401);
      const id = env.OFFICE.idFromName("main-office");
      const stub = env.OFFICE.get(id);
      const path = url.pathname.replace("/api", "");
      return stub.fetch(new Request("https://office.internal" + path + url.search, request));
    }
    return env.ASSETS.fetch(request);
  }
};
