from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from datetime import datetime, timezone
from pathlib import Path
import uuid

BASE = Path(__file__).parent
app = FastAPI(title="MUHA AI COMPANY")
app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")

ROLES = [
("Executive", ["AI CEO", "COO", "Chief of Staff"]),
("Engineering", ["CTO", "Backend Engineer", "Frontend Engineer", "Full-stack Engineer", "DevOps Engineer", "AI Engineer", "Automation Engineer"]),
("Research", ["Research Director", "Market Researcher", "Data Analyst", "Business Analyst"]),
("Marketing", ["CMO", "Brand Strategist", "Content Strategist", "Growth Marketer", "SEO Specialist"]),
("Creative", ["Creative Director", "Product Designer", "UI Designer", "UX Researcher"]),
("Operations", ["Operations Manager", "Project Manager", "Customer Success"]),
("Quality & Safety", ["QA Lead", "QA Engineer", "Security Reviewer", "Risk & Compliance"]),
]
AGENTS = []
for department, names in ROLES:
    for name in names:
        AGENTS.append({"id": f"A-{len(AGENTS)+1:02}", "name": name, "department": department,
                       "status": "active" if len(AGENTS) < 8 else "standby",
                       "task": "Company coordination" if name == "AI CEO" else "Department monitoring"})
TASKS = [
 {"id":"M-001","title":"Prepare company launch plan","owner":"AI CEO","status":"in_progress","priority":"critical"},
 {"id":"M-002","title":"Design the 3D headquarters","owner":"Product Designer","status":"in_progress","priority":"high"},
 {"id":"M-003","title":"Define autonomy and safety policies","owner":"Risk & Compliance","status":"review","priority":"high"},
 {"id":"M-004","title":"Design multi-agent orchestration","owner":"AI Engineer","status":"planned","priority":"high"},
]
class TaskInput(BaseModel):
    title: str
    details: str = ""

@app.get("/")
def home():
    return FileResponse(BASE / "static" / "index.html")

@app.get("/api/health")
def health():
    return {"ok": True, "service": "MUHA AI COMPANY", "version": "0.1"}

@app.get("/api/state")
def state():
    return {"company":"MUHA AI COMPANY","agents":AGENTS,"tasks":TASKS,
            "updated_at":datetime.now(timezone.utc).isoformat(),
            "execution_mode":"prototype_only"}

@app.post("/api/tasks")
def create_task(payload: TaskInput):
    task={"id":"M-"+uuid.uuid4().hex[:6].upper(),"title":payload.title,
          "details":payload.details,"owner":"AI CEO","status":"received","priority":"normal"}
    TASKS.insert(0,task)
    return {"accepted":True,"task":task,
            "message":"Stored in prototype inbox; no live AI execution is connected."}
