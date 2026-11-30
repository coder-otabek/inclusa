# INCLUSA

AI asosidagi inklyuziv taʼlim va bandlik platformasi: nogironligi boʻlgan mutaxassislarni kasblar, masofaviy buyurtmalar va doimiy ish bilan bogʻlaydi.

## Ishga tushirish

```bash
pip install aiohttp
cp .env.example .env   # GROQ_API_KEY ni kiriting
python server.py       # http://localhost:8110
```

- `server.py` — aiohttp backend, SQLite (`data/inclusa.db`), Groq LLM va Whisper STT
- `www/` — frontend (index.html, cloud.js, cloud.css, lens.js)
