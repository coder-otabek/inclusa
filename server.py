"""INCLUSA backend: akkaunt, holat sinxronlash, umumiy ish e'lonlari, AI (Groq)."""
import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import smtplib
import sqlite3
import time
from pathlib import Path

import aiohttp
from aiohttp import web
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from html import escape as hesc

BASE = Path(__file__).resolve().parent
WWW = BASE / "www"
DB_PATH = BASE / "data" / "inclusa.db"


def _load_env():
    env = BASE / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


_load_env()
GROQ_KEY = os.environ.get("GROQ_API_KEY", "")
LLM_MODEL = os.environ.get("LLM_MODEL", "openai/gpt-oss-120b")
STT_MODEL = os.environ.get("STT_MODEL", "whisper-large-v3")
GROQ_URL = "https://api.groq.com/openai/v1"
PORT = int(os.environ.get("PORT", "8110"))
COOKIE = "inclusa_sid"
SESSION_DAYS = 60
# Gmail SMTP (tasdiqlash kodlari va xabarlar) va Google orqali kirish
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASS = os.environ.get("SMTP_PASS", "")
SMTP_FROM = os.environ.get("SMTP_FROM", "INCLUSA")
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
SITE_URL = os.environ.get("SITE_URL", "")
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$")

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("inclusa")

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, phone TEXT UNIQUE, name TEXT, pw TEXT,
  role TEXT DEFAULT 'learner', created INTEGER, seen INTEGER);
CREATE TABLE IF NOT EXISTS sessions(sid TEXT PRIMARY KEY, user_id INTEGER, expires INTEGER);
CREATE TABLE IF NOT EXISTS states(user_id INTEGER PRIMARY KEY, data TEXT, updated INTEGER);
CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY, user_id INTEGER, data TEXT, created INTEGER, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS apps(id INTEGER PRIMARY KEY, job_id INTEGER, user_id INTEGER, status TEXT,
  projects TEXT, note TEXT, created INTEGER, updated INTEGER, deal TEXT, UNIQUE(job_id, user_id));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, user_id INTEGER, kind TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS follows(follower INTEGER, followee INTEGER, created INTEGER, PRIMARY KEY(follower, followee));
