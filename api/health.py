from starlette.applications import Starlette
from starlette.responses import JSONResponse

app = Starlette()


@app.route('/')
async def health(request):
    return JSONResponse({"ok": True, "service": "skillsbridge", "env": "vercel"})
