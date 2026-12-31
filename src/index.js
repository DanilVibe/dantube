import { DurableObject } from "cloudflare:workers";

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

export class OfficeState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
  }
  async load() {
    return await this.ctx.storage.get("state") || {
      company: "MUHA AI COMPANY", agents: AGENTS,
      tasks: [], activity: [{ at: new Date().toISOString(), text: "MUHA AI COMPANY control room initialized." }]
    };
  }
  async save(state) { await this.ctx.storage.put("state", state); }
  async callModel(prompt, max_tokens = 500) {
    if (!this.env.AI) throw new Error("Workers AI binding is missing. Add AI binding named AI in Cloudflare.");
    const result = await this.env.AI.run(MODEL, { prompt, max_tokens, temperature: 0.35 });
    return result?.response || JSON.stringify(result);
  }
  async fetch(request) {
    const url = new URL(request.url);
    const state = await this.load();
    if (url.pathname === "/state" && request.method === "GET") return json(state);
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
      this.ctx.waitUntil(this.processTask(task.id));
      return json({ accepted: true, task });
    }
    if (url.pathname === "/task" && request.method === "DELETE") {
      const body = await request.json().catch(() => ({}));
      const next = state.tasks.filter(t => t.id !== body.id);
      state.tasks = next;
      await this.save(state);
      return json({ ok: true, state });
    }
    return json({ error: "Not found" }, 404);
  }
  async processTask(taskId) {
    let state = await this.load();
    let task = state.tasks.find(t => t.id === taskId);
    if (!task) return;
    try {
      task.status = "planning";
      state.activity.unshift({ at: new Date().toISOString(), text: "AI CEO is breaking down: " + task.title });
      await this.save(state);

      const rosterText = ROSTER.map(([d, names]) => d + ": " + names.join(", ")).join("\n");
      const planText = await this.callModel(
        "You are the CEO of MUHA AI COMPANY. Plan the user's task and delegate it to 1 to 3 specialists from the exact roster. Do not invent employees. Return ONLY valid JSON: {\"summary\":\"short plan\",\"steps\":[{\"agent\":\"exact role name\",\"objective\":\"specific deliverable\"}]}.\nRoster:\n" +
        rosterText + "\nUser task: " + task.title + "\nAdditional context: " + task.details, 550
      );
      const plan = parseJson(planText) || {};
      const allowed = new Set(AGENTS.map(a => a.name));
      const steps = Array.isArray(plan.steps) ? plan.steps.filter(s => allowed.has(s.agent) && s.agent !== "AI CEO").slice(0, 3) : [];
      if (!steps.length) steps.push({ agent: "Business Analyst", objective: "Analyze the request and propose a practical solution." }, { agent: "Project Manager", objective: "Turn the analysis into an actionable delivery plan." });
      task.steps = [];
      task.status = "in_progress";
      task.plan = String(plan.summary || "CEO delegated work to selected specialists.");
      await this.save(state);

      let previous = "";
      for (const step of steps) {
        state = await this.load();
        task = state.tasks.find(t => t.id === taskId);
        if (!task) return;
        const agent = AGENTS.find(a => a.name === step.agent);
        const liveAgent = state.agents.find(a => a.name === step.agent);
        if (liveAgent) { liveAgent.status = "working"; liveAgent.task = step.objective; }
        state.activity.unshift({ at: new Date().toISOString(), text: step.agent + " started work." });
        await this.save(state);

        const output = await this.callModel(
          "You are " + step.agent + " in MUHA AI COMPANY, department " + (agent?.department || "Operations") +
          ". Complete your assigned part. Be concrete, useful, and honest about assumptions. Do not claim external actions were performed.\nCompany task: " +
          task.title + "\nYour assignment: " + step.objective + "\nPrevious colleague output: " + previous.slice(0, 3500), 650
        );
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
      const final = await this.callModel(
        "You are the CEO of MUHA AI COMPANY. Combine the specialist reports into one clear answer to the owner in Russian. State deliverables, decisions, open questions and next actions. Never pretend that code was deployed, files changed, purchases made, or external actions completed unless the reports prove it.\nTask: " +
        task.title + "\nCEO plan: " + task.plan + "\nSpecialist reports:\n" + previous, 850
      );
      state = await this.load();
      task = state.tasks.find(t => t.id === taskId);
      if (!task) return;
      task.result = final;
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