CREATE TABLE IF NOT EXISTS mentor_req(id INTEGER PRIMARY KEY, user_id INTEGER, mentor TEXT, msg TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS codes(email TEXT, kind TEXT, hash TEXT, expires INTEGER, tries INTEGER DEFAULT 0, PRIMARY KEY(email, kind));
"""


def db():
    c = sqlite3.connect(DB_PATH, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA foreign_keys=ON")
    return c


def init_db():
    DB_PATH.parent.mkdir(exist_ok=True)
    with db() as c:
        c.executescript(SCHEMA)
        cols = [r[1] for r in c.execute("PRAGMA table_info(users)")]
        mcols = [r[1] for r in c.execute("PRAGMA table_info(mentor_req)")]
        acols = [r[1] for r in c.execute("PRAGMA table_info(apps)")]
        if "cv" not in acols:  # arizachi roziligi bilan ish beruvchiga yuboriladigan ma’lumot (onlayn CV)
            c.execute("ALTER TABLE apps ADD COLUMN cv TEXT")
        if "reply" not in mcols:
            c.execute("ALTER TABLE mentor_req ADD COLUMN reply TEXT")
            c.execute("ALTER TABLE mentor_req ADD COLUMN replied INTEGER")
        for col, typ in (("email", "TEXT"), ("email_ok", "INTEGER DEFAULT 0"), ("google", "TEXT")):
            if col not in cols:
                c.execute(f"ALTER TABLE users ADD COLUMN {col} {typ}")
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email) WHERE email IS NOT NULL")
        if "emp" not in cols:
            c.execute("ALTER TABLE users ADD COLUMN emp TEXT")
            # avval e’lon bergan ish beruvchilar avtomatik tasdiqlangan deb olinadi
            c.execute("""UPDATE users SET emp='{"status":"ok"}' WHERE id IN (SELECT DISTINCT user_id FROM jobs)""")


# ---------------- yordamchilar ----------------
def now():
    return int(time.time())


def hash_pw(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 200_000).hex()
    return f"{salt}${h}"


def check_pw(pw, stored):
    try:
        salt, _ = stored.split("$", 1)
    except (ValueError, AttributeError):
        return False
    return hmac.compare_digest(hash_pw(pw, salt), stored)


def norm_phone(p):
    d = re.sub(r"\D", "", p or "")
    if len(d) == 9:
        d = "998" + d
    return d if 11 <= len(d) <= 13 else ""


def client_ip(request):
    return request.headers.get("x-inclusa-client-ip") or request.remote or "?"


_hits = {}


def limited(key, n, per=60):
    t = time.monotonic()
    q = [x for x in _hits.get(key, []) if t - x < per]
    if len(q) >= n:
        _hits[key] = q
        return True
    q.append(t)
    _hits[key] = q
    return False


def err(msg, status=400):
    return web.json_response({"error": msg}, status=status)


def s(v, n=200):
    return str(v or "").strip()[:n]


def user_of(request):
    sid = request.cookies.get(COOKIE)
    if not sid:
        return None
    with db() as c:
        r = c.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.sid=? AND s.expires>?",
                      (sid, now())).fetchone()
        if r and gate(r):
            return None
        if r:
            c.execute("UPDATE users SET seen=? WHERE id=?", (now(), r["id"]))
    return r


def need_user(fn):
    async def wrap(request):
        u = user_of(request)
        if not u:
            return err("Avval tizimga kiring", 401)
        request["user"] = u
        return await fn(request)
    return wrap


def event(uid, kind, c=None):
    if c is not None:
        c.execute("INSERT INTO events(user_id,kind,at) VALUES(?,?,?)", (uid, kind, now()))
        return
    with db() as c:
        c.execute("INSERT INTO events(user_id,kind,at) VALUES(?,?,?)", (uid, kind, now()))


ADMINS = {int(x) for x in os.environ.get("INCLUSA_ADMINS", "").split(",") if x.strip().isdigit()}
# admin telefon raqami bo‘yicha ham belgilanadi (hisob qayta ochilsa ham admin bo‘lib qoladi)
ADMIN_PHONES = {x.strip() for x in os.environ.get("INCLUSA_ADMIN_PHONES", "").split(",") if x.strip()}
# test hisoblar: parolsiz kiriladi
TEST_PHONES = {x.strip() for x in os.environ.get("INCLUSA_TEST_PHONES", "").split(",") if x.strip()}
# admin email bo‘yicha ham (faqat tasdiqlangan email); yangi arizalar shu manzillarga xabar qilinadi
ADMIN_EMAILS = {x.strip().lower() for x in os.environ.get("INCLUSA_ADMIN_EMAILS", "").split(",") if x.strip()}


def is_admin(u):
    try:
        if u["email"] and u["email_ok"] and u["email"] in ADMIN_EMAILS:
            return True
    except (IndexError, KeyError):
        pass
    try:
        return u["id"] in ADMINS or u["phone"] in ADMIN_PHONES
    except (IndexError, KeyError):
        return u["id"] in ADMINS


def emp_of(u):
    try:
        e = json.loads(u["emp"] or "{}")
    except (ValueError, IndexError, KeyError):
        e = {}
    return e if isinstance(e, dict) else {}


def pub_user(u):
    e = emp_of(u)
    out = {"id": u["id"], "name": u["name"], "role": u["role"], "phone": (u["phone"] or "")[-4:],
           "email": u["email"] or "", "emp": e.get("status", ""), "kind": e.get("kind", "employer" if e else ""), "admin": is_admin(u)}
    if e.get("status") in ("pending", "no"):
        out["app"] = {k: e.get(k, "") for k in ("co", "about", "phone", "tg", "cemail", "contact", "at")}
    return out


def gate(u):
    """Kirishni to‘sish sababi. Tasdiq kutayotgan yoki rad etilgan ish beruvchi / mentor ham kiradi —
    ularga faqat «Ariza holati» sahifasi ochiladi (frontend ROLE=applicant)."""
    return None


def new_session(resp, uid, request):
    sid = secrets.token_urlsafe(32)
    with db() as c:
        c.execute("INSERT INTO sessions VALUES(?,?,?)", (sid, uid, now() + SESSION_DAYS * 86400))
    secure = request.headers.get("x-forwarded-proto") == "https" or request.secure
    resp.set_cookie(COOKIE, sid, max_age=SESSION_DAYS * 86400, httponly=True, samesite="Lax", secure=secure, path="/")


# ---------------- akkaunt ----------------
# Xat dizayni: imkoniyati cheklanganlar uchun — katta shrift, yuqori kontrast, bitta asosiy harakat,
# rasmga bog‘liq emas (rasmlar o‘chiq bo‘lsa ham to‘liq tushunarli), kod raqamlari ekran o‘quvchiga bittalab o‘qiladi.
def mail_html(title, lines, code=None, button=None, note="", preheader="", links=True):
    """lines — xabar xatboshilari (oddiy matn); button — (matn, havola)."""
    p = "".join(f'<p style="margin:0 0 18px;font-size:19px;line-height:1.6;color:#0C1526">{hesc(x)}</p>' for x in lines)
    if code:
        spaced = " ".join(code)
        p += ('<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:6px 0 22px"><tr><td align="center" '
              'style="background:#EAF1FF;border:3px solid #0B4FD6;border-radius:16px;padding:22px 12px">'
              '<div style="font-size:16px;font-weight:700;color:#0C1526;margin:0 0 8px">Sizning kodingiz:</div>'
              f'<div role="text" aria-label="Kod: {spaced}" style="font-family:Consolas,\'Courier New\',monospace;font-size:44px;line-height:1.2;'
              f'font-weight:700;letter-spacing:10px;color:#0C1526">{code[:3]}&nbsp;{code[3:]}</div></td></tr></table>')
    if button:
        p += ('<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 24px"><tr><td style="border-radius:14px;background:#0B4FD6">'
              f'<a href="{hesc(button[1])}" style="display:inline-block;padding:16px 30px;font-size:19px;font-weight:700;color:#FFFFFF;'
              f'text-decoration:underline;border-radius:14px">{hesc(button[0])}</a></td></tr></table>'
              f'<p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#3A4660">Tugma ishlamasa, bu havolani brauzerga nusxalang:<br>'
              f'<span style="word-break:break-all;color:#0B4FD6">{hesc(button[1])}</span></p>')
    if note:
        p += (f'<p style="margin:8px 0 0;padding:14px 16px;background:#F3F5F9;border-left:5px solid #586174;border-radius:8px;'
              f'font-size:16px;line-height:1.6;color:#2A3448">{hesc(note)}</p>')
    site = f'<a href="{hesc(SITE_URL)}" style="color:#0B4FD6">INCLUSA saytini ochish</a> · ' if SITE_URL and links else ""
    return f"""<!doctype html><html lang="uz" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>{hesc(title)}</title></head>
<body style="margin:0;padding:0;background:#E9EEF6;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">{hesc(preheader or title)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#E9EEF6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;background:#FFFFFF;border-radius:20px;border:1px solid #CBD6EA">
<tr><td style="padding:22px 28px;border-bottom:4px solid #0B4FD6;font-family:Arial,Helvetica,sans-serif">
<img src="cid:inclusa-logo" width="44" height="44" alt="" style="vertical-align:middle;border-radius:10px;margin-right:10px">
<span style="font-size:24px;font-weight:800;letter-spacing:3px;color:#0B4FD6;vertical-align:middle">INCLUSA</span>
<span style="display:block;font-size:14px;color:#3A4660;margin-top:2px">Inklyuziv ish va ta’lim platformasi</span></td></tr>
<tr><td style="padding:28px;font-family:Arial,Helvetica,sans-serif">
<h1 style="margin:0 0 18px;font-size:27px;line-height:1.3;color:#0C1526">{hesc(title)}</h1>{p}</td></tr>
<tr><td style="padding:18px 28px 24px;border-top:1px solid #DCE3EF;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#3A4660">
{site}Savolingiz bo‘lsa, shu xatga javob yozing.<br>Bu xat avtomatik yuborildi.</td></tr>
</table></td></tr></table></body></html>"""


def mail_text(title, lines, code=None, button=None, note="", links=True):
    out = [title, ""] + [x + "\n" for x in lines]
    if code:
        out += [f"Kod: {code}  ({' '.join(code)})", ""]
    if button:
        out += [f"{button[0]}: {button[1]}", ""]
    if note:
        out += [note, ""]
    out += ["—", "INCLUSA — inklyuziv ish va ta’lim platformasi" + (f"\n{SITE_URL}" if SITE_URL and links else "")]
    return "\n".join(out)


def _send_mail(to, subject, text, html=None):
    m = EmailMessage()
    m["From"] = formataddr((SMTP_FROM, SMTP_USER))
    m["To"] = to
    m["Subject"] = subject
    m["Reply-To"] = SMTP_USER
    m["Date"] = formatdate(localtime=True)
    m["Message-ID"] = make_msgid(domain=SMTP_USER.split("@")[-1] or "inclusa.local")
    m.set_content(text)
    if html:
        m.add_alternative(html, subtype="html")
        logo = BASE / "www" / "logo-mark.png"
        if "cid:inclusa-logo" in html and logo.exists():  # logotip xat ichida (tashqi havola emas — spamga ta’sir qilmaydi)
            m.get_payload()[1].add_related(logo.read_bytes(), "image", "png", cid="<inclusa-logo>")
    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=20) as srv:
        srv.starttls()
        srv.login(SMTP_USER, SMTP_PASS)
        srv.send_message(m)


async def send_mail(to, subject, text, html=None):
    if not (SMTP_HOST and SMTP_USER and SMTP_PASS):
        raise RuntimeError("SMTP sozlanmagan")
    await asyncio.to_thread(_send_mail, to, subject, text, html)


def mail_later(to, subject, text, html=None):
    """Javobni kutdirmaydigan xabar (admin va foydalanuvchiga bildirish)."""
    async def go():
        try:
            await send_mail(to, subject, text, html)
        except Exception as e:  # noqa: BLE001
            log.warning("mail %s: %s", to, e)
    if to and SMTP_HOST:
        asyncio.get_running_loop().create_task(go())


def mail_pretty(to, subject, title, lines, button=None, note="", later=True):
    args = (to, subject, mail_text(title, lines, button=button, note=note), mail_html(title, lines, button=button, note=note))
    return mail_later(*args) if later else send_mail(*args)


# kod mavzu qatorida ham — bildirishnomaning o‘zida ko‘rinadi, xatni ochish shart emas
CODE_MAIL = {"verify": ("{code} — INCLUSA tasdiqlash kodi", "Emailingizni tasdiqlang",
                        ["Assalomu alaykum! Siz INCLUSA saytida ro‘yxatdan o‘tyapsiz.",
                         "Quyidagi 6 xonali kodni saytdagi «Tasdiqlash kodi» maydoniga yozing."],
                        "Kod 15 daqiqa amal qiladi. Agar siz ro‘yxatdan o‘tmagan bo‘lsangiz, bu xatga e’tibor bermang — hech narsa o‘zgarmaydi."),
             "reset": ("{code} — INCLUSA parolni tiklash kodi", "Parolni tiklash",
                       ["Assalomu alaykum! Siz INCLUSA hisobingiz parolini tiklashni so‘radingiz.",
                        "Quyidagi 6 xonali kodni saytga yozing va yangi parol tanlang."],
                       "Kod 15 daqiqa amal qiladi. Agar parolni siz so‘ramagan bo‘lsangiz, bu xatga e’tibor bermang — parolingiz o‘zgarmaydi.")}


async def send_code(email, kind):
    code = f"{secrets.randbelow(1_000_000):06d}"
    subj, title, lines, note = CODE_MAIL[kind]
    await send_mail(email, subj.format(code=code), mail_text(title, lines, code=code, note=note, links=False),
                    mail_html(title, lines, code=code, note=note, preheader=f"Kodingiz: {code}", links=False))
    with db() as c:
        c.execute("INSERT OR REPLACE INTO codes(email,kind,hash,expires,tries) VALUES(?,?,?,?,0)",
                  (email, kind, hashlib.sha256(code.encode()).hexdigest(), now() + 900))


def take_code(email, kind, code):
    with db() as c:
        r = c.execute("SELECT * FROM codes WHERE email=? AND kind=?", (email, kind)).fetchone()
        if not r or r["expires"] < now() or r["tries"] >= 5:
            return "Kod eskirgan. Yangi kod so‘rang"
        c.execute("UPDATE codes SET tries=tries+1 WHERE email=? AND kind=?", (email, kind))
        if not hmac.compare_digest(r["hash"], hashlib.sha256(re.sub(r"\D", "", str(code or "")).encode()).hexdigest()):
            return "Kod noto‘g‘ri"
        c.execute("DELETE FROM codes WHERE email=? AND kind=?", (email, kind))
    return None


def mask(v):
    """Logga to‘liq email/telefon yozilmaydi: otab***033@gmail.com"""
    v = str(v or "")
    if "@" in v:
        a, d = v.split("@", 1)
        return (a[:4] + "***" + a[-3:] if len(a) > 7 else a[:2] + "***") + "@" + d
    return v[:3] + "***" + v[-3:] if len(v) > 6 else "***"


def norm_email(v):
    v = str(v or "").strip().lower()[:200]
    return v if EMAIL_RE.match(v) else ""


def emp_contacts(b, email=""):
    """Admin bog‘lanishi uchun aloqa — bitta maydonda (telefon, Telegram, email — qaysi biri qulay bo‘lsa)."""
    contact = s(b.get("contact"), 300)
    if len(re.sub(r"\W", "", contact)) < 5:
        return None, "Aloqa uchun telefon raqam, Telegram yoki email yozing"
    return {"contact": contact, "cemail": email}, None


def signup_emp(b, email=""):
    """Ro‘yxatdan o‘tishdagi ish beruvchi / mentor ma’lumoti; mutaxassis uchun None."""
    kind = b.get("kind")
    if kind not in ("employer", "mentor"):
        return None, None
    co, about = s(b.get("co"), 80), s(b.get("about"), 600)
    if kind == "mentor":
        co = co or "Mentor"
    if not co or not about:
        return None, ("Kompaniya nomi va faoliyatini yozing" if kind == "employer" else "Tajribangiz haqida yozing")
    ct, bad = emp_contacts(b, email)
    if bad:
        return None, bad
    return {"kind": kind, "status": "pending", "co": co, "about": about, **ct, "at": now(), "signup": True}, None


def tell_admins(u):
    e = emp_of(u)
    who = "Ish beruvchi" if e.get("kind") == "employer" else "Mentor"
    lines = [f"{who} sifatida yangi ariza keldi.", f"Ism: {u['name']}", f"Email: {u['email'] or '-'}",
             f"Kompaniya: {e.get('co', '')}", f"Faoliyat: {e.get('about', '')}",
             f"Aloqa: {e.get('contact', '') or '-'}", f"Hisob emaili: {u['email'] or '-'}"]
    btn = ("Arizani ko‘rish", SITE_URL + "/#/adminroles") if SITE_URL else None
    for a in ADMIN_EMAILS:
        mail_pretty(a, f"INCLUSA: yangi {who.lower()} arizasi — {u['name']}", "Yangi ariza", lines, button=btn,
                    note="Ariza beruvchi bilan bog‘lanib, kerakli hujjatlarni oling, so‘ng admin paneldagi «Arizalar» bo‘limida tasdiqlang yoki rad eting.")


def session_reply(request, u, extra=None):
    resp = web.json_response({"user": pub_user(u), "state": load_state(u["id"]), **(extra or {})})
    new_session(resp, u["id"], request)
    return resp


def after_verify(request, u, state=None):
    """Email tasdiqlangach: mutaxassis darhol kiradi, ish beruvchi / mentor admin tasdig‘ini kutadi."""
    if isinstance(state, dict) and not load_state(u["id"]):
        save_state(u["id"], state)
    if emp_of(u).get("signup") and emp_of(u).get("status") == "pending":
        tell_admins(u)
    if gate(u):
        return err(gate(u), 403)
    return session_reply(request, u, {"new": True})


async def register(request):
    if limited("reg:" + client_ip(request), 40, 3600):
        return err("Juda ko‘p urinish. Keyinroq qayta urining", 429)
    b = await request.json()
    email, name, pw = norm_email(b.get("email")), s(b.get("name"), 60), str(b.get("password") or "")
    if not email:
        return err("Email manzilini to‘g‘ri kiriting (masalan, ism@gmail.com)")
    if not name:
        return err("Ismingizni kiriting")
    if len(pw) < 6:
        return err("Parol kamida 6 belgidan iborat bo‘lsin")
    e, bad = signup_emp(b, email)
    if bad:
        return err(bad)
    with db() as c:
        old = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if old and old["email_ok"]:
        if old["google"] and not old["pw"]:
            return err("Bu email Google orqali ro‘yxatdan o‘tgan — pastdagi Google tugmasi bilan kiring", 409)
        return err("Bu email ro‘yxatdan o‘tgan. «Kirish» oynasida parolingiz bilan kiring", 409)
    try:
        await send_code(email, "verify")
    except Exception as ex:  # noqa: BLE001
        log.warning("verify mail %s: %s", email, ex)
        return err("Tasdiqlash kodini yuborib bo‘lmadi. Emailni tekshirib qayta urining", 503)
    emp = json.dumps(e, ensure_ascii=False) if e else None
    with db() as c:
        if old:  # tasdiqlanmagan eski urinish — ma’lumot yangilanadi
            c.execute("UPDATE users SET name=?, pw=?, emp=?, role='learner' WHERE id=?", (name, hash_pw(pw), emp, old["id"]))
            uid = old["id"]
        else:
            uid = c.execute("INSERT INTO users(email,name,pw,role,created,seen,emp,email_ok) VALUES(?,?,?,?,?,?,?,0)",
                            (email, name, hash_pw(pw), "learner", now(), now(), emp)).lastrowid
    state = b.get("state")
    if isinstance(state, dict):
        save_state(uid, state)
    event(uid, "register")
    return web.json_response({"verify": True, "email": email})


async def verify_email(request):
    b = await request.json()
    email = norm_email(b.get("email"))
    if limited("vf:" + email, 10, 600):
        return err("Juda ko‘p urinish. Biroz kuting", 429)
    bad = take_code(email, "verify", b.get("code"))
    if bad:
        return err(bad)
    with db() as c:
        c.execute("UPDATE users SET email_ok=1 WHERE email=?", (email,))
        u = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if not u:
        return err("Hisob topilmadi", 404)
    return after_verify(request, u)


async def resend_code(request):
    b = await request.json()
    email, kind = norm_email(b.get("email")), ("reset" if b.get("kind") == "reset" else "verify")
    if not email:
        return err("Email manzilini to‘g‘ri kiriting")
    if limited("code:" + email, 3, 600) or limited("codeip:" + client_ip(request), 15, 3600):
        return err("Kod juda ko‘p so‘raldi. 10 daqiqadan keyin urining", 429)
    with db() as c:
        u = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if not u:  # inklyuziv platforma: noaniq javobdan ko‘ra aniq yo‘l-yo‘riq muhimroq
        return err("Bu email bilan hisob topilmadi. Yozilishini tekshiring yoki «Ro‘yxatdan o‘tish»ni tanlang", 404)
    if u and (kind == "reset" and u["email_ok"] or kind == "verify" and not u["email_ok"]):
        try:
            await send_code(email, kind)
        except Exception as ex:  # noqa: BLE001
            log.warning("code mail %s: %s", email, ex)
            return err("Xat yuborib bo‘lmadi. Keyinroq urining", 503)
    return web.json_response({"sent": True})


async def reset_pw(request):
    b = await request.json()
    email, pw = norm_email(b.get("email")), str(b.get("password") or "")
    if limited("rs:" + email, 10, 600):
        return err("Juda ko‘p urinish. Biroz kuting", 429)
    if len(pw) < 6:
        return err("Parol kamida 6 belgidan iborat bo‘lsin")
    bad = take_code(email, "reset", b.get("code"))
    if bad:
        return err(bad)
    log.info("parol tiklandi (%s)", mask(email))
    with db() as c:
        c.execute("UPDATE users SET pw=? WHERE email=?", (hash_pw(pw), email))
        u = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        if u:
            c.execute("DELETE FROM sessions WHERE user_id=?", (u["id"],))
    if not u:
        return err("Hisob topilmadi", 404)
    if gate(u):
        return web.json_response({"reset": True, "error": gate(u)})
    return session_reply(request, u)


async def login(request):
    ip = client_ip(request)
    if limited("login:" + ip, 40, 600):
        return err("Juda ko‘p urinish. 10 daqiqadan keyin urining", 429)
    b = await request.json()
    raw = str(b.get("login") or b.get("email") or b.get("phone") or "").strip()
    email = norm_email(raw) if "@" in raw else ""
    phone = "" if email else norm_phone(raw)
    with db() as c:
        if email:
            u = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        elif phone:
            u = c.execute("SELECT * FROM users WHERE phone=?", (phone,)).fetchone()
        else:
            u = None
    if not u:
        log.warning("login: hisob topilmadi (%s)", mask(email or phone or raw))
        return err("Bu email yoki telefon bilan hisob topilmadi. Yozilishini tekshiring yoki «Ro‘yxatdan o‘tish»ni tanlang", 401)
    if phone not in TEST_PHONES and not check_pw(str(b.get("password") or ""), u["pw"]):
        log.warning("login: parol xato (%s, id=%s)", mask(email or phone), u["id"])
        if u["google"] and not u["pw"]:  # parolsiz (faqat Google) hisob
            return err("Bu hisob Google orqali ochilgan: Google tugmasi bilan kiring yoki «Parolni unutdingizmi?» orqali parol o‘rnating", 401)
        return err("Login yoki parol noto‘g‘ri", 401)
    if email and not u["email_ok"]:
        try:
            await send_code(email, "verify")
        except Exception as ex:  # noqa: BLE001
            log.warning("verify mail %s: %s", email, ex)
        return web.json_response({"verify": True, "email": email}, status=403)
    if gate(u):
        return err(gate(u), 403)
    return session_reply(request, u)


async def google_login(request):
    if not GOOGLE_CLIENT_ID:
        return err("Google orqali kirish hali sozlanmagan", 503)
    if limited("g:" + client_ip(request), 30, 600):
        return err("Juda ko‘p urinish. Biroz kuting", 429)
    b = await request.json()
    cred = str(b.get("credential") or "")
    try:
        async with request.app["http"].get("https://oauth2.googleapis.com/tokeninfo", params={"id_token": cred},
                                           timeout=aiohttp.ClientTimeout(total=15)) as r:
            info = await r.json(content_type=None)
            ok = r.status == 200
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
        return err("Google bilan bog‘lanib bo‘lmadi. Qayta urining", 502)
    if not ok or info.get("aud") != GOOGLE_CLIENT_ID or info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        return err("Google tasdig‘i yaroqsiz", 401)
    email = norm_email(info.get("email"))
    if not email or str(info.get("email_verified")).lower() != "true":
        return err("Google emaili tasdiqlanmagan", 400)
    sub = str(info.get("sub") or "")
    with db() as c:
        u = c.execute("SELECT * FROM users WHERE google=? OR email=? ORDER BY google=? DESC", (sub, email, sub)).fetchone()
    if u:
        with db() as c:
            c.execute("UPDATE users SET google=?, email_ok=1, email=COALESCE(email, ?) WHERE id=?", (sub, email, u["id"]))
            u = c.execute("SELECT * FROM users WHERE id=?", (u["id"],)).fetchone()
        if gate(u):
            return err(gate(u), 403)
        return session_reply(request, u)
    # yangi hisob: ro‘yxatdan o‘tish sahifasida tanlangan rol bilan
    e, bad = signup_emp(b, email)
    if bad:
        return err(bad)
    name = s(info.get("name"), 60) or email.split("@")[0]
    with db() as c:
        uid = c.execute("INSERT INTO users(email,email_ok,google,name,pw,role,created,seen,emp) VALUES(?,1,?,?,?,?,?,?,?)",
                        (email, sub, name, "", "learner", now(), now(), json.dumps(e, ensure_ascii=False) if e else None)).lastrowid
        u = c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    event(uid, "register")
    return after_verify(request, u, b.get("state"))


@need_user
async def set_phone(request):
    u = request["user"]
    b = await request.json()
    raw = str(b.get("phone") or "").strip()
    phone = norm_phone(raw) if raw else None
    if raw and not phone:
        return err("Telefon raqamini to‘g‘ri kiriting (masalan, 90 123 45 67)")
    try:
        with db() as c:
            c.execute("UPDATE users SET phone=? WHERE id=?", (phone, u["id"]))
            r = c.execute("SELECT * FROM users WHERE id=?", (u["id"],)).fetchone()
    except sqlite3.IntegrityError:
        return err("Bu raqam boshqa hisobga bog‘langan")
    return web.json_response({"user": pub_user(r)})


async def logout(request):
    sid = request.cookies.get(COOKIE)
    if sid:
        with db() as c:
            c.execute("DELETE FROM sessions WHERE sid=?", (sid,))
    resp = web.json_response({"ok": True})
    resp.del_cookie(COOKIE, path="/")
    return resp


async def me(request):
    u = user_of(request)
    if not u:
        return web.json_response({"user": None, "ai": bool(GROQ_KEY), "google": GOOGLE_CLIENT_ID})
    return web.json_response({"user": pub_user(u), "state": load_state(u["id"]), "ai": bool(GROQ_KEY), "google": GOOGLE_CLIENT_ID})


@need_user
async def delete_me(request):
    uid = request["user"]["id"]
    with db() as c:
        c.execute("DELETE FROM apps WHERE user_id=? OR job_id IN (SELECT id FROM jobs WHERE user_id=?)", (uid, uid))
        for t in ("jobs", "states", "sessions", "mentor_req", "events"):
            c.execute(f"DELETE FROM {t} WHERE user_id=?", (uid,))
        c.execute("DELETE FROM follows WHERE follower=? OR followee=?", (uid, uid))
        c.execute("DELETE FROM users WHERE id=?", (uid,))
    resp = web.json_response({"ok": True})
    resp.del_cookie(COOKIE, path="/")
    return resp


# ---------------- holat ----------------
def load_state(uid):
    with db() as c:
        r = c.execute("SELECT data FROM states WHERE user_id=?", (uid,)).fetchone()
    try:
        return json.loads(r["data"]) if r else None
    except ValueError:
        return None


def save_state(uid, st):
    st = {k: v for k, v in st.items() if k not in ("jobs", "apps")}
    data = json.dumps(st, ensure_ascii=False)
    if len(data) > 400_000:
        raise web.HTTPRequestEntityTooLarge(max_size=400_000, actual_size=len(data))
    with db() as c:
        c.execute("INSERT INTO states VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated=excluded.updated",
                  (uid, data, now()))
        if st.get("user"):
            c.execute("UPDATE users SET name=? WHERE id=?", (s(st["user"], 60), uid))


@need_user
async def put_state(request):
    b = await request.json()
    if not isinstance(b, dict):
        return err("Noto‘g‘ri maʼlumot")
    save_state(request["user"]["id"], b)
    return web.json_response({"ok": True})


@need_user
async def track(request):
    b = await request.json()
    kind = s(b.get("kind"), 30)
    if kind in ("lesson", "task", "project", "quiz", "hired", "income", "mentor", "interview"):
        event(request["user"]["id"], kind)
    return web.json_response({"ok": True})


# ---------------- ishlar ----------------
JOB_FIELDS = {"co": 80, "title": 120, "type": 20, "skill": 40, "pay": 60, "fmt": 60, "acc": 300, "desc": 1200}


def job_title(d):
    """Sarlavha bo‘sh yoki ma’nosiz («.») bo‘lsa — ko‘nikmadan nom."""
    t = str(d.get("title") or "")
    return t if len(re.sub(r"[\W_]", "", t)) >= 3 else f"{d.get('skill') or 'Ish'} bo‘yicha ish"


def job_out(r, extra=None):
    d = json.loads(r["data"])
    d["title"] = job_title(d)
    d.update(id="e" + str(r["id"]), owner=r["user_id"], created=r["created"], real=True)
    if "owner_name" in r.keys():
        d.update(ownerName=r["owner_name"] or "")
    if "owner_emp" in r.keys():
        e = emp_of({"emp": r["owner_emp"]})
        d.update(emp={"co": e.get("co", ""), "about": e.get("about", ""), "ok": e.get("status") == "ok"})
    if extra:
        d.update(extra)
    return d


async def list_jobs(request):
    with db() as c:
        rows = c.execute("SELECT j.*, u.name AS owner_name, u.role AS owner_role, u.phone AS owner_phone, u.email AS owner_email, u.email_ok AS owner_email_ok, u.emp AS owner_emp, u.id AS uid "
                         "FROM jobs j JOIN users u ON u.id=j.user_id WHERE j.active=1 ORDER BY j.id DESC LIMIT 200").fetchall()
    # faqat tasdiqlangan ish beruvchi (yoki admin) e’lonlari ko‘rinadi
    rows = [r for r in rows if r["owner_role"] == "employer" or is_admin({"id": r["uid"], "phone": r["owner_phone"], "email": r["owner_email"], "email_ok": r["owner_email_ok"]})]
    return web.json_response({"jobs": [job_out(r) for r in rows]})


@need_user
async def make_job(request):
    u = request["user"]
    if u["role"] != "employer" and not is_admin(u):
        return err("E’lon joylash uchun ish beruvchi arizangiz admin tomonidan tasdiqlanishi kerak", 403)
    if limited(f"job:{u['id']}", 10, 3600):
        return err("Soatiga 10 tadan ortiq eʼlon berib boʻlmaydi", 429)
    b = await request.json()
    d = {k: s(b.get(k), n) for k, n in JOB_FIELDS.items()}
    if not d["co"] or not d["title"] or not d["pay"]:
        return err("Kompaniya, lavozim va to‘lovni kiriting")
    if len(re.sub(r"[\W_]", "", d["title"])) < 3:
        return err("Lavozim nomini aniq yozing (masalan, «SMM mutaxassisi»)")
    if d["type"] not in ("Frilans", "Doimiy ish"):
        d["type"] = "Frilans"
    d["safe"] = bool(b.get("safe"))
    with db() as c:
        jid = c.execute("INSERT INTO jobs(user_id,data,created) VALUES(?,?,?)",
                        (u["id"], json.dumps(d, ensure_ascii=False), now())).lastrowid
        r = c.execute("SELECT * FROM jobs WHERE id=?", (jid,)).fetchone()
    event(u["id"], "job")
    return web.json_response({"job": job_out(r)})


def own_job(c, jid, uid):
    return c.execute("SELECT * FROM jobs WHERE id=? AND user_id=?", (jid, uid)).fetchone()


def jid_of(v):
    try:
        return int(str(v).lstrip("e"))
    except ValueError:
        raise web.HTTPNotFound()


@need_user
async def del_job(request):
    jid = jid_of(request.match_info["id"])
    with db() as c:
        if not own_job(c, jid, request["user"]["id"]):
            return err("Eʼlon topilmadi", 404)
        c.execute("DELETE FROM apps WHERE job_id=?", (jid,))
        c.execute("DELETE FROM jobs WHERE id=?", (jid,))
    return web.json_response({"ok": True})


STATUSES = ["Yuborildi", "Ko‘rib chiqilmoqda", "Saralandi", "Suhbat", "Qabul qilindi", "Rad etildi", "Qaytarib olindi"]
# Adolatli to‘lov (namuna): buyurtmachi pulni oldindan "band qiladi", ish qabul qilingach o‘tkaziladi
DEAL = ["Kelishildi", "To‘lov band qilindi", "Ish topshirildi", "Qabul qilindi va to‘landi", "Nizo ochildi"]


def app_out(r, c, owner=False):
    j = c.execute("SELECT * FROM jobs WHERE id=?", (r["job_id"],)).fetchone()
    u = c.execute("SELECT name FROM users WHERE id=?", (r["user_id"],)).fetchone()
    out = {"id": r["id"], "job": "e" + str(r["job_id"]), "jobTitle": job_title(json.loads(j["data"])) if j else "",
           "user": u["name"] if u else "", "status": r["status"], "projects": json.loads(r["projects"] or "[]"),
           "note": r["note"] or "", "date": time.strftime("%Y-%m-%d", time.localtime(r["created"])),
           "deal": json.loads(r["deal"]) if r["deal"] else None}
    if owner and "cv" in r.keys() and r["cv"]:
        try:
            out["cv"] = json.loads(r["cv"])
        except ValueError:
            pass
    return out


def clean_cv(v, u):
    """Arizachi rozilik bergan ma’lumot: aloqa serverdagi hisobdan olinadi (parol hech qachon yuborilmaydi)."""
    v = v if isinstance(v, dict) else {}
    t = lambda x, n: s(x, n) if isinstance(x, str) else ""
    lst = lambda x, n, m: [t(i, m) for i in (x if isinstance(x, list) else []) if isinstance(i, str)][:n]
    ava = v.get("avatar") if isinstance(v.get("avatar"), str) and v["avatar"].startswith("data:image/") and len(v["avatar"]) < 400_000 else ""
    lessons = [{"title": t(x.get("title"), 120), "area": t(x.get("area"), 40), "parts": t(x.get("parts"), 20), "quiz": t(x.get("quiz"), 20)}
               for x in (v.get("lessons") or [])[:40] if isinstance(x, dict)]
    projects = [{"title": t(x.get("title"), 80), "desc": t(x.get("desc"), 300), "url": t(x.get("url"), 300) if str(x.get("url", "")).startswith(("http://", "https://")) else "",
                 "ai": t(str(x.get("ai", "")), 10)} for x in (v.get("projects") or [])[:8] if isinstance(x, dict)]
    return {"name": u["name"], "email": u["email"] or "", "phone": ("+" + u["phone"]) if u["phone"] else "",
            "tel2": t(v.get("tel2"), 40), "headline": t(v.get("headline"), 120), "bio": t(v.get("bio"), 800), "dir": t(v.get("dir"), 40),
            "level": t(v.get("level"), 30), "score": max(0, min(10000, int(v.get("score") or 0))) if str(v.get("score") or 0).isdigit() else 0,
            "skills": lst(v.get("skills"), 15, 40), "langs": lst(v.get("langs"), 8, 40), "acc": lst(v.get("acc"), 8, 80),
            "lessons": lessons, "projects": projects, "avatar": ava, "at": now(),
            "certs": [{"title": t(x.get("title"), 120), "pct": max(0, min(100, int(x.get("pct") or 0))) if str(x.get("pct") or 0).isdigit() else 0,
                       "at": int(x.get("at") or 0) if str(x.get("at") or 0).isdigit() else 0}
                      for x in (v.get("certs") or [])[:10] if isinstance(x, dict) and x.get("title")]}


@need_user
async def apply_job(request):
    u = request["user"]
    b = await request.json()
    jid = jid_of(b.get("job"))
    projects = [p for p in b.get("projects") or [] if isinstance(p, dict)][:5]
    projects = [{"title": s(p.get("title"), 80), "url": s(p.get("url"), 300) if str(p.get("url", "")).startswith(("http://", "https://")) else "",
                 "desc": s(p.get("desc"), 200)} for p in projects]
    if b.get("consent") is not True:
        return err("Ariza uchun shaxsiy ma’lumotlarni ish beruvchiga yuborishga rozilik bering")
    cv = json.dumps(clean_cv(b.get("cv"), u), ensure_ascii=False)
    with db() as c:
        j = c.execute("SELECT * FROM jobs WHERE id=? AND active=1", (jid,)).fetchone()
        if not j:
            return err("Eʼlon topilmadi", 404)
        if j["user_id"] == u["id"]:
            return err("O‘z eʼloningizga ariza berib bo‘lmaydi")
        try:
            aid = c.execute("INSERT INTO apps(job_id,user_id,status,projects,note,created,updated,cv) VALUES(?,?,?,?,?,?,?,?)",
                            (jid, u["id"], "Yuborildi", json.dumps(projects, ensure_ascii=False), s(b.get("note"), 600), now(), now(), cv)).lastrowid
        except sqlite3.IntegrityError:
            return err("Bu eʼlonga ariza yuborgansiz")
        r = c.execute("SELECT * FROM apps WHERE id=?", (aid,)).fetchone()
        out = app_out(r, c)
    event(u["id"], "apply")
    return web.json_response({"app": out})


@need_user
async def my_apps(request):
    uid = request["user"]["id"]
    with db() as c:
        mine = [app_out(r, c) for r in c.execute("SELECT * FROM apps WHERE user_id=? ORDER BY id DESC", (uid,))]
        incoming = [app_out(r, c, owner=True) for r in c.execute(
            "SELECT a.* FROM apps a JOIN jobs j ON j.id=a.job_id WHERE j.user_id=? ORDER BY a.id DESC", (uid,))]
        jobs = [job_out(r) for r in c.execute("SELECT * FROM jobs WHERE user_id=? ORDER BY id DESC", (uid,))]
    return web.json_response({"mine": mine, "incoming": incoming, "jobs": jobs})


@need_user
async def patch_app(request):
    uid = request["user"]["id"]
    aid = int(request.match_info["id"])
    b = await request.json()
    with db() as c:
        r = c.execute("SELECT a.*, j.user_id AS owner FROM apps a JOIN jobs j ON j.id=a.job_id WHERE a.id=?", (aid,)).fetchone()
        if not r or uid not in (r["user_id"], r["owner"]):
            return err("Ariza topilmadi", 404)
        st = b.get("status")
        if st:
            if st not in STATUSES:
                return err("Noto‘g‘ri holat")
            if r["user_id"] == uid and st != "Qaytarib olindi":
                return err("Faqat arizani qaytarib olish mumkin")
            if r["owner"] == uid and st == "Qaytarib olindi":
                return err("Noto‘g‘ri holat")
            if r["status"] == "Qaytarib olindi":
                return err("Ariza qaytarib olingan")
            c.execute("UPDATE apps SET status=?, updated=? WHERE id=?", (st, now(), aid))
            if st == "Qabul qilindi":
                event(r["user_id"], "hired", c)
        dl = b.get("deal")
        if dl:
            if dl not in DEAL:
                return err("Noto‘g‘ri bosqich")
            deal = json.loads(r["deal"]) if r["deal"] else {"log": []}
            # buyurtmachi pulni band qiladi va qabul qiladi, ijrochi ishni topshiradi, nizoni ikkalasi ham ochadi
            who_ok = {"Kelishildi": r["owner"], "To‘lov band qilindi": r["owner"], "Ish topshirildi": r["user_id"],
                      "Qabul qilindi va to‘landi": r["owner"]}.get(dl)
            if who_ok is not None and who_ok != uid:
                return err("Bu bosqichni boshqa tomon tasdiqlaydi")
            deal["stage"] = dl
            if b.get("amount"):
                deal["amount"] = max(0, min(10**10, int(b["amount"])))
            deal["log"].append({"stage": dl, "at": now(), "by": "ijrochi" if uid == r["user_id"] else "buyurtmachi"})
            c.execute("UPDATE apps SET deal=?, updated=? WHERE id=?", (json.dumps(deal, ensure_ascii=False), now(), aid))
            if dl == "Qabul qilindi va to‘landi":
                event(r["user_id"], "paid", c)
        out = app_out(c.execute("SELECT * FROM apps WHERE id=?", (aid,)).fetchone(), c, owner=uid == r["owner"])
    return web.json_response({"app": out})


@need_user
@need_user
async def employer_apply(request):
    u = request["user"]
    b = await request.json()
    kind = "mentor" if b.get("kind") == "mentor" else "employer"
    co, about = s(b.get("co"), 80), s(b.get("about"), 600)
    if kind == "mentor":
        co = co or "Mentor"
    if not co or not about:
        return err("Kompaniya nomi va faoliyatini yozing" if kind == "employer" else "Tajribangiz haqida yozing")
    if u["role"] == kind:
        return err("Hisobingiz allaqachon tasdiqlangan")
    ct, bad = emp_contacts(b, u["email"] or "")
    if bad:
        return err(bad)
    e = {"kind": kind, "status": "pending", "co": co, "about": about, **ct, "at": now(), "signup": emp_of(u).get("signup", False)}
    with db() as c:
        c.execute("UPDATE users SET emp=? WHERE id=?", (json.dumps(e, ensure_ascii=False), u["id"]))
        r = c.execute("SELECT * FROM users WHERE id=?", (u["id"],)).fetchone()
    tell_admins(r)
    return web.json_response({"emp": "pending", "kind": kind, "user": pub_user(r)})


def need_admin(fn):
    @need_user
    async def wrap(request):
        if not is_admin(request["user"]):
            return err("Faqat admin uchun", 403)
        return await fn(request)
    return wrap


@need_admin
async def admin_employers(request):
    if request.method == "POST":
        b = await request.json()
        try:
            uid = int(b.get("id"))
        except (TypeError, ValueError):
            return err("Noto‘g‘ri foydalanuvchi")
        with db() as c:
            r = c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            if not r:
                return err("Topilmadi", 404)
            e = emp_of(r)
            e.update(status="ok" if b.get("ok") else "no", decided=now())
            c.execute("UPDATE users SET emp=?, role=? WHERE id=?",
                      (json.dumps(e, ensure_ascii=False), e.get("kind", "employer") if b.get("ok") else r["role"], uid))
        who = "mentor" if e.get("kind") == "mentor" else "ish beruvchi"
        if r["email"] and r["email_ok"]:
            if b.get("ok"):
                mail_pretty(r["email"], "INCLUSA: hisobingiz tasdiqlandi", "Hisobingiz tasdiqlandi",
                            [f"Assalomu alaykum, {r['name']}!", f"INCLUSA admini {who} hisobingizni tasdiqladi. Endi saytga kirishingiz mumkin."],
                            button=("Saytga kirish", SITE_URL + "/#/login") if SITE_URL else None)
            else:
                mail_pretty(r["email"], "INCLUSA: arizangiz bo‘yicha qaror", "Arizangiz bo‘yicha qaror",
                            [f"Assalomu alaykum, {r['name']}!", f"Afsuski, {who} arizangiz hozircha tasdiqlanmadi.",
                             "Mutaxassis sifatida saytdan foydalanishda davom etishingiz mumkin."],
                            note="Savolingiz bo‘lsa yoki qaror xato deb o‘ylasangiz, shu xatga javob yozing.")
    with db() as c:
        rows = c.execute("SELECT id, name, emp, email FROM users WHERE emp IS NOT NULL AND emp != ''").fetchall()
    out = []
    for r in rows:
        e = emp_of(r)
        if e.get("co"):
            out.append({"id": r["id"], "name": r["name"], "kind": e.get("kind", "employer"), "email": r["email"] or "",
                        **{k: e.get(k, "") for k in ("status", "co", "about", "contact", "phone", "tg", "cemail", "at")}})
    out.sort(key=lambda x: (x["status"] != "pending", -(x["at"] or 0)))
    return web.json_response({"items": out})


ROLES = ("learner", "employer", "mentor")


@need_admin
async def admin_role(request):
    b = await request.json()
    role = b.get("role")
    if role not in ROLES:
        return err("Noto‘g‘ri rol")
    try:
        uid = int(b.get("id"))
    except (TypeError, ValueError):
        return err("Noto‘g‘ri foydalanuvchi")
    with db() as c:
        r = c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        if not r:
            return err("Topilmadi", 404)
        e = emp_of(r)
        if role == "learner":
            e = {}
        else:
            e.update(kind=role, status="ok", decided=now())
            e.setdefault("co", r["name"])
        c.execute("UPDATE users SET role=?, emp=? WHERE id=?", (role, json.dumps(e, ensure_ascii=False) if e else None, uid))
    return web.json_response({"ok": True})


@need_admin
async def admin_users(request):
    with db() as c:
        rows = c.execute("SELECT u.id, u.phone, u.name, u.role, u.created, u.seen, u.emp, (SELECT COUNT(*) FROM jobs j WHERE j.user_id=u.id) jobs, "
                         "(SELECT COUNT(*) FROM apps a WHERE a.user_id=u.id) apps FROM users u ORDER BY u.id DESC LIMIT 300").fetchall()
    return web.json_response({"users": [{"id": r["id"], "name": r["name"], "role": r["role"], "created": r["created"], "seen": r["seen"],
                                         "emp": emp_of(r).get("status", ""), "jobs": r["jobs"], "apps": r["apps"],
                                         "admin": is_admin(r)} for r in rows]})


async def mentors_list(request):
    with db() as c:
        rows = c.execute("SELECT u.id, u.name, s.data FROM users u LEFT JOIN states s ON s.user_id=u.id WHERE u.role='mentor'").fetchall()
    out = []
    for r in rows:
        try:
            st = json.loads(r["data"] or "{}")
        except ValueError:
            st = {}
        out.append({"id": r["id"], "name": s(st.get("user") or r["name"], 60), "headline": s(st.get("headline"), 80),
                    "about": s(st.get("bio"), 600), "skills": clean_skills(st.get("skills")), "langs": clean_langs(st.get("langs"))})
    return web.json_response({"mentors": out})


@need_user
async def mentor_inbox(request):
    u = request["user"]
    with db() as c:
        if u["role"] == "mentor":
            rows = c.execute("SELECT r.*, u.name AS who FROM mentor_req r JOIN users u ON u.id=r.user_id WHERE r.mentor=? ORDER BY r.id DESC LIMIT 200",
                             (str(u["id"]),)).fetchall()
        else:
            rows = c.execute("SELECT r.*, COALESCE(u.name, r.mentor) AS who FROM mentor_req r LEFT JOIN users u ON CAST(u.id AS TEXT)=r.mentor "
                             "WHERE r.user_id=? ORDER BY r.id DESC LIMIT 200", (u["id"],)).fetchall()
    return web.json_response({"items": [{"id": r["id"], "who": r["who"], "msg": r["msg"], "reply": r["reply"] or "",
                                         "created": r["created"], "replied": r["replied"]} for r in rows]})


@need_user
async def mentor_reply(request):
    u = request["user"]
    if u["role"] != "mentor":
        return err("Faqat mentor javob bera oladi", 403)
    b = await request.json()
    txt = s(b.get("reply"), 1200)
    if not txt:
        return err("Javob yozing")
    with db() as c:
        n = c.execute("UPDATE mentor_req SET reply=?, replied=? WHERE id=? AND mentor=?",
                      (txt, now(), int(b.get("id") or 0), str(u["id"]))).rowcount
    return web.json_response({"ok": bool(n)}) if n else err("So‘rov topilmadi", 404)


@need_user
async def mentor_request(request):
    b = await request.json()
    mid = s(b.get("mentor"), 20)
    with db() as c:
        if mid.isdigit():
            m = c.execute("SELECT id FROM users WHERE id=? AND role='mentor'", (int(mid),)).fetchone()
            if not m:
                return err("Mentor topilmadi", 404)
            if m["id"] == request["user"]["id"]:
                return err("O‘zingizga so‘rov yubora olmaysiz")
        c.execute("INSERT INTO mentor_req(user_id,mentor,msg,created) VALUES(?,?,?,?)",
                  (request["user"]["id"], mid, s(b.get("msg"), 600), now()))
    event(request["user"]["id"], "mentor")
    return web.json_response({"ok": True})


async def videos(request):
    """Darslar uchun tanlangan YouTube videolari (data/videos.json)."""
    try:
        data = json.loads((BASE / "data" / "videos.json").read_text())
    except (OSError, ValueError):
        data = {}
    ok = lambda d: {k: v for k, v in d.items() if isinstance(v, dict) and re.fullmatch(r"[\w-]{11}", str(v.get("id", "")))}
    # darslar videolari + yo‘nalish bo‘yicha demo videolar (matnli darsi hali yo‘q yo‘nalishlar uchun)
    return web.json_response({**ok(data), "_areas": ok(data.get("areas") or {})})


async def impact(request):
    with db() as c:
        q = lambda sql, *a: c.execute(sql, a).fetchone()[0]
        ev = lambda k: q("SELECT COUNT(DISTINCT user_id) FROM events WHERE kind=?", k)
        out = {
            "users": q("SELECT COUNT(*) FROM users WHERE role='learner'"),
            "employers": q("SELECT COUNT(DISTINCT user_id) FROM jobs"),
            "learned": ev("lesson"),
            "tasks": ev("task"),
            "portfolios": ev("project"),
            "jobs": q("SELECT COUNT(*) FROM jobs WHERE active=1"),
            "apps": q("SELECT COUNT(*) FROM apps"),
            "hired": q("SELECT COUNT(*) FROM apps WHERE status='Qabul qilindi'"),
            "paid": q("SELECT COUNT(*) FROM events WHERE kind='paid'"),
            "mentor": q("SELECT COUNT(*) FROM mentor_req"),
            "interview": ev("interview"),
            "ai": q("SELECT COUNT(*) FROM events WHERE kind='ai'"),
        }
    return web.json_response(out)


# ---------------- AI ----------------
class AIError(Exception):
    pass


UZ_RULE = ("\nJavobni faqat o‘zbek tilida (lotin alifbosi) yoz. O‘ va G‘ harflarini ‘ belgisi bilan, tutuq belgisini ’ bilan yoz "
           "(masalan: o‘qish, g‘oya, ta’lim). Sodda, qisqa gaplar ishlat: foydalanuvchilar orasida ko‘rish, eshitish yoki "
           "o‘qishda qiyinchiligi bor insonlar bor. Kamsituvchi yoki achinish ohangidagi so‘zlar ishlatma. Faqat JSON qaytar.")
LANGS = {"ru": "\nОтвечай только на русском языке, простыми короткими фразами. Только JSON.",
         "en": "\nAnswer in plain, simple English. JSON only."}


CYR2LAT = str.maketrans("аеорсхуАЕОРСХУКМТНВкмтв", "aeopcxyAEOPCXYKMTHBkmtb")
MIXED = re.compile(r"\w*[a-zA-Z]\w*[\u0400-\u04FF]\w*|\w*[\u0400-\u04FF]\w*[a-zA-Z]\w*")


def uz_fix(v):
    if isinstance(v, str):
        v = MIXED.sub(lambda m: m.group(0).translate(CYR2LAT), v)
        v = re.sub(r"([OoGg])[ʻ'`ʼ’](?=[a-zA-Z])", r"\1‘", v)
        v = re.sub(r"(?<=[a-zA-Z])[ʼ'`](?=[a-zA-Z])", "’", v)
        # ‘ faqat o‘ va g‘ da; boshqa harfdan keyin u tutuq belgisi (e’lon, ma’lumot)
        return re.sub(r"(?<=[a-fh-np-zA-FH-NP-Z])‘(?=[a-zA-Z])", "’", v)
    if isinstance(v, list):
        return [uz_fix(x) for x in v]
    if isinstance(v, dict):
        return {k: uz_fix(x) for k, x in v.items()}
    return v


async def llm_json(app, system, user, lang="uz", max_tokens=1500, temperature=0.4, fallback=True):
    if not GROQ_KEY:
        raise AIError("AI kaliti sozlanmagan")
    system += LANGS.get(lang, UZ_RULE)
    payload = {"model": LLM_MODEL, "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
               "temperature": temperature, "max_completion_tokens": max_tokens,
               "response_format": {"type": "json_object"}, "reasoning_effort": "low"}
    for attempt in range(4):
        try:
            async with app["http"].post(f"{GROQ_URL}/chat/completions", json=payload,
                                        headers={"Authorization": f"Bearer {GROQ_KEY}"},
                                        timeout=aiohttp.ClientTimeout(total=40)) as r:
                data = await r.json(content_type=None)
                if r.status == 429 or r.status >= 500:
                    await asyncio.sleep(min(10, 1.5 * (attempt + 1)))
                    continue
                if r.status == 400 and (data.get("error") or {}).get("code") == "json_validate_failed":
                    continue
                if r.status != 200:
                    raise AIError((data.get("error") or {}).get("message", f"HTTP {r.status}"))
                res = json.loads(data["choices"][0]["message"]["content"])
                return uz_fix(res) if lang == "uz" else res
        except (aiohttp.ClientError, asyncio.TimeoutError, json.JSONDecodeError, KeyError) as e:
            log.warning("LLM xato (%s): %s", attempt, e)
            await asyncio.sleep(1)
    # kurs darslari doimiy saqlanadi — ularni faqat asosiy (kuchli) model yozadi; zaxira faqat suhbat uchun
    res = await ollama_json(app, system, user, max_tokens, temperature) if fallback else None
    if res is not None:
        return uz_fix(res) if lang == "uz" else res
    raise AIError("AI hozir band. Birozdan keyin qayta urining")


OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen3:8b")


async def ollama_json(app, system, user, max_tokens=1500, temperature=0.4):
    """Zaxira: serverdagi lokal model (Groq band yoki ishlamasa)."""
    try:
        async with app["http"].post(f"{OLLAMA_URL}/api/chat", json={
                "model": OLLAMA_MODEL, "stream": False, "format": "json", "think": False, "keep_alive": 0,
                "options": {"temperature": temperature, "num_predict": max_tokens},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]},
                timeout=aiohttp.ClientTimeout(total=240)) as r:
            data = await r.json(content_type=None)
            return json.loads(data["message"]["content"])
    except Exception as e:  # noqa: BLE001
        log.warning("Ollama zaxira xato: %s", e)
        return None


def ai_handler(kind, per_min=12):
    def deco(fn):
        async def wrap(request):
            u = user_of(request)
            key = f"ai:{u['id']}" if u else "ai:" + client_ip(request)
            if limited(f"{key}:{kind}", per_min if u or kind in ("intake", "helper") else 6, 60) or limited("ai-day:" + key, 300 if u else 150, 86400):
                return err("AI so‘rovlari chegarasiga yetdingiz. Birozdan keyin urining", 429)
            try:
                b = await request.json()
            except ValueError:
                return err("Noto‘g‘ri so‘rov")
            lang = b.get("lang") if b.get("lang") in ("ru", "en") else "uz"
            try:
                res = await fn(request.app, b, lang)
            except AIError as e:
                return err(str(e), 503)
            if u:
                event(u["id"], "ai")
            return web.json_response(res)
        return wrap
    return deco


def clip(v, n):
    return json.dumps(v, ensure_ascii=False)[:n] if not isinstance(v, str) else v[:n]


@ai_handler("tutor", 15)
async def ai_tutor(app, b, lang):
    lesson = b.get("lesson") or {}
    secs = [f"[{i + 1}] {s(x.get('t'), 120)}: {s(x.get('x'), 1500)}" for i, x in enumerate((lesson.get("s") or [])[:12]) if isinstance(x, dict)]
    hist = [f"{'O‘quvchi' if m.get('me') else 'Ustoz'}: {s(m.get('t'), 400)}" for m in (b.get("history") or [])[-6:] if isinstance(m, dict)]
    sys_ = ("Sen INCLUSA platformasidagi AI ustozsan. Imkoniyati cheklangan insonlarga kasb o‘rgatasan. "
            "Avvalo berilgan dars matniga tayan. Dars matnida bo‘lmasa, umumiy bilim bilan qisqa javob ber va buni 'Umumiy bilim' deb belgila. "
            "Javob 2-5 gap, misol bilan. Savol darsga umuman aloqasiz yoki zararli bo‘lsa, muloyim rad et va darsga qaytar. "
            'JSON: {"a": "javob", "section": bo‘lim raqami yoki 0, "followup": ["keyingi savol 1", "keyingi savol 2"]}')
    usr = (f"Dars: {s(lesson.get('title'), 120)} ({s(lesson.get('area'), 60)})\n" + "\n".join(secs) +
           f"\nO‘quvchi darajasi: {s(b.get('level'), 40)}\nSuhbat:\n" + "\n".join(hist) + f"\nSavol: {s(b.get('q'), 600)}")
    r = await llm_json(app, sys_, usr, lang, 900)
    return {"a": s(r.get("a"), 2000), "section": int(r.get("section") or 0) if str(r.get("section") or 0).isdigit() else 0,
            "followup": [s(x, 120) for x in (r.get("followup") or [])[:3]]}


@ai_handler("career", 6)
async def ai_career(app, b, lang):
    areas = [s(a, 40) for a in (b.get("areas") or [])[:12]]
    sys_ = ("Sen inklyuziv kasb maslahatchisisan. Foydalanuvchining qiziqishi, darajasi, maqsadi va (agar aytsa) qulaylik "
            "ehtiyojlariga qarab ro‘yxatdagi sohalardan 3 tasini tavsiya qil. Masofaviy ishlash imkoniyati, O‘zbekistondagi talab "
            "va boshlash osonligini hisobga ol. Nogironlik turini taxmin qilma, faqat aytilganini hisobga ol. "
            'JSON: {"top": [{"area": "ro‘yxatdagi aniq nom", "fit": 0-100, "why": "1-2 gap", "access": "qaysi qulayliklar bilan ishlasa bo‘ladi", '
            '"income": "boshlang‘ich daromad oralig‘i so‘mda, taxminiy", "plan": ["1-hafta: ...", "2-hafta: ...", "3-hafta: ...", "4-hafta: ..."]}], "tip": "bitta maslahat"}')
    usr = (f"Sohalar: {', '.join(areas)}\nQiziqishlar: {clip(b.get('interests'), 300)}\nDaraja: {s(b.get('level'), 60)}\n"
           f"Maqsad: {s(b.get('goal'), 200)}\nXohlagani: {s(b.get('want'), 80)}\nQulaylik ehtiyojlari: {s(b.get('needs'), 300)}\n"
           f"Qo‘shimcha: {s(b.get('about'), 400)}")
    r = await llm_json(app, sys_, usr, lang, 1800)
    top = []
    for x in (r.get("top") or [])[:3]:
        if isinstance(x, dict):
            top.append({"area": s(x.get("area"), 40), "fit": max(0, min(100, int(x.get("fit") or 0))) if str(x.get("fit", "")).isdigit() else 70,
                        "why": s(x.get("why"), 400), "access": s(x.get("access"), 300), "income": s(x.get("income"), 80),
                        "plan": [s(p, 160) for p in (x.get("plan") or [])[:6]]})
    return {"top": top, "tip": s(r.get("tip"), 300)}


@ai_handler("match", 8)
async def ai_match(app, b, lang):
    jobs = [{"id": s(j.get("id"), 20), "title": s(j.get("title"), 120), "skill": s(j.get("skill"), 40), "type": s(j.get("type"), 20),
             "fmt": s(j.get("fmt"), 60), "acc": s(j.get("acc"), 200)} for j in (b.get("jobs") or [])[:30] if isinstance(j, dict)]
    sys_ = ("Sen ish moslashtiruvchi AI'san. Nomzod profili va portfoliosi asosida har bir eʼlonga 0-100 moslik bahosini ber. "
            "Ko‘nikma, portfolio, ish formati va nomzod aytgan qulaylik ehtiyojlari bilan eʼlondagi qulayliklarni solishtir. "
            'JSON: {"items": [{"id": "eʼlon id", "score": 0-100, "why": "1 gap", "gap": "nimani o‘rganish kerak yoki bo‘sh"}]}')
    usr = (f"Nomzod: qiziqishlar {clip(b.get('interests'), 300)}; daraja {s(b.get('level'), 40)}; maqsad {s(b.get('goal'), 160)}; "
           f"qulaylik ehtiyojlari {s(b.get('needs'), 200)}; tugatgan darslar {clip(b.get('lessons'), 300)}; "
           f"portfolio {clip(b.get('projects'), 800)}\nEʼlonlar: {json.dumps(jobs, ensure_ascii=False)}")
    r = await llm_json(app, sys_, usr, lang, 1800, 0.2)
    ids = {j["id"] for j in jobs}
    items = []
    for x in r.get("items") or []:
        if isinstance(x, dict) and x.get("id") in ids:
            try:
                sc = max(0, min(100, int(x.get("score"))))
            except (TypeError, ValueError):
                continue
            items.append({"id": x["id"], "score": sc, "why": s(x.get("why"), 240), "gap": s(x.get("gap"), 200)})
    return {"items": items}


@ai_handler("brief", 6)
async def ai_brief(app, b, lang):
    sys_ = ("Sen ish simulyatorisan: haqiqiy buyurtmachi rolini o‘ynaysan. Berilgan soha va daraja uchun real hayotdagi "
            "kichik buyurtma topshirig‘ini yarat (O‘zbekistondagi kichik biznes uchun). Uni masofadan, 1-3 soatda bajarsa bo‘lsin. "
            'JSON: {"client": "buyurtmachi (o‘ylab topilgan, «namuna» ekanini bildiruvchi nom)", "title": "...", "brief": "buyurtmachi tilidan 3-5 gap", '
            '"deliver": "nima topshiriladi", "criteria": ["mezon 1", "mezon 2", "mezon 3"], "deadline": "masalan: 2 kun", "pay": "taxminiy narx so‘mda"}')
    r = await llm_json(app, sys_, f"Soha: {s(b.get('area'), 40)}\nDaraja: {s(b.get('level'), 40)}\nOldingi topshiriq: {s(b.get('prev'), 120)}",
                       lang, 1000, 0.8)
    return {k: s(r.get(k), 900) for k in ("client", "title", "brief", "deliver", "deadline", "pay")} | {
        "criteria": [s(x, 160) for x in (r.get("criteria") or [])[:5]]}


@ai_handler("review", 6)
async def ai_review(app, b, lang):
    sys_ = ("Sen talabchan, lekin mehribon mentor va buyurtmachisan. O‘quvchining ishini topshiriq mezonlari bo‘yicha bahola. "
            "Agar faqat havola berilgan bo‘lsa, uni ochib bo‘lmasligini hisobga olib, o‘quvchining izohiga tayan va buni aytib o‘t. "
            'JSON: {"score": 0-100, "verdict": "Qabul qilindi | Qayta ishlash kerak", "good": ["kuchli tomon"], "fix": ["aniq tuzatish"], "next": "keyingi qadam"}')
    usr = (f"Topshiriq: {s(b.get('title'), 160)}\nTavsif: {s(b.get('brief'), 900)}\nMezonlar: {clip(b.get('criteria'), 500)}\n"
           f"Havola: {s(b.get('url'), 300)}\nO‘quvchining ishi yoki izohi:\n{s(b.get('text'), 4000)}")
    r = await llm_json(app, sys_, usr, lang, 1200, 0.3)
    try:
        sc = max(0, min(100, int(r.get("score"))))
    except (TypeError, ValueError):
        sc = 0
    return {"score": sc, "verdict": s(r.get("verdict"), 40), "good": [s(x, 240) for x in (r.get("good") or [])[:4]],
            "fix": [s(x, 240) for x in (r.get("fix") or [])[:4]], "next": s(r.get("next"), 300)}


@ai_handler("simplify", 10)
async def ai_simplify(app, b, lang):
    mode = b.get("mode") if b.get("mode") in ("easy", "steps", "sign") else "easy"
    task = {"easy": "Matnni 'oson o‘qiladigan' ko‘rinishga keltir: juda qisqa gaplar, qiyin so‘zlar izohi bilan.",
            "steps": "Matnni bajariladigan qadamlar ro‘yxatiga aylantir.",
            "sign": "Matnni imo-ishora tili tarjimoniga qulay qilib, eng muhim kalit so‘zlar va qisqa jumlalarga ajrat."}[mode]
    r = await llm_json(app, "Sen qulaylik yordamchisisan. " + task +
                       ' JSON: {"text": "natija", "words": [{"w": "qiyin so‘z", "m": "maʼnosi"}]}', s(b.get("text"), 5000), lang, 1500, 0.2)
    return {"text": s(r.get("text"), 5000), "words": [{"w": s(x.get("w"), 40), "m": s(x.get("m"), 200)}
                                                      for x in (r.get("words") or [])[:8] if isinstance(x, dict)]}


@ai_handler("team", 4)
async def ai_team(app, b, lang):
    sys_ = ("Sen jamoa tuzuvchi AI'san. Loyiha g‘oyasi uchun kerakli rollarni aniqlab, berilgan nomzodlardan (agar bo‘lsa) moslarini tanla. "
            "Qulaylik ehtiyojlariga mos ishlash qoidalarini ham tavsiya qil (masalan, yozma muloqot, subtitr). "
            'JSON: {"roles": [{"role": "...", "skill": "soha", "task": "nima qiladi", "who": "nomzod nomi yoki bo‘sh"}], "rules": ["jamoa qoidasi"], "first": "birinchi qadam"}')
    r = await llm_json(app, sys_, f"G‘oya: {s(b.get('idea'), 600)}\nNomzodlar: {clip(b.get('people'), 1500)}", lang, 1400, 0.5)
    return {"roles": [{k: s(x.get(k), 200) for k in ("role", "skill", "task", "who")} for x in (r.get("roles") or [])[:6] if isinstance(x, dict)],
            "rules": [s(x, 200) for x in (r.get("rules") or [])[:5]], "first": s(r.get("first"), 300)}


@ai_handler("interview", 20)
async def ai_interview(app, b, lang):
    """AI ish beruvchi rolida suhbat o‘tkazadi: savol beradi, javobni tahlil qiladi, oxirida umumiy baho."""
    hist = [x for x in (b.get("turns") or [])[-12:] if isinstance(x, dict)]
    log_ = "\n".join(f"Savol: {s(x.get('q'), 400)}\nJavob: {s(x.get('a'), 1500)}" for x in hist)
    role = s(b.get("role"), 120)
    total = max(3, min(8, int(b.get("total") or 5)))
    final = len(hist) >= total
    base = (f"Sen «{role}» lavozimiga suhbat o‘tkazayotgan mehribon, lekin professional ish beruvchisan. "
            "Nomzod imkoniyati cheklangan inson bo‘lishi mumkin: nogironlik haqida savol berma, faqat ko‘nikma, tajriba, "
            "motivatsiya va vaziyatli savollar ber. Savollar qisqa va aniq bo‘lsin. ")
    if not final:
        sys_ = base + ('Oxirgi javobni qisqa tahlil qil va keyingi savolni ber. Birinchi savol bo‘lsa, feedback bo‘sh bo‘lsin. '
                       'JSON: {"feedback": "oxirgi javob haqida 1-2 gap: nima yaxshi, nimani qo‘shish kerak", '
                       '"tip": "STAR usuli kabi bitta qisqa maslahat", "question": "keyingi savol"}')
        r = await llm_json(app, sys_, f"Lavozim: {role}\nNomzod haqida: {s(b.get('about'), 400)}\n"
                                      f"Savol {len(hist) + 1}/{total}\nOldingi suhbat:\n{log_ or 'yo‘q'}", lang, 700, 0.6)
        return {"feedback": s(r.get("feedback"), 500), "tip": s(r.get("tip"), 200), "question": s(r.get("question"), 400), "final": False}
    sys_ = base + ('Suhbat tugadi. Nomzodni bahola. '
                   'JSON: {"score": 0-100, "scores": {"Muloqot": 0-100, "Mazmun": 0-100, "Ishonch": 0-100, "Aniqlik": 0-100}, '
                   '"verdict": "qisqa xulosa", "good": ["kuchli tomon"], "improve": ["aniq tavsiya"], "next": "keyingi qadam"}')
    r = await llm_json(app, sys_, f"Lavozim: {role}\nSuhbat:\n{log_}", lang, 1200, 0.3)

    def num(v):
        try:
            return max(0, min(100, int(v)))
        except (TypeError, ValueError):
            return 0
    sc = r.get("scores") if isinstance(r.get("scores"), dict) else {}
    return {"final": True, "score": num(r.get("score")), "scores": {k: num(sc.get(k)) for k in ("Muloqot", "Mazmun", "Ishonch", "Aniqlik")},
            "verdict": s(r.get("verdict"), 400), "good": [s(x, 240) for x in (r.get("good") or [])[:4]],
            "improve": [s(x, 240) for x in (r.get("improve") or [])[:4]], "next": s(r.get("next"), 300)}


HELP_ROUTES = {
    "home": "«Asosiy» — keyingi qadam va jarayon",
    "jobs": "«Buyurtmalar» — e’lonlar, AI moslash, ariza yuborish, arizalarim, xavfsiz bitim",
    "portfolio": "«Portfolio» — loyihalar qo‘shish, ko‘rinishini sozlash",
    "learn": "«O‘rganish» — darslar, video, AI ustoz, test",
    "careers": "«Kasblar» — katalog va AI kasb navigatori",
    "tasks": "«Amaliyot» — AI buyurtma beradi va ishni baholaydi",
    "interview": "«Suhbat mashqi» — AI bilan ish suhbatiga tayyorlanish",
    "employer": "«Buyurtmachi va ish beruvchi» (bosh sahifadagi «Buyurtma berish») — buyurtma yoki ish e’loni joylash, e’lon joylash, kelgan arizalar, xavfsiz bitim",
    "impact": "«Natijalar» — platformadagi haqiqiy ko‘rsatkichlar",
    "profile": "«Profil» — hisob, qulaylik sozlamalari, qulaylik yordamchisi (matnni soddalashtirish)",
    "login": "«Kirish» — hisobga kirish",
    "start": "«Ro‘yxatdan o‘tish» — AI bilan tanishuv",
}


@ai_handler("helper", 20)
async def ai_helper(app, b, lang):
    """Saytning umumiy AI yordamchisi: savolga javob beradi va kerakli bo‘limga yo‘naltiradi."""
    hist = [x for x in (b.get("history") or [])[-8:] if isinstance(x, dict)]
    log_ = "\n".join(f"{'Foydalanuvchi' if x.get('me') else 'Yordamchi'}: {s(x.get('t'), 600)}" for x in hist)
    me = b.get("me") if isinstance(b.get("me"), dict) else {}
    routes = "\n".join(f"- {k}: {v}" for k, v in HELP_ROUTES.items())
    sys_ = ("Sen INCLUSA platformasining samimiy AI yordamchisisan. INCLUSA nogironligi bo‘lgan mutaxassislarni masofaviy "
            "buyurtmalar va doimiy ish bilan bog‘laydi. Mutaxassis uchun bepul; buyurtmadan muvaffaqiyatli bitimda 10% xizmat haqi; "
            "beta davrida to‘lov tizimi ulanmagan va pul o‘tkazilmaydi. «Namuna» belgili e’lonlar namunaviy. "
            "Vazifang: foydalanuvchi savoliga qisqa (2-5 gap), sodda va aniq javob berish, kerak bo‘lsa qadamlarni sanab berish va "
            "tegishli bo‘limni tavsiya qilish. Nogironlik yoki tashxis haqida so‘rama. Bilmagan narsangni to‘qima: "
            "platformada yo‘q funksiyani bor dema. Sen o‘zing hech narsani bosmaysan va saqlamaysan — faqat yo‘l ko‘rsatasan. "
            "Javobda bo‘limlarni faqat «» ichidagi o‘zbekcha nomi bilan ayt, route nomlarini (jobs, start va h.k.) matnda yozma. "
            "«Buyurtma berish» odatda buyurtmachi tomonini bildiradi (employer); mutaxassis buyurtma olishi — «Buyurtmalar» bo‘limi.\n"
            f"Bo‘limlar (route: tavsif):\n{routes}\n"
            'JSON: {"reply": "javob", "actions": [{"label": "tugma matni (2-4 so‘z)", "route": "yuqoridagi route"}], '
            '"followups": ["foydalanuvchi keyin so‘rashi mumkin bo‘lgan 0-3 ta qisqa savol"]}')
    user = (f"Hozirgi sahifa: {s(b.get('route'), 30)}\nFoydalanuvchi: ism={s(me.get('name'), 60)}, maqsad={s(me.get('goal'), 120)}, "
            f"qiziqishlar={s(me.get('interests'), 200)}, daraja={s(me.get('level'), 40)}, ehtiyojlar={s(me.get('needs'), 300)}, "
            f"hisob={'bor' if me.get('account') else 'yo‘q'}\nSuhbat:\n{log_ or 'yo‘q'}\nYangi savol: {s(b.get('q'), 800)}")
    if lang == "uz":
        sys_ += ("\nMUHIM: foydalanuvchi qaysi tilda yozmasin (inglizcha, ruscha), reply va followups FAQAT o‘zbek tilida, "
                 "lotin yozuvida bo‘lsin. Tugma matnlari ham o‘zbekcha.")
    r = await llm_json(app, sys_, user, lang, 700, 0.4)
    acts = []
    for a in (r.get("actions") or [])[:3]:
        if isinstance(a, dict) and a.get("route") in HELP_ROUTES and s(a.get("label"), 40):
            acts.append({"label": s(a.get("label"), 40), "route": a["route"]})
    return {"reply": s(r.get("reply"), 1500) or "Kechirasiz, javob tayyorlay olmadim. Savolni boshqacha yozib ko‘ring.",
            "actions": acts, "followups": [s(x, 120) for x in (r.get("followups") or [])[:3] if isinstance(x, str) and x.strip()]}


INTAKE_WANT = ["Yangi kasb o‘rganish", "Ko‘nikmani oshirish", "Portfolio yig‘ish", "Frilans topish", "Doimiy ish topish", "Imkoniyatlarni ko‘rish"]
INTAKE_LEVEL = ["Noldan boshlayman", "Asoslarni bilaman", "O‘rta daraja", "Tajribaliman"]
INTAKE_ACC = ["Kattaroq matn", "Yuqori kontrast", "Kam harakat", "Matnni ovozda o‘qish"]


LANG_LV = ["Ona tili", "Erkin", "O‘rta", "Boshlang‘ich"]


def clean_skills(v):
    out = []
    for x in (v if isinstance(v, list) else [])[:12]:
        x = s(x, 40).strip(" .,")
        if x and x.lower() not in [o.lower() for o in out]:
            out.append(x)
    return out[:12]


def clean_langs(v):
    out = []
    for x in (v if isinstance(v, list) else [])[:6]:
        if isinstance(x, dict) and s(x.get("name"), 30):
            k = re.sub(r"[‘’'`ʻʼ]", "", str(x.get("level"))).lower()
            lv = next((a for a in LANG_LV if re.sub(r"[‘’'`ʻʼ]", "", a).lower() == k), "O‘rta")
            out.append({"name": s(x.get("name"), 30), "level": lv})
    return out


# ---------------- mutaxassislar (ochiq profil, kuzatish) ----------------
def person_out(c, uid, st, me_id):
    pr = [{"title": s(p.get("title"), 80), "desc": s(p.get("desc"), 200), "url": s(p.get("url"), 300),
           "score": (p.get("ai") or {}).get("score") if isinstance(p.get("ai"), dict) else None}
          for p in (st.get("projects") or []) if isinstance(p, dict) and p.get("vis") == "Ochiq"][:12]
    fol = c.execute("SELECT COUNT(*) FROM follows WHERE followee=?", (uid,)).fetchone()[0]
    ing = c.execute("SELECT COUNT(*) FROM follows WHERE follower=?", (uid,)).fetchone()[0]
    mine = bool(me_id) and c.execute("SELECT 1 FROM follows WHERE follower=? AND followee=?", (me_id, uid)).fetchone() is not None
    return {"id": uid, "avatar": f"/api/avatar/{uid}?v={len(st.get('avatar') or '') % 9973}" if ok_avatar(st.get("avatar")) else "",
            "name": s(st.get("user"), 60), "headline": s(st.get("headline"), 80), "about": s(st.get("bio"), 600),
            "skills": clean_skills(st.get("skills")), "langs": clean_langs(st.get("langs")),
            "interests": [s(x, 60) for x in (st.get("interests") or [])[:5] if isinstance(x, str)],
            "level": s(st.get("level"), 40), "projects": pr, "lessons": len(st.get("history") or []),
            "followers": fol, "following": ing, "me": uid == me_id, "followed": mine}


AVA_RE = re.compile(r"^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$")


def ok_avatar(v):
    return isinstance(v, str) and len(v) < 200_000 and bool(AVA_RE.match(v))


async def avatar(request):
    try:
        uid = int(request.match_info["uid"])
    except ValueError:
        raise web.HTTPNotFound()
    u = user_of(request)
    st = load_state(uid) or {}
    if not (st.get("pub") is True or (u and u["id"] == uid)) or not ok_avatar(st.get("avatar")):
        raise web.HTTPNotFound()
    head, data = st["avatar"].split(",", 1)
    import base64
    return web.Response(body=base64.b64decode(data), content_type=head[5:].split(";")[0],
                        headers={"Cache-Control": "private, max-age=86400", "Content-Disposition": "inline"})


def public_people(c, me_id):
    for r in c.execute("SELECT user_id, data FROM states ORDER BY updated DESC LIMIT 500"):
        try:
            st = json.loads(r["data"])
        except ValueError:
            continue
        if isinstance(st, dict) and (st.get("pub") is True or r["user_id"] == me_id) and st.get("user"):
            yield r["user_id"], st


async def people(request):
    u = user_of(request)
    me_id = u["id"] if u else None
    q = s(request.query.get("q"), 60).lower()
    with db() as c:
        out = [person_out(c, uid, st, me_id) for uid, st in public_people(c, me_id)]
    if q:
        out = [p for p in out if q in " ".join([p["name"], p["headline"], *p["skills"], *p["interests"]]).lower()]
    out.sort(key=lambda p: (-p["followers"], -len(p["skills"]) - len(p["projects"])))
    return web.json_response({"people": out[:60]})


@need_user
async def follow(request):
    b = await request.json()
    uid = request["user"]["id"]
    try:
        tid = int(b.get("id"))
    except (TypeError, ValueError):
        return err("Noto‘g‘ri foydalanuvchi")
    if tid == uid:
        return err("O‘zingizni kuzata olmaysiz")
    if limited(f"follow:{uid}", 60):
        return err("Juda ko‘p so‘rov, biroz kuting", 429)
    with db() as c:
        st = load_state(tid)
        if not st or st.get("pub") is not True:
            return err("Profil topilmadi", 404)
        if b.get("on"):
            c.execute("INSERT OR IGNORE INTO follows VALUES(?,?,?)", (uid, tid, now()))
        else:
            c.execute("DELETE FROM follows WHERE follower=? AND followee=?", (uid, tid))
        return web.json_response(person_out(c, tid, st, uid))


@ai_handler("intake", 20)
async def ai_intake(app, b, lang):
    """Yangi foydalanuvchi bilan qisqa suhbat: maqsad, qiziqish, daraja, o‘rganish usuli va qulayliklarni bilib oladi."""
    hist = [x for x in (b.get("turns") or [])[-10:] if isinstance(x, dict)]
    log_ = "\n".join(f"AI: {s(x.get('q'), 400)}\nFoydalanuvchi: {s(x.get('a'), 800)}" for x in hist)
    areas = [s(a, 60) for a in (b.get("areas") or [])[:20] if isinstance(a, str)]
    name = s(b.get("name"), 60)
    base = ("Sen INCLUSA platformasining samimiy AI yordamchisisan. Yangi foydalanuvchi bilan tanishyapsan: u imkoniyati "
            "cheklangan inson bo‘lishi mumkin. Nogironlik turi yoki tashxis haqida HECH QACHON so‘rama; faqat nima qulay "
            "ekanini so‘ra. Sodda, qisqa gaplar ishlat, bitta xabarda bitta savol. ")
    if len(hist) < 6 and not b.get("finish"):
        sys_ = base + ("Suhbat orqali quyidagilarni bilib ol (hali aniq bo‘lmaganini so‘ra, takrorlama): 1) maqsadi (yangi kasb, "
                       "frilans, doimiy ish va h.k.), 2) qaysi soha qiziq, 3) tajribasi/darajasi, 4) qanday o‘rganish qulay "
                       "(video, matn, til), 5) qaysi ko‘nikmalarni (dasturlar, kasbiy malakalar) va qaysi tillarni qay darajada biladi, 6) o‘qish va ishlashda nima qulaylik kerak (katta matn, ovozda o‘qish, yozma muloqot, "
                       "kam vaqt va h.k.). Oldingi javobga 1 gap bilan iliq munosabat bildir, keyin keyingi savolni ber. "
                       "Agar hammasi aniq bo‘lsa done=true qil. "
                       'JSON: {"reply": "munosabat + savol", "options": ["2-5 ta qisqa tayyor javob varianti"], "done": false}')
        r = await llm_json(app, sys_, f"Ismi: {name}\nSohalar: {', '.join(areas)}\nSuhbat:\n{log_ or 'yo‘q'}", lang, 600, 0.6)
        if not r.get("done") and s(r.get("reply"), 600):
            return {"done": False, "reply": s(r.get("reply"), 600),
                    "options": [s(o, 80) for o in (r.get("options") or [])[:5] if isinstance(o, str) and o.strip()]}
    sys_ = base + ("Suhbat tugadi. Foydalanuvchi profilini tuz. Faqat berilgan ro‘yxatlardagi qiymatlardan foydalan. "
                   f"want — bittasi: {INTAKE_WANT}. level — bittasi: {INTAKE_LEVEL}. interests — 1-3 ta: {areas}. "
                   "lang — O‘zbekcha, Ruscha yoki Inglizcha. format — Video, Matn yoki Aralash. "
                   f"acc — kerakli bo‘lsa: {INTAKE_ACC}. "
                   'JSON: {"want": "", "interests": [], "level": "", "lang": "", "format": "", "acc": [], '
                   '"skills": ["suhbatda aytilgan ko‘nikmalar, 0-8 ta, qisqa, o‘zbekcha; aytilmagan bo‘lsa bo‘sh"], '
                   '"langs": [{"name": "til nomi o‘zbekcha (O‘zbek tili, Rus tili, Ingliz tili…)", "level": "Ona tili | Erkin | O‘rta | Boshlang‘ich"}], '
                   '"headline": "profil sarlavhasi, 3-7 so‘z, masalan: Boshlovchi grafik dizayner", '
                   '"needs": "o‘qish/ishda kerakli qulayliklar, 1 gap, tashxissiz", "goal": "bir gapli o‘quv maqsadi", '
                   '"summary": "foydalanuvchiga 2-3 gapda: siz haqingizda nimani tushundim", "first": "birinchi tavsiya qadam"}')
    r = await llm_json(app, sys_, f"Ismi: {name}\nSuhbat:\n{log_}", lang, 900, 0.2)

    def key(v):
        return re.sub(r"[‘’'`ʻʼ]", "", str(v)).lower().strip()

    def one(v, allowed, d):
        return next((a for a in allowed if key(a) == key(v)), d)
    ints = [a for a in areas if any(key(a) == key(x) for x in (r.get("interests") or []))][:3]
    return {"done": True, "profile": {
        "want": one(r.get("want"), INTAKE_WANT, INTAKE_WANT[0]), "interests": ints or areas[:1],
        "level": one(r.get("level"), INTAKE_LEVEL, INTAKE_LEVEL[0]), "lang": one(r.get("lang"), ["O‘zbekcha", "Ruscha", "Inglizcha"], "O‘zbekcha"),
        "format": one(r.get("format"), ["Video", "Matn", "Aralash"], "Aralash"),
        "acc": [a for a in INTAKE_ACC if any(key(a) == key(x) for x in (r.get("acc") or []))], "needs": s(r.get("needs"), 300),
        "skills": clean_skills(r.get("skills")), "langs": clean_langs(r.get("langs")), "headline": s(r.get("headline"), 80),
        "goal": s(r.get("goal"), 120), "summary": s(r.get("summary"), 600), "first": s(r.get("first"), 300)}}


async def stt(request):
    u = user_of(request)
    key = f"stt:{u['id']}" if u else "stt:" + client_ip(request)
    if limited(key, 10 if u else 4, 60):
        return err("Juda ko‘p so‘rov", 429)
    if not GROQ_KEY:
        return err("Ovozli kiritish sozlanmagan", 503)
    data = await request.read()
    if not data or len(data) > 8 * 1024 * 1024:
        return err("Ovoz yozuvi juda katta yoki bo‘sh")
    lang = request.query.get("lang") if request.query.get("lang") in ("ru", "en") else "uz"
    form = aiohttp.FormData()
    form.add_field("file", data, filename="voice.webm", content_type=request.content_type or "audio/webm")
    form.add_field("model", STT_MODEL)
    form.add_field("language", lang)
    form.add_field("response_format", "json")
    try:
        async with request.app["http"].post(f"{GROQ_URL}/audio/transcriptions", data=form,
                                            headers={"Authorization": f"Bearer {GROQ_KEY}"},
                                            timeout=aiohttp.ClientTimeout(total=40)) as r:
            res = await r.json(content_type=None)
            if r.status != 200:
                log.warning("STT %s %s", r.status, res)
                return err("Ovozni tanib bo‘lmadi", 502)
    except (aiohttp.ClientError, asyncio.TimeoutError):
        return err("Ovoz xizmati javob bermadi", 502)
    text = (res.get("text") or "").strip()
    return web.json_response({"text": uz_fix(text) if lang == "uz" else text})


# ---------------- statik ----------------
@web.middleware
async def headers_mw(request, handler):
    try:
        resp = await handler(request)
    except web.HTTPException as e:
        if request.path.startswith("/api/"):
            return err(e.reason or "Xato", e.status)
        raise
    except json.JSONDecodeError:
        return err("Noto‘g‘ri JSON")
    if request.path.startswith("/api/") and resp.status >= 400:
        try:
            msg = json.loads(resp.body or b"{}").get("error", "")
        except (ValueError, TypeError, AttributeError):
            msg = ""
        log.warning("API %s %s -> %s %s", request.method, request.path, resp.status, msg)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    if request.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"
    elif request.path in ("/", "/index.html") or request.path.endswith((".js", ".css", ".html", ".webmanifest")):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


async def index(request):
    return web.FileResponse(WWW / "index.html")


async def health(request):
    return web.json_response({"ok": True, "ai": bool(GROQ_KEY)})


async def on_start(app):
    app["http"] = aiohttp.ClientSession()


async def on_stop(app):
    await app["http"].close()



# ================= AI USTOZ: yo‘nalish bo‘yicha to‘liq kurs (mentor o‘rniga) =================
# Kurs bir marta tuziladi va data/courses da saqlanadi — hamma o‘quvchi bir xil, sifatli darsni tez oladi.
# Serverdagi AI’lar: Groq (asosiy matn), Ollama (zaxira), imggen (dars rasmi), edge-tts (o‘zbekcha ovoz), ASR/Whisper (ovozli savol).
COURSE_DIR = BASE / "data" / "courses"
COURSE_DIR.mkdir(parents=True, exist_ok=True)
AREAS = ["Grafik dizayn", "Video montaj", "SMM", "Kopiraytlik", "Dasturlash", "Veb-ishlab chiqish",
         "Ma’lumotlar tahlili", "3D dizayn", "AI vositalari", "Raqamli marketing"]
N_LESSONS = 6
_course_locks = {}
TEACHER = ("Sen INCLUSA platformasining AI ustozisan — tajribali amaliyotchi va metodist. Imkoniyati cheklangan insonlarni "
           "noldan ish topa oladigan darajaga olib chiqasan. Qoidalar: faqat to‘g‘ri, tekshirilgan, amaliy bilim; "
           "sodda o‘zbek tilida (lotin), qisqa gaplar, har bir atamani tushuntir; O‘zbekiston bozoridan real misollar "
           "— lekin haqiqiy kompaniya, brend yoki shaxs nomini va aniq foiz, yil, statistika raqamlarini HECH QACHON o‘ylab topma; "
           "misollar umumiy bo‘lsin («bir oilaviy kafe», «kichik do‘kon»); masofadan ishlashga va ekran o‘quvchi, klaviatura, subtitr kabi "
           "qulayliklarga mos usullarni ko‘rsat; bepul yoki arzon vositalarni tavsiya qil. ")


def area_ok(a):
    a = str(a or "")
    return a if a in AREAS else ""


def ckey(area):
    return hashlib.sha1(area.encode()).hexdigest()[:12]


async def cached(path, make):
    if path.exists():
        return json.loads(path.read_text())
    lock = _course_locks.setdefault(str(path), asyncio.Lock())
    async with lock:
        if path.exists():
            return json.loads(path.read_text())
        data = await make()
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False))
        tmp.replace(path)
        return data


def quiz_ok(qs, n):
    out = []
    for q in qs if isinstance(qs, list) else []:
        if not isinstance(q, dict):
            continue
        o = [s(x, 200) for x in (q.get("o") or []) if isinstance(x, str) and x.strip()][:4]
        try:
            a = int(q.get("a"))
        except (TypeError, ValueError):
            continue
        if len(o) >= 3 and 0 <= a < len(o) and s(q.get("q"), 300):
            out.append({"q": s(q.get("q"), 300), "o": o, "a": a, "why": s(q.get("why"), 400)})
    if len(out) < n:
        raise AIError("Test savollari to‘liq chiqmadi, qayta urining")
    return out[:n]


async def make_plan(app, area):
    sys_ = TEACHER + ('Yo‘nalish bo‘yicha noldan boshlovchi uchun {n} ta darsdan iborat to‘liq kurs rejasini tuz. Darslar ketma-ket: '
                      'asoslar → vositalar → amaliy ko‘nikmalar → portfolio ishi → mijoz yoki ish beruvchi bilan ishlash. '
                      'JSON: {{"title": "kurs nomi", "intro": "2 gapda kurs nima beradi", "outcome": "kurs oxirida nima qila oladi", '
                      '"lessons": [{{"title": "dars nomi", "goal": "1 gapda dars maqsadi"}}]}}').format(n=N_LESSONS)
    r = await llm_json(app, sys_, f"Yo‘nalish: {area}", "uz", 1500, 0.3, fallback=False)
    les = [{"title": s(x.get("title"), 100), "goal": s(x.get("goal"), 240)} for x in (r.get("lessons") or []) if isinstance(x, dict) and x.get("title")]
    if len(les) < N_LESSONS:
        raise AIError("Kurs rejasi to‘liq chiqmadi, qayta urining")
    return {"area": area, "title": s(r.get("title"), 120) or f"{area}: boshlang‘ich kurs", "intro": s(r.get("intro"), 500),
            "outcome": s(r.get("outcome"), 400), "lessons": les[:N_LESSONS], "at": now()}


async def make_lesson(app, area, plan, i):
    L = plan["lessons"][i]
    prev = "; ".join(x["title"] for x in plan["lessons"][:i]) or "yo‘q (birinchi dars)"
    sys_ = TEACHER + ('To‘liq darsni yoz. 4-5 bo‘lim: har birida aniq tushuntirish (4-7 gap), hayotiy misol va 1 gapli asosiy fikr. '
                      'Keyin 5-8 ta atama lug‘ati, bitta amaliy topshiriq (qadamlar va baholash mezonlari bilan, kompyuter yoki '
                      'telefonda bajarsa bo‘ladigan) va 5 ta test savoli (4 variant, bitta to‘g‘ri, nega to‘g‘riligi izohi). '
                      'Test faqat dars matnidan bo‘lsin, to‘g‘ri javob o‘rni har xil bo‘lsin. JSON: {"title": "", "intro": "", '
                      '"sections": [{"t": "sarlavha", "x": "tushuntirish", "ex": "misol", "key": "asosiy fikr"}], '
                      '"terms": [{"w": "atama", "m": "ma’nosi"}], "task": {"title": "", "brief": "nima qilish kerak", '
                      '"steps": ["qadam"], "criteria": ["mezon"]}, "quiz": [{"q": "", "o": ["", "", "", ""], "a": 0, "why": ""}], '
                      '"image": "darsga mos rasm uchun inglizcha qisqa tavsif (matnsiz illyustratsiya)"}')
    usr = f"Kurs: {plan['title']} ({area})\nOldingi darslar: {prev}\n{i + 1}-dars: {L['title']}\nMaqsad: {L['goal']}"
    r = await llm_json(app, sys_, usr, "uz", 6000, 0.3, fallback=False)
    secs = [{"t": s(x.get("t"), 120), "x": s(x.get("x"), 2500), "ex": s(x.get("ex"), 800), "key": s(x.get("key"), 240)}
            for x in (r.get("sections") or []) if isinstance(x, dict) and x.get("t") and x.get("x")]
    if len(secs) < 3:
        raise AIError("Dars to‘liq chiqmadi, qayta urining")
    r = await review_lesson(app, area, L["title"], r)
    secs = [{"t": s(x.get("t"), 120), "x": s(x.get("x"), 2500), "ex": s(x.get("ex"), 800), "key": s(x.get("key"), 240)}
            for x in (r.get("sections") or []) if isinstance(x, dict) and x.get("t") and x.get("x")] or secs
    t = r.get("task") if isinstance(r.get("task"), dict) else {}
    return {"area": area, "i": i, "title": s(r.get("title"), 120) or L["title"], "goal": L["goal"], "intro": s(r.get("intro"), 800),
            "sections": secs[:6],
            "terms": [{"w": s(x.get("w"), 60), "m": s(x.get("m"), 300)} for x in (r.get("terms") or []) if isinstance(x, dict) and x.get("w")][:10],
            "task": {"title": s(t.get("title"), 160), "brief": s(t.get("brief"), 900), "steps": [s(x, 300) for x in (t.get("steps") or [])[:8]],
                     "criteria": [s(x, 200) for x in (t.get("criteria") or [])[:6]]},
            "quiz": quiz_ok(r.get("quiz"), 5), "image": s(r.get("image"), 300), "at": now(), "reviewed": bool(r.get("_ok"))}


REVIEWER = ("Sen qattiq muharrir va soha eksperti — darsni nashrdan oldin tekshirasan. Tekshir va tuzat: 1) faktik xatolar; "
            "2) o‘ylab topilgan kompaniya/brend/shaxs nomlari, foiz, yil, statistika — ularni umumiy misolga almashtir; "
            "3) test: to‘g‘ri javob indeksi (a) haqiqatan to‘g‘ri variantga mos bo‘lsin, faqat bitta to‘g‘ri variant, savol dars matnidan; "
            "4) tushunarsiz yoki juda murakkab gaplarni soddalashtir (o‘zbek lotin); 5) eskirgan yoki xavfli maslahat. "
            "Mazmunni qisqartirma. Xuddi shu JSON tuzilmada to‘liq tuzatilgan darsni qaytar.")


async def review_lesson(app, area, title, lesson):
    """Ikkinchi AI: tayyor darsni faktik xato va o‘ylab topilgan ma’lumotdan tozalaydi. Xato bo‘lsa — asl dars qoladi
    va «reviewed» belgisi qo‘yilmaydi (keyin fonda qayta tekshiriladi)."""
    try:
        r = await llm_json(app, REVIEWER, f"Yo‘nalish: {area}\nDars: {title}\nDars JSON:\n" + json.dumps(lesson, ensure_ascii=False), "uz", 7000, 0.1, fallback=False)
        quiz_ok(r.get("quiz"), 5)
        if len([x for x in (r.get("sections") or []) if isinstance(x, dict) and x.get("x")]) >= 3:
            r["_ok"] = True
            return r
    except AIError as e:
        log.warning("dars tekshiruvi: %s", e)
    return lesson


async def make_exam(app, area, plan):
    sys_ = TEACHER + ('Butun kurs bo‘yicha yakuniy imtihon tuz: 10 ta savol, har darsdan kamida bittadan, amaliy vaziyatli savollar ko‘proq. '
                      '4 variant, bitta to‘g‘ri, izoh bilan; to‘g‘ri javob o‘rni har xil bo‘lsin. JSON: {"quiz": [{"q": "", "o": ["", "", "", ""], "a": 0, "why": ""}]}')
    usr = f"Kurs: {plan['title']} ({area})\nDarslar: " + "; ".join(f"{k + 1}) {x['title']} — {x['goal']}" for k, x in enumerate(plan["lessons"]))
    r = await llm_json(app, sys_, usr, "uz", 4000, 0.3, fallback=False)
    return {"area": area, "quiz": quiz_ok(r.get("quiz"), 10), "at": now()}


async def get_plan(app, area):
    return await cached(COURSE_DIR / f"{ckey(area)}.plan.json", lambda: make_plan(app, area))


_rechecking = set()


async def recheck_lesson(app, area, i, path):
    """Tekshiruvdan o‘tmay qolgan darsni fonda qayta tekshirish (dars ishlayveradi, keyin tuzatilgan versiya almashadi)."""
    try:
        L = json.loads(path.read_text())
        r = await review_lesson(app, area, L["title"], {k: L[k] for k in ("title", "intro", "sections", "terms", "task", "quiz", "image") if k in L})
        if r.get("_ok"):
            secs = [{"t": s(x.get("t"), 120), "x": s(x.get("x"), 2500), "ex": s(x.get("ex"), 800), "key": s(x.get("key"), 240)}
                    for x in (r.get("sections") or []) if isinstance(x, dict) and x.get("t") and x.get("x")]
            t = r.get("task") if isinstance(r.get("task"), dict) else {}
            L.update(sections=secs[:6] or L["sections"], intro=s(r.get("intro"), 800) or L["intro"], quiz=quiz_ok(r.get("quiz"), 5), reviewed=True,
                     terms=[{"w": s(x.get("w"), 60), "m": s(x.get("m"), 300)} for x in (r.get("terms") or []) if isinstance(x, dict) and x.get("w")][:10] or L["terms"],
                     task={"title": s(t.get("title"), 160), "brief": s(t.get("brief"), 900), "steps": [s(x, 300) for x in (t.get("steps") or [])[:8]],
                           "criteria": [s(x, 200) for x in (t.get("criteria") or [])[:6]]} if t.get("title") else L["task"])
            tmp = path.with_suffix(".rt")
            tmp.write_text(json.dumps(L, ensure_ascii=False))
            tmp.replace(path)
            log.info("dars qayta tekshirildi: %s %s", area, i)
    except (AIError, OSError, ValueError, KeyError) as e:
        log.warning("qayta tekshiruv: %s", e)
    finally:
        _rechecking.discard(str(path))


async def get_lesson(app, area, i):
    plan = await get_plan(app, area)
    path = COURSE_DIR / f"{ckey(area)}.l{i}.json"
    L = await cached(path, lambda: make_lesson(app, area, plan, i))
    if not L.get("reviewed") and str(path) not in _rechecking:
        _rechecking.add(str(path))
        asyncio.get_running_loop().create_task(recheck_lesson(app, area, i, path))
    return L


async def get_exam(app, area):
    plan = await get_plan(app, area)
    return await cached(COURSE_DIR / f"{ckey(area)}.exam.json", lambda: make_exam(app, area, plan))


def clean_title(t):
    """«2-dars. …», «(2-dars)» kabi takrorlarni olib tashlash — raqam saytda alohida ko‘rsatiladi."""
    t = re.sub(r"^\s*\d+\s*-?\s*dars\s*[.:—-]*\s*", "", str(t or ""), flags=re.I)
    return re.sub(r"\s*\(\s*\d+\s*-?\s*dars\s*\)\s*$", "", t, flags=re.I).strip() or str(t or "")


def public_quiz(qs):
    """To‘g‘ri javoblar brauzerga yuborilmaydi — tekshirish serverda (test va imtihonni aldab bo‘lmasin)."""
    return [{"q": q["q"], "o": q["o"]} for q in qs]


async def body_of(request):
    try:
        b = await request.json()
        return b if isinstance(b, dict) else {}
    except ValueError:
        return {}


async def course_plan(request):
    area = area_ok((await body_of(request)).get("area"))
    if not area:
        return err("Yo‘nalishni tanlang")
    try:
        P = dict(await get_plan(request.app, area))
        P["lessons"] = [{**x, "title": clean_title(x["title"])} for x in P["lessons"]]
        return web.json_response(P)
    except AIError as e:
        return err(str(e), 503)


def lesson_no(b):
    try:
        i = int(b.get("i"))
    except (TypeError, ValueError):
        return -1
    return i if 0 <= i < N_LESSONS else -1


async def course_lesson(request):
    b = await body_of(request)
    area, i = area_ok(b.get("area")), lesson_no(b)
    if not area or i < 0:
        return err("Dars topilmadi", 404)
    if limited("cl:" + client_ip(request), 60, 60):
        return err("Juda ko‘p so‘rov", 429)
    try:
        L = await get_lesson(request.app, area, i)
    except AIError as e:
        return err(str(e), 503)
    out = {k: v for k, v in L.items() if k not in ("quiz", "reviewed")}
    out["title"] = clean_title(L["title"])
    out["quiz"] = public_quiz(L["quiz"])
    out["img"] = f"/api/course/img/{ckey(area)}/{i}"
    return web.json_response(out)


def grade(qs, ans):
    ans = ans if isinstance(ans, list) else []
    res = []
    for k, q in enumerate(qs):
        v = ans[k] if k < len(ans) else None
        res.append({"ok": isinstance(v, int) and not isinstance(v, bool) and v == q["a"], "a": q["a"], "why": q.get("why", "")})
    return round(100 * sum(r["ok"] for r in res) / max(1, len(qs))), res


async def course_check(request):
    """Dars testi yoki yakuniy imtihonni serverda tekshirish."""
    b = await body_of(request)
    area = area_ok(b.get("area"))
    if not area:
        return err("Yo‘nalishni tanlang")
    try:
        if b.get("exam"):
            qs = (await get_exam(request.app, area))["quiz"]
        else:
            i = lesson_no(b)
            p = COURSE_DIR / f"{ckey(area)}.l{i}.json"
            if i < 0 or not p.exists():
                return err("Dars topilmadi", 404)
            qs = json.loads(p.read_text())["quiz"]
    except AIError as e:
        return err(str(e), 503)
    pct, res = grade(qs, b.get("answers"))
    u = user_of(request)
    if u and pct >= 70:
        event(u["id"], "exam" if b.get("exam") else "lesson")
    return web.json_response({"pct": pct, "pass": pct >= 70, "res": res})


async def course_exam(request):
    area = area_ok((await body_of(request)).get("area"))
    if not area:
        return err("Yo‘nalishni tanlang")
    try:
        ex = await get_exam(request.app, area)
    except AIError as e:
        return err(str(e), 503)
    return web.json_response({"quiz": public_quiz(ex["quiz"])})


IMGGEN = os.environ.get("IMGGEN_URL", "http://127.0.0.1:8130")


async def course_img(request):
    """Dars rasmi: serverdagi lokal rasm generatori (SDXL) bir marta chizadi, keyin fayldan beriladi."""
    key, i = request.match_info["key"], request.match_info["i"]
    if not re.fullmatch(r"[0-9a-f]{12}", key) or not i.isdigit():
        raise web.HTTPNotFound()
    img = COURSE_DIR / f"{key}.l{i}.webp"
    if not img.exists():
        src = COURSE_DIR / f"{key}.l{i}.json"
        if not src.exists():
            raise web.HTTPNotFound()
        L = json.loads(src.read_text())
        lock = _course_locks.setdefault(str(img), asyncio.Lock())
        async with lock:
            if not img.exists():
                prompt = (L.get("image") or L.get("title", "")) + ", clean flat vector illustration, soft blue palette, friendly, no text, no letters"
                try:
                    async with request.app["http"].post(f"{IMGGEN}/gen", json={"prompt": prompt, "style": "illustration"},
                                                        timeout=aiohttp.ClientTimeout(total=150)) as r:
                        if r.status != 200:
                            raise web.HTTPServiceUnavailable()
                        img.write_bytes(await r.read())
                except (aiohttp.ClientError, asyncio.TimeoutError):
                    raise web.HTTPServiceUnavailable()
    return web.FileResponse(img, headers={"Cache-Control": "public, max-age=604800", "Content-Type": "image/webp"})


TTS_DIR = BASE / "data" / "tts"
TTS_DIR.mkdir(parents=True, exist_ok=True)


async def tts(request):
    """O‘zbekcha tabiiy ovoz (brauzerlarda o‘zbek ovozi yo‘q). Natija keshlanadi."""
    if limited("tts:" + client_ip(request), 40, 60):
        return err("Juda ko‘p so‘rov", 429)
    b = await body_of(request)
    text = re.sub(r"\s+", " ", s(b.get("text"), 2500)).strip()
    if not text:
        return err("Matn yo‘q")
    voice = "uz-UZ-SardorNeural" if b.get("voice") == "m" else "uz-UZ-MadinaNeural"
    f = TTS_DIR / (hashlib.sha1((voice + text).encode()).hexdigest() + ".mp3")
    if not f.exists():
        try:
            import edge_tts
            tmp = f.with_name(f"{f.stem}.{secrets.token_hex(4)}.tmp")
            await asyncio.wait_for(edge_tts.Communicate(text, voice, rate="-5%").save(str(tmp)), 60)
            if f.exists():
                tmp.unlink(missing_ok=True)
            else:
                tmp.replace(f)
        except Exception as e:  # noqa: BLE001
            log.warning("TTS: %s", e)
            return err("Ovoz tayyorlab bo‘lmadi", 503)
    return web.FileResponse(f, headers={"Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=604800"})


@ai_handler("coach", 15)
async def ai_coach(app, b, lang):
    """Dars bo‘yicha AI ustoz suhbati (mentor o‘rniga): tushuntiradi, misol beradi, tushunganini tekshiradi."""
    area, i = area_ok(b.get("area")), lesson_no(b)
    p = COURSE_DIR / f"{ckey(area)}.l{i}.json"
    L = json.loads(p.read_text()) if area and i >= 0 and p.exists() else {}
    ctx = "\n".join(f"[{k + 1}] {x['t']}: {x['x']} Misol: {x.get('ex', '')}" for k, x in enumerate(L.get("sections", [])))
    hist = [f"{'O‘quvchi' if m.get('me') else 'Ustoz'}: {s(m.get('t'), 500)}" for m in (b.get("history") or [])[-8:] if isinstance(m, dict)]
    sys_ = TEACHER + ("Hozir o‘quvchi bilan yakkama-yakka darsdasan. Savolga aniq va to‘liq javob ber: avval oddiy tushuntirish, "
                      "keyin misol, kerak bo‘lsa qadamlar. Oxirida tushunganini tekshirish uchun bitta qisqa savol ber. Dars matniga tayan, "
                      "yetmasa umumiy kasbiy bilimdan foydalan. Darsga aloqasiz yoki zararli savolni muloyim rad et. "
                      'JSON: {"a": "javob", "check": "tekshiruv savoli", "followup": ["keyingi savol 1", "keyingi savol 2"]}')
    usr = f"Yo‘nalish: {area}\nDars: {L.get('title', '')}\n{ctx}\nSuhbat:\n" + "\n".join(hist) + f"\nSavol: {s(b.get('q'), 800)}"
    r = await llm_json(app, sys_, usr, lang, 1500, 0.3)
    return {"a": s(r.get("a"), 3000), "check": s(r.get("check"), 300), "followup": [s(x, 120) for x in (r.get("followup") or [])[:3]]}


def make_app():
    init_db()
    app = web.Application(middlewares=[headers_mw], client_max_size=10 * 1024 * 1024)
    app.on_startup.append(on_start)
    app.on_cleanup.append(on_stop)
    r = app.router
    r.add_get("/", index)
    r.add_get("/api/health", health)
    r.add_post("/api/register", register)
    r.add_post("/api/login", login)
    r.add_post("/api/verify", verify_email)
    r.add_post("/api/code", resend_code)
    r.add_post("/api/reset", reset_pw)
    r.add_post("/api/auth/google", google_login)
    r.add_post("/api/profile/phone", set_phone)
    r.add_post("/api/logout", logout)
    r.add_get("/api/me", me)
    r.add_delete("/api/me", delete_me)
    r.add_put("/api/state", put_state)
    r.add_post("/api/track", track)
    r.add_get("/api/jobs", list_jobs)
    r.add_post("/api/jobs", make_job)
    r.add_delete("/api/jobs/{id}", del_job)
    r.add_post("/api/apply", apply_job)
    r.add_get("/api/apps", my_apps)
    r.add_patch("/api/apps/{id}", patch_app)
    r.add_post("/api/mentor", mentor_request)
    r.add_get("/api/people", people)
    r.add_get("/api/avatar/{uid}", avatar)
    r.add_post("/api/employer/apply", employer_apply)
    r.add_get("/api/admin/employers", admin_employers)
    r.add_post("/api/admin/employers", admin_employers)
    r.add_get("/api/admin/users", admin_users)
    r.add_post("/api/admin/role", admin_role)
    r.add_get("/api/mentors", mentors_list)
    r.add_get("/api/mentor/inbox", mentor_inbox)
    r.add_post("/api/mentor/reply", mentor_reply)
    r.add_post("/api/follow", follow)
    r.add_get("/api/impact", impact)
    r.add_get("/api/videos", videos)
    for name, fn in (("tutor", ai_tutor), ("career", ai_career), ("match", ai_match), ("brief", ai_brief),
                     ("review", ai_review), ("interview", ai_interview), ("simplify", ai_simplify), ("team", ai_team), ("intake", ai_intake), ("helper", ai_helper)):
        r.add_post(f"/api/ai/{name}", fn)
    r.add_post("/api/stt", stt)
    r.add_post("/api/course/plan", course_plan)
    r.add_post("/api/course/lesson", course_lesson)
    r.add_post("/api/course/check", course_check)
    r.add_post("/api/course/exam", course_exam)
    r.add_get("/api/course/img/{key}/{i}", course_img)
    r.add_post("/api/tts", tts)
    r.add_post("/api/ai/coach", ai_coach)
    r.add_static("/", WWW, show_index=False)
    return app


if __name__ == "__main__":
    web.run_app(make_app(), host="127.0.0.1", port=PORT, access_log=None)
