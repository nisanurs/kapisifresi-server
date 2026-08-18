const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const session = require('express-session');

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Session Yapılandırması
app.use(session({
    secret: 'akilli_kapi_guvenlik_anahtari_2026',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// Admin Yetki Kontrol Middleware'i
function requireAdmin(req, res, next) {
    if (req.session && req.session.isAdmin) {
        return next();
    }
    res.redirect('/login');
}

let sseClients = [];
let doorUnlockTriggered = false;

const db = new sqlite3.Database('./database.db', (err) => {
    if (err) {
        console.error('Veritabanı bağlantı hatası:', err.message);
    } else {
        console.log('SQLite Veritabanına bağlandı.');

        // Log Tablosu (sifre)
        db.run(`CREATE TABLE IF NOT EXISTS logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entered_code TEXT,
            access_granted BOOLEAN,
            role TEXT,
            source TEXT DEFAULT 'online',
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        // Şifreler Tablosu
        db.run(`CREATE TABLE IF NOT EXISTS passwords (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT UNIQUE,
            role TEXT DEFAULT 'user',
            type TEXT DEFAULT 'permanent',
            valid_until INTEGER DEFAULT 0
        )`, () => {
            db.get("SELECT COUNT(*) as count FROM passwords", (err, row) => {
                if (row && row.count === 0) {
                    const stmt = db.prepare("INSERT INTO passwords (code, role, type, valid_until) VALUES (?, ?, ?, ?)");
                    stmt.run("1234", "admin", "permanent", 0);
                    stmt.run("5555", "cleaner", "permanent", 0);
                    const visitorExpire = Math.floor(Date.now() / 1000) + 120;
                    stmt.run("9876", "guest", "temporary", visitorExpire);
                    stmt.finalize();
                }
            });
        });
    }
});

function notifyClients() {
    sseClients.forEach(client => client.res.write('data: update\n\n'));
}

// --- GİRİŞ & ÇIKIŞ İŞLEMLERİ --- buradayımmmmmmmmmmmmmmmmmmmmmm

// Giriş Sayfası
app.get('/login', (req, res) => {
    if (req.session && req.session.isAdmin) {
        return res.redirect('/');
    }

    const errorMsg = req.query.error ? '<p class="error-msg">Hatalı şifre veya admin yetkiniz yok!</p>' : '';

    res.send(`
    <!DOCTYPE html>
    <html lang="tr">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Giriş Yap - Kapı Kontrol Paneli</title>
        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
        <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@600&display=swap" rel="stylesheet">
        <style>
            :root {
                --emerald-gloss: #154734;
                --emerald-deep: #0d2e22;
                --sage-surface: #f4f7f5;
                --gold: #c9a24a;
                --gold-light: #e5cd8c;
                --gold-dark: #967a34;
                --ink: #16261f;
                --ink-muted: #52665c;
                --bad: #9d3838;
                --bad-bg: #fbeeed;
            }
            * { box-sizing: border-box; }
            body {
                margin: 0;
                font-family: 'Inter', sans-serif;
                color: var(--ink);
                display: flex;
                align-items: center;
                justify-content: center;
                min-height: 100vh;
                padding: 20px;
                background-color: var(--emerald-gloss);
                background-image:
                    /* Parlak seramik yansımaları ve çizgileri */
                    linear-gradient(135deg, rgba(255,255,255,0.12) 0%, transparent 25%),
                    linear-gradient(45deg, rgba(201,162,74,0.12) 0%, transparent 35%),
                    radial-gradient(circle at 80% 20%, rgba(255,255,255,0.15), transparent 40%),
                    radial-gradient(circle at 20% 80%, rgba(201,162,74,0.1), transparent 50%),
                    /* Silik Kilit / Anahtar Deseni Filigranı */
                    url("data:image/svg+xml,%3Csvg width='80' height='80' viewBox='0 0 80 80' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='%23ffffff' fill-opacity='0.04'%3E%3Cpath d='M40 18a8 8 0 0 0-8 8v6h-2a4 4 0 0 0-4 4v16a4 4 0 0 0 4 4h20a4 4 0 0 0 4-4V36a4 4 0 0 0-4-4h-2v-6a8 8 0 0 0-8-8zm-4 8a4 4 0 1 1 8 0v6h-8v-6zm4 14a3 3 0 0 1 3 3c0 1.3-.8 2.4-2 2.8V48a1 1 0 1 1-2 0v-2.2a3 3 0 0 1-2-2.8 3 3 0 0 1 3-3z'/%3E%3C/g%3E%3C/svg%3E"),
                    linear-gradient(160deg, #1b543e 0%, var(--emerald-gloss) 50%, var(--emerald-deep) 100%);
                background-attachment: fixed;
            }
            .login-card {
                position: relative;
                overflow: hidden;
                background-color: var(--sage-surface);
                background-image: 
                    /* Kart İçi Silik Kilit Filigranı */
                    url("data:image/svg+xml,%3Csvg width='120' height='120' viewBox='0 0 120 120' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='%23154734' fill-opacity='0.03'%3E%3Cpath d='M60 25a15 15 0 0 0-15 15v12h-4a8 8 0 0 0-8 8v32a8 8 0 0 0 8 8h38a8 8 0 0 0 8-8V60a8 8 0 0 0-8-8h-4V40a15 15 0 0 0-15-15zm-8 15a8 8 0 1 1 16 0v12H52V40z'/%3E%3C/g%3E%3C/svg%3E");
                border-radius: 12px;
                padding: 40px 32px 36px;
                max-width: 380px;
                width: 100%;
                box-shadow: 0 20px 45px rgba(13, 46, 34, 0.4), 0 0 0 1px var(--gold-dark), 0 0 0 4px var(--sage-surface), 0 0 0 5px var(--gold);
                text-align: center;
            }
            .brand-mark {
                width: 54px; height: 54px;
                margin: 0 auto 16px;
                border-radius: 50%;
                background: linear-gradient(145deg, var(--gold-light), var(--gold) 60%, var(--gold-dark));
                display: flex; align-items: center; justify-content: center;
                box-shadow: 0 0 0 3px var(--sage-surface), 0 0 0 4px var(--gold-dark), 0 8px 16px rgba(13, 46, 34, 0.25);
            }
            h1 {
                font-family: 'Cormorant Garamond', serif;
                font-size: 26px;
                font-weight: 700;
                margin: 0 0 4px;
                color: var(--emerald-deep);
                letter-spacing: 0.3px;
            }
            p.subtext {
                margin: 0 0 24px;
                font-size: 13px;
                color: var(--ink-muted);
            }
            .error-msg {
                color: var(--bad);
                background: var(--bad-bg);
                border: 1px solid rgba(157, 56, 56, 0.25);
                font-size: 12px;
                font-weight: 600;
                padding: 9px;
                border-radius: 6px;
                margin-bottom: 16px;
            }
            input {
                width: 100%;
                padding: 13px;
                background: #eaf0ec;
                border: 1px solid #c8d8ce;
                color: var(--ink);
                border-radius: 6px;
                font-family: 'JetBrains Mono', monospace;
                font-size: 18px;
                font-weight: 600;
                text-align: center;
                letter-spacing: 6px;
                margin-bottom: 18px;
                box-shadow: inset 0 2px 4px rgba(22, 38, 31, 0.08);
            }
            input:focus {
                outline: none;
                background: #fff;
                border-color: var(--gold);
                box-shadow: 0 0 0 3px rgba(201, 162, 74, 0.25);
            }
            button {
                width: 100%;
                padding: 13px;
                border: none;
                background: linear-gradient(135deg, var(--gold-light), var(--gold) 60%, var(--gold-dark));
                color: var(--emerald-deep);
                border-radius: 6px;
                font-weight: 700;
                font-family: 'Cormorant Garamond', serif;
                font-size: 17px;
                cursor: pointer;
                box-shadow: 0 8px 18px rgba(150, 122, 52, 0.35);
                transition: transform 0.15s ease, filter 0.15s ease;
            }
            button:hover { filter: brightness(1.06); }
            button:active { transform: translateY(1px); }
        </style>
    </head>
    <body>
        <div class="login-card">
            <div class="brand-mark">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <circle cx="12" cy="8" r="4" fill="#0d2e22"/>
                    <path d="M9.4 12h5.2l-1.5 8.4a.9.9 0 0 1-.9.75h-0.4a.9.9 0 0 1-.9-.75L9.4 12z" fill="#0d2e22"/>
                </svg>
            </div>
            <h1>Yönetici Girişi</h1>
            <p class="subtext">Kontrol paneline erişmek için admin PIN kodunuzu girin.</p>
            ${errorMsg}
            <form action="/login" method="POST">
                <input type="password" name="code" placeholder="••••" required autofocus maxlength="10">
                <button type="submit">Panele Giriş Yap</button>
            </form>
        </div>
    </body>
    </html>
    `);
});

// Giriş Doğrulama
app.post('/login', (req, res) => {
    const { code } = req.body;
    const nowSec = Math.floor(Date.now() / 1000);

    const sql = `
        SELECT * FROM passwords 
        WHERE code = ? 
          AND role = 'admin' 
          AND (type = 'permanent' OR type = 'one_time' OR valid_until > ?)
    `;

    db.get(sql, [code, nowSec], (err, row) => {
        if (err || !row) {
            return res.redirect('/login?error=1');
        }
        req.session.isAdmin = true;

        if (row.type === 'one_time') {
            db.run("DELETE FROM passwords WHERE id = ?", [row.id], (delErr) => {
                if (delErr) console.error("Tek kullanımlık admin şifresi silinemedi:", delErr.message);
                notifyClients();
                res.redirect('/');
            });
        } else {
            res.redirect('/');
        }
    });
});

// Çıkış Yap
app.get('/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect('/login');
    });
});

// --- ESP32 & AÇIK API ENDPOINT'LERİ ---

// SSE
app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const clientId = Date.now();
    const newClient = { id: clientId, res };
    sseClients.push(newClient);

    req.on('close', () => {
        sseClients = sseClients.filter(client => client.id !== clientId);
    });
});

// 1. ESP32 Şifre Listesi
app.get('/api/passwords', (req, res) => {
    db.all("SELECT code, role, type, valid_until FROM passwords", [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ passwords: rows });
    });
});

// 2. ESP32 Durum
app.get('/api/door/status', (req, res) => {
    if (doorUnlockTriggered) {
        doorUnlockTriggered = false;
        return res.json({ unlock: true });
    }
    res.json({ unlock: false });
});

// 3. ESP32 Canlı Log
app.post('/api/logs', (req, res) => {
    const { entered_code, access_granted, role } = req.body;
    const isGranted = access_granted ? 1 : 0;

    const stmt = db.prepare("INSERT INTO logs (entered_code, access_granted, role, source) VALUES (?, ?, ?, 'online')");
    stmt.run(entered_code, isGranted, role || 'unknown', (err) => {
        if (err) {
            console.error("Log kaydedilemedi:", err.message);
            return res.status(500).json({ error: err.message });
        }

        if (isGranted) {
            db.run("DELETE FROM passwords WHERE code = ? AND type = 'one_time'", [entered_code], function (delErr) {
                if (delErr) console.error("Tek kullanımlık şifre silinemedi:", delErr.message);
                notifyClients();
            });
        } else {
            notifyClients();
        }

        res.status(200).json({ status: "ok" });
    });
    stmt.finalize();
});

// 4. ESP32 Offline Toplu Log
app.post('/api/logs/batch', (req, res) => {
    const { logs } = req.body;
    if (!logs || !Array.isArray(logs) || logs.length === 0) {
        return res.status(400).json({ error: "Geçersiz log verisi" });
    }

    const stmt = db.prepare("INSERT INTO logs (entered_code, access_granted, role, source, timestamp) VALUES (?, ?, ?, 'offline', datetime(?, 'unixepoch', 'localtime'))");

    db.serialize(() => {
        const successfulCodes = [];

        logs.forEach(l => {
            const ts = l.timestamp ? Math.floor(l.timestamp) : Math.floor(Date.now() / 1000);
            const isGranted = l.access_granted ? 1 : 0;
            stmt.run(l.entered_code, isGranted, l.role || 'unknown', ts);

            if (isGranted) {
                successfulCodes.push(l.entered_code);
            }
        });

        stmt.finalize(() => {
            if (successfulCodes.length > 0) {
                const placeholders = successfulCodes.map(() => '?').join(',');
                db.run(`DELETE FROM passwords WHERE type = 'one_time' AND code IN (${placeholders})`, successfulCodes, () => {
                    notifyClients();
                });
            } else {
                notifyClients();
            }

            res.status(200).json({ status: "ok", count: logs.length });
        });
    });
});

// --- YÖNETİCİ KORUMALI ROTALAR ---

// 5. Uzaktan Kapıyı Aç Butonu
app.post('/api/door/open', requireAdmin, (req, res) => {
    doorUnlockTriggered = true;

    const stmt = db.prepare("INSERT INTO logs (entered_code, access_granted, role, source) VALUES ('UZAKTAN_ACILDI', 1, 'admin', 'panel')");
    stmt.run((err) => {
        if (err) console.error("Uzaktan açma loglanamadı:", err.message);
        notifyClients();
    });
    stmt.finalize();

    res.status(200).json({ status: "ok" });
});

// 6. Dashboard Verisi
app.get('/api/dashboard-data', requireAdmin, (req, res) => {
    db.all("SELECT * FROM logs ORDER BY timestamp DESC, id DESC LIMIT 100", [], (err, logs) => {
        if (err) return res.status(500).json({ error: err.message });

        db.all("SELECT * FROM passwords", [], (err, passwords) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ logs, passwords });
        });
    });
});

// 7. Şifre Ekleme
app.post('/api/passwords/add', requireAdmin, (req, res) => {
    let { code, role, type, duration_minutes } = req.body;
    const nowSec = Math.floor(Date.now() / 1000);

    db.all("SELECT code FROM passwords WHERE type = 'permanent' OR type = 'one_time' OR valid_until > ?", [nowSec], (err, rows) => {
        if (err) return res.status(500).send("Veritabanı hatası");

        const activeCodes = rows.map(r => r.code);

        if (!code && (type === 'temporary' || type === 'one_time')) {
            do {
                code = Math.floor(1000 + Math.random() * 9000).toString();
            } while (activeCodes.includes(code));
        }

        if (!code) return res.status(400).send("Şifre boş olamaz.");

        if (activeCodes.includes(code)) {
            return res.status(400).send("Bu şifre şu anda aktif kullanımda! Lütfen farklı bir şifre girin.");
        }

        let valid_until = 0;
        if (type === 'temporary' && duration_minutes) {
            valid_until = Math.floor(Date.now() / 1000) + Math.floor(parseFloat(duration_minutes) * 60);
        }

        db.run(
            `INSERT INTO passwords (code, role, type, valid_until) VALUES (?, ?, ?, ?)
             ON CONFLICT(code) DO UPDATE SET 
                role = excluded.role,
                type = excluded.type,
                valid_until = excluded.valid_until`,
            [code, role || 'guest', type || 'permanent', valid_until],
            (err) => {
                if (err) console.error("Şifre eklenemedi:", err.message);
                notifyClients();
                res.redirect('/');
            }
        );
    });
});

// 8. Şifre Silme
app.post('/api/passwords/delete', requireAdmin, (req, res) => {
    const { id } = req.body;
    db.run("DELETE FROM passwords WHERE id = ?", [id], (err) => {
        if (err) console.error("Şifre silinemedi:", err.message);
        notifyClients();
        res.redirect('/');
    });
});

// 9. Log Silme İşlemleri
app.post('/api/logs/delete-single', requireAdmin, (req, res) => {
    const { id } = req.body;
    db.run("DELETE FROM logs WHERE id = ?", [id], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        notifyClients();
        res.json({ status: "ok" });
    });
});

app.post('/api/logs/delete-selected', requireAdmin, (req, res) => {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: "Silinecek log seçilmedi" });
    }
    const placeholders = ids.map(() => '?').join(',');
    db.run(`DELETE FROM logs WHERE id IN (${placeholders})`, ids, (err) => {
        if (err) return res.status(500).json({ error: err.message });
        notifyClients();
        res.json({ status: "ok", count: ids.length });
    });
});

app.post('/api/logs/delete-all', requireAdmin, (req, res) => {
    db.run("DELETE FROM logs", (err) => {
        if (err) return res.status(500).json({ error: err.message });
        notifyClients();
        res.json({ status: "ok" });
    });
});

// 10. Web Arayüzü (Ana Sayfa)
app.get('/', requireAdmin, (req, res) => {
    res.send(`
    <!DOCTYPE html>
    <html lang="tr">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Kapı Kontrol Paneli</title>
        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
        <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap" rel="stylesheet">
        <style>
            :root {
                --emerald-gloss: #154734;
                --emerald-deep: #0d2e22;
                --sage-surface: #f7f9f7;
                --sage-card: #ffffff;
                --border-vein: #d4e0d9;
                --gold: #c9a24a;
                --gold-light: #e5cd8c;
                --gold-dark: #967a34;
                --gold-soft: #f2e9d2;
                --ink: #16261f;
                --ink-muted: #52665c;
                --ok: #1e6b49;
                --ok-bg: #e2f2e9;
                --bad: #9d3838;
                --bad-bg: #fbeeed;
            }
            * { box-sizing: border-box; }
            body {
                margin: 0;
                font-family: 'Inter', sans-serif;
                color: var(--ink);
                padding: 28px 20px 60px;
                background-color: var(--emerald-gloss);
                background-image:
                    /* Parlak Yeşil Seramik/Glossy Vurgular */
                    linear-gradient(135deg, rgba(255,255,255,0.12) 0%, transparent 25%),
                    linear-gradient(45deg, rgba(201,162,74,0.12) 0%, transparent 35%),
                    radial-gradient(circle at 85% 15%, rgba(255,255,255,0.14), transparent 45%),
                    radial-gradient(circle at 15% 85%, rgba(201,162,74,0.1), transparent 50%),
                    /* Silik Kilit Deseni Filigranı */
                    url("data:image/svg+xml,%3Csvg width='80' height='80' viewBox='0 0 80 80' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='%23ffffff' fill-opacity='0.04'%3E%3Cpath d='M40 18a8 8 0 0 0-8 8v6h-2a4 4 0 0 0-4 4v16a4 4 0 0 0 4 4h20a4 4 0 0 0 4-4V36a4 4 0 0 0-4-4h-2v-6a8 8 0 0 0-8-8zm-4 8a4 4 0 1 1 8 0v6h-8v-6zm4 14a3 3 0 0 1 3 3c0 1.3-.8 2.4-2 2.8V48a1 1 0 1 1-2 0v-2.2a3 3 0 0 1-2-2.8 3 3 0 0 1 3-3z'/%3E%3C/g%3E%3C/svg%3E"),
                    linear-gradient(160deg, #1c5740 0%, var(--emerald-gloss) 50%, var(--emerald-deep) 100%);
                background-attachment: fixed;
            }

            .topbar {
                max-width: 1200px;
                margin: 0 auto 24px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 16px;
                flex-wrap: wrap;
            }
            .brand {
                display: flex;
                align-items: center;
                gap: 14px;
            }
            .brand-mark {
                width: 44px; height: 44px;
                border-radius: 50%;
                background: linear-gradient(145deg, var(--gold-light), var(--gold) 60%, var(--gold-dark));
                display: flex; align-items: center; justify-content: center;
                box-shadow: 0 0 0 3px var(--emerald-gloss), 0 0 0 4px var(--gold-dark), 0 6px 16px rgba(0,0,0,0.3);
            }
            .brand h1 {
                font-family: 'Cormorant Garamond', serif;
                font-size: 24px;
                font-weight: 700;
                margin: 0;
                color: #f7edd4;
                letter-spacing: 0.3px;
            }
            .brand p {
                margin: 2px 0 0;
                font-size: 11.5px;
                color: rgba(247, 237, 212, 0.7);
                letter-spacing: 0.5px;
                text-transform: uppercase;
            }
            .top-actions {
                display: flex;
                align-items: center;
                gap: 10px;
                flex-wrap: wrap;
            }
            .unlock-btn {
                background: linear-gradient(135deg, var(--gold-light), var(--gold) 60%, var(--gold-dark));
                color: var(--emerald-deep);
                border: none;
                border-radius: 4px;
                padding: 9px 18px;
                font-size: 13px;
                font-weight: 700;
                font-family: 'Cormorant Garamond', serif;
                cursor: pointer;
                box-shadow: 0 4px 14px rgba(0,0,0,0.25);
                transition: transform 0.15s ease, filter 0.15s ease;
                display: flex;
                align-items: center;
                gap: 6px;
            }
            .unlock-btn:hover { filter: brightness(1.08); }
            .unlock-btn:active { transform: scale(0.97); }
            .status-strip {
                display: flex;
                gap: 8px;
                background: rgba(255,255,255,0.08);
                border: 1px solid rgba(201,162,74,0.35);
                border-radius: 20px;
                padding: 8px 16px;
                align-items: center;
                font-size: 12px;
                font-weight: 600;
                color: #f7edd4;
            }
            .logout-btn {
                background: rgba(255,255,255,0.06);
                color: #f5b8b0;
                border: 1px solid rgba(201,162,74,0.3);
                border-radius: 20px;
                padding: 8px 16px;
                font-size: 12px;
                font-weight: 700;
                text-decoration: none;
                transition: background 0.15s ease;
            }
            .logout-btn:hover { background: rgba(157, 56, 56, 0.25); }
            .dot {
                width: 8px; height: 8px; border-radius: 50%;
                background: var(--gold);
                box-shadow: 0 0 0 3px rgba(201,162,74,0.25);
            }

            .container {
                max-width: 1200px;
                margin: 0 auto;
                display: grid;
                grid-template-columns: 360px 1fr;
                gap: 20px;
                align-items: start;
            }
            @media (max-width: 900px) {
                .container { grid-template-columns: 1fr; }
            }

            .card {
                position: relative;
                overflow: hidden;
                background-color: var(--sage-card);
                background-image: 
                    /* Kart İçi Silik Kilit Filigranı */
                    url("data:image/svg+xml,%3Csvg width='140' height='140' viewBox='0 0 140 140' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='%23154734' fill-opacity='0.02'%3E%3Cpath d='M70 30a18 18 0 0 0-18 18v14h-5a9 9 0 0 0-9 9v36a9 9 0 0 0 9 9h46a9 9 0 0 0 9-9V71a9 9 0 0 0-9-9h-5V48a18 18 0 0 0-18-18zm-9 18a9 9 0 1 1 18 0v14H61V48z'/%3E%3C/g%3E%3C/svg%3E");
                border-radius: 8px;
                padding: 22px;
                box-shadow: 0 12px 30px rgba(13, 46, 34, 0.25), 0 0 0 1px var(--gold-dark), 0 0 0 4px var(--sage-surface), 0 0 0 5px var(--gold);
            }

            .card-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding-bottom: 14px;
                border-bottom: 1px solid var(--border-vein);
                margin-bottom: 18px;
                flex-wrap: wrap;
            }
            .card h2 {
                font-family: 'Cormorant Garamond', serif;
                margin: 0;
                font-size: 20px;
                font-weight: 700;
                color: var(--emerald-deep);
            }

            .log-actions {
                display: flex;
                align-items: center;
                gap: 8px;
            }

            .btn-subtle {
                background: #f0f4f1;
                border: 1px solid var(--border-vein);
                color: var(--ink);
                padding: 6px 12px;
                border-radius: 4px;
                font-size: 11.5px;
                font-weight: 600;
                cursor: pointer;
                transition: background 0.15s ease;
            }
            .btn-subtle:hover { background: var(--gold-soft); }
            .btn-subtle-danger {
                background: var(--bad-bg);
                color: var(--bad);
                border-color: rgba(157, 56, 56, 0.25);
            }
            .btn-subtle-danger:hover { background: #f7dcdb; }

            .form-group { display: flex; flex-direction: column; gap: 10px; margin-bottom: 18px; }
            label.field-label {
                font-size: 11px; color: var(--ink-muted); font-weight: 600; text-transform: uppercase;
                letter-spacing: 0.6px; margin-bottom: -4px;
            }
            input, select {
                padding: 10px 12px;
                background: #fbfdfc;
                border: 1px solid var(--border-vein);
                color: var(--ink);
                border-radius: 4px;
                font-family: inherit;
                font-weight: 500;
                font-size: 13.5px;
            }
            input:focus, select:focus {
                outline: none;
                border-color: var(--gold);
                box-shadow: 0 0 0 3px rgba(201, 162, 74, 0.2);
            }

            button.save-btn {
                padding: 11px 16px;
                border: none;
                background: linear-gradient(135deg, var(--gold-light), var(--gold) 60%, var(--gold-dark));
                color: var(--emerald-deep);
                border-radius: 4px;
                font-weight: 700;
                font-family: 'Cormorant Garamond', serif;
                font-size: 16px;
                cursor: pointer;
                box-shadow: 0 4px 12px rgba(150, 122, 52, 0.3);
                transition: filter 0.15s ease, transform 0.15s ease;
            }
            button.save-btn:hover { filter: brightness(1.06); }
            button.save-btn:active { transform: translateY(1px); }

            button.delete-btn {
                background: transparent;
                color: var(--bad);
                border: 1px solid rgba(157, 56, 56, 0.25);
                padding: 4px 8px;
                font-size: 11px;
                cursor: pointer;
                border-radius: 3px;
                font-weight: 600;
            }
            button.delete-btn:hover { background: var(--bad-bg); }

            table { width: 100%; border-collapse: collapse; margin-top: 4px; }
            th, td {
                text-align: left;
                padding: 10px 8px;
                border-bottom: 1px solid var(--border-vein);
                font-size: 12.5px;
            }
            th {
                color: var(--ink-muted);
                font-weight: 600;
                text-transform: uppercase;
                letter-spacing: 0.5px;
                font-size: 10.5px;
            }
            tbody tr:hover { background: rgba(201, 162, 74, 0.08); }
            .empty-row td {
                color: var(--ink-muted);
                text-align: center;
                padding: 24px 8px;
            }

            .badge {
                padding: 3px 8px;
                border-radius: 12px;
                font-weight: 600;
                font-size: 10.5px;
                display: inline-block;
            }
            .badge-success { background: var(--ok-bg); color: var(--ok); }
            .badge-danger { background: var(--bad-bg); color: var(--bad); }
            .badge-role { background: var(--gold-soft); color: var(--gold-dark); }

            code.code-pill {
                background: #f0f4f1;
                border: 1px solid var(--border-vein);
                padding: 2px 6px;
                border-radius: 4px;
                font-family: 'JetBrains Mono', monospace;
                font-weight: 600;
                color: var(--emerald-deep);
                font-size: 12px;
            }

            /* Düzenleme Modunda Açılan Sütunlar */
            .edit-col { display: none; }
            body.selection-active .edit-col { display: table-cell; }

            input[type="checkbox"] {
                cursor: pointer;
                accent-color: var(--gold-dark);
                width: 15px;
                height: 15px;
                margin: 0;
            }
        </style>
    </head>
    <body>
        <div class="topbar">
            <div class="brand">
                <div class="brand-mark">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <circle cx="12" cy="8" r="4" fill="#0d2e22"/>
                        <path d="M9.4 12h5.2l-1.5 8.4a.9.9 0 0 1-.9.75h-0.4a.9.9 0 0 1-.9-.75L9.4 12z" fill="#0d2e22"/>
                    </svg>
                </div>
                <div>
                    <h1>Kapı Kontrol Paneli</h1>
                    <p>Erişim Yetkileri &amp; Giriş Kayıtları</p>
                </div>
            </div>
            <div class="top-actions">
                <button class="unlock-btn" onclick="openDoorRemote()">🚪 Kapıyı Aç</button>
                <div class="status-strip"><span class="dot"></span> BAĞLANTI CANLI &middot; SSE AKTİF</div>
                <a href="/logout" class="logout-btn">Çıkış Yap</a>
            </div>
        </div>

        <div class="container">
            <!-- Sol Kart: Şifre Oluşturma -->
            <div class="card">
                <div class="card-header">
                    <h2>Şifre Oluştur</h2>
                </div>
                <form action="/api/passwords/add" method="POST" class="form-group">
                    <label class="field-label" for="typeSelect">Tip</label>
                    <select name="type" id="typeSelect" onchange="toggleDuration()">
                        <option value="permanent" selected>Kalıcı Şifre</option>
                        <option value="temporary">Süreli Ziyaretçi</option>
                        <option value="one_time">Tek Kullanımlık (1 Kez)</option>
                    </select>

                    <input type="number" step="any" name="duration_minutes" id="durationInput" placeholder="Geçerlilik (Dakika)" style="display:none;" value="2">

                    <label class="field-label" for="roleSelect">Rol</label>
                    <select id="roleSelect" name="role">
                        <option value="admin">Admin</option>
                        <option value="user" selected>Kullanıcı / Sakin</option>
                        <option value="guest">Ziyaretçi</option>
                        <option value="cleaner">Hizmet / Temizlik</option>
                    </select>

                    <label class="field-label" for="codeInput">Şifre</label>
                    <input id="codeInput" type="text" name="code" placeholder="Örn. 4821" maxlength="10">

                    <button type="submit" class="save-btn">Şifreyi Kaydet</button>
                </form>

                <table>
                    <thead>
                        <tr><th>Kod</th><th>Rol</th><th>Tip</th><th>İşlem</th></tr>
                    </thead>
                    <tbody id="passwordList"></tbody>
                </table>
            </div>

            <!-- Sağ Kart: Aktivite ve Loglar -->
            <div class="card">
                <div class="card-header">
                    <h2>Giriş Kayıtları</h2>
                    <div class="log-actions">
                        <div id="defaultLogActions">
                            <button class="btn-subtle" onclick="enterSelectionMode()">🗑️ Kayıtları Düzenle</button>
                        </div>
                        <div id="activeSelectionActions" style="display: none; gap: 8px;">
                            <button class="btn-subtle" onclick="deleteSelectedLogs()">Seçilenleri Sil</button>
                            <button class="btn-subtle btn-subtle-danger" onclick="deleteAllLogs()">⚠️ Tümünü Sil</button>
                            <button class="btn-subtle" onclick="exitSelectionMode()">Kapat</button>
                        </div>
                    </div>
                </div>
                <table>
                    <thead>
                        <tr>
                            <th class="edit-col" style="width: 28px;"><input type="checkbox" id="selectAllCheckbox" onchange="toggleSelectAll(this)"></th>
                            <th>Zaman</th>
                            <th>Rol</th>
                            <th>Durum</th>
                            <th>Kaynak</th>
                            <th class="edit-col" style="width: 50px;">Sil</th>
                        </tr>
                    </thead>
                    <tbody id="logList"></tbody>
                </table>
            </div>
        </div>

        <script>
            let currentPasswords = [];
            let isSelectionMode = false;

            function enterSelectionMode() {
                isSelectionMode = true;
                document.body.classList.add('selection-active');
                document.getElementById('defaultLogActions').style.display = 'none';
                document.getElementById('activeSelectionActions').style.display = 'flex';
            }

            function exitSelectionMode() {
                isSelectionMode = false;
                document.body.classList.remove('selection-active');
                document.getElementById('defaultLogActions').style.display = 'block';
                document.getElementById('activeSelectionActions').style.display = 'none';
                
                const master = document.getElementById('selectAllCheckbox');
                if (master) master.checked = false;
                document.querySelectorAll('.log-check').forEach(cb => cb.checked = false);
            }

            async function openDoorRemote() {
                try {
                    const btn = document.querySelector('.unlock-btn');
                    btn.disabled = true;
                    btn.style.opacity = '0.7';
                    btn.innerText = '⏳ Açılıyor...';

                    const res = await fetch('/api/door/open', { method: 'POST' });
                    if (!res.ok) throw new Error('Kapı açılamadı');

                    setTimeout(() => {
                        btn.disabled = false;
                        btn.style.opacity = '1';
                        btn.innerText = '🚪 Kapıyı Aç';
                    }, 2000);
                } catch (e) {
                    alert('Kapı açılırken hata oluştu: ' + e.message);
                }
            }

            function generateUniqueCode() {
                let newCode = '';
                let isDuplicate = true;
                let attempts = 0;
                const nowSec = Math.floor(Date.now() / 1000);

                const activePasswords = currentPasswords.filter(p => {
                    if (p.type === 'permanent' || p.type === 'one_time') return true;
                    return p.valid_until > nowSec;
                });

                while (isDuplicate && attempts < 100) {
                    newCode = Math.floor(1000 + Math.random() * 9000).toString();
                    isDuplicate = activePasswords.some(p => p.code === newCode);
                    attempts++;
                }
                return newCode;
            }

            function toggleDuration() {
                const type = document.getElementById('typeSelect').value;
                const durationInput = document.getElementById('durationInput');
                const codeInput = document.getElementById('codeInput');
                const roleSelect = document.getElementById('roleSelect');

                if (type === 'temporary') {
                    durationInput.style.display = 'block';
                    codeInput.value = generateUniqueCode();
                    roleSelect.value = 'guest';
                } else if (type === 'one_time') {
                    durationInput.style.display = 'none';
                    codeInput.value = generateUniqueCode();
                    roleSelect.value = 'guest';
                } else {
                    durationInput.style.display = 'none';
                    codeInput.value = '';
                    roleSelect.value = 'user';
                }
            }

            function renderPasswords(passwords) {
                const el = document.getElementById('passwordList');
                if (!passwords || passwords.length === 0) {
                    el.innerHTML = '<tr class="empty-row"><td colspan="4">Henüz kayıtlı şifre yok</td></tr>';
                    return;
                }
                
                const nowSec = Math.floor(Date.now() / 1000);

                el.innerHTML = passwords.map(p => {
                    let tipEtiketi = 'Sürekli';

                    if (p.type === 'temporary') {
                        if (nowSec > p.valid_until) {
                            tipEtiketi = '<span style="color: var(--bad); font-weight: bold;">⛔ Doldu</span>';
                        } else {
                            tipEtiketi = '⏳ Süreli';
                        }
                    } else if (p.type === 'one_time') {
                        tipEtiketi = '<span style="color: var(--gold-dark); font-weight: bold;">🎯 Tek Kullanımlık</span>';
                    }

                    return \`
                        <tr>
                            <td><code class="code-pill">\${p.code}</code></td>
                            <td><span class="badge badge-role">\${p.role}</span></td>
                            <td>\${tipEtiketi}</td>
                            <td>
                                <form action="/api/passwords/delete" method="POST" style="margin:0;">
                                    <input type="hidden" name="id" value="\${p.id}">
                                    <button type="submit" class="delete-btn">Sil</button>
                                </form>
                            </td>
                        </tr>
                    \`;
                }).join('');
            }

            function renderLogs(logs) {
                const el = document.getElementById('logList');
                if (!logs || logs.length === 0) {
                    el.innerHTML = '<tr class="empty-row"><td colspan="6">Henüz giriş kaydı yok</td></tr>';
                    return;
                }
                el.innerHTML = logs.map(l => {
                    const statusClass = l.access_granted ? 'badge-success' : 'badge-danger';
                    let sourceBadge = '<span class="badge" style="background:#e2f2e9; color:#1e6b49;">⚡ Canlı</span>';
                    
                    if (l.source === 'offline') {
                        sourceBadge = '<span class="badge" style="background:#f0f4f1; color:#52665c; border:1px solid #d4e0d9;">📡 Çevrimdışı</span>';
                    } else if (l.source === 'panel') {
                        sourceBadge = '<span class="badge" style="background:#f2e9d2; color:#967a34;">🌐 Panelden</span>';
                    }

                    return \`
                        <tr>
                            <td class="edit-col"><input type="checkbox" class="log-check" value="\${l.id}"></td>
                            <td>\${l.timestamp}</td>
                            <td><span class="badge badge-role">\${l.role || '-'}</span></td>
                            <td><span class="badge \${statusClass}">\${l.access_granted ? 'AÇILDI' : 'REDDEDİLDİ'}</span></td>
                            <td>\${sourceBadge}</td>
                            <td class="edit-col"><button class="delete-btn" onclick="deleteSingleLog(\${l.id})">Sil</button></td>
                        </tr>
                    \`;
                }).join('');
            }

            function toggleSelectAll(master) {
                const checkboxes = document.querySelectorAll('.log-check');
                checkboxes.forEach(cb => cb.checked = master.checked);
            }

            async function deleteSingleLog(id) {
                if (!confirm('Bu log kaydını silmek istediğinize emin misiniz?')) return;
                try {
                    const res = await fetch('/api/logs/delete-single', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id })
                    });
                    if (!res.ok) throw new Error('Silinemedi');
                    loadData();
                } catch (e) {
                    alert('Hata: ' + e.message);
                }
            }

            async function deleteSelectedLogs() {
                const selected = Array.from(document.querySelectorAll('.log-check:checked')).map(cb => cb.value);
                if (selected.length === 0) {
                    alert('Lütfen silmek istediğiniz log kayıtlarını seçin.');
                    return;
                }
                if (!confirm(\`Seçilen \${selected.length} adet kaydı silmek istediğinize emin misiniz?\`)) return;

                try {
                    const res = await fetch('/api/logs/delete-selected', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ids: selected })
                    });
                    if (!res.ok) throw new Error('Silinemedi');
                    exitSelectionMode();
                    loadData();
                } catch (e) {
                    alert('Hata: ' + e.message);
                }
            }

            async function deleteAllLogs() {
                if (!confirm('TÜM giriş kayıtları kalıcı olarak silinecek. Emin misiniz?')) return;
                try {
                    const res = await fetch('/api/logs/delete-all', {
                        method: 'POST'
                    });
                    if (!res.ok) throw new Error('Silinemedi');
                    exitSelectionMode();
                    loadData();
                } catch (e) {
                    alert('Hata: ' + e.message);
                }
            }

            async function loadData() {
                try {
                    const res = await fetch('/api/dashboard-data');
                    if (res.status === 401 || res.redirected) {
                        window.location.href = '/login';
                        return;
                    }
                    if (!res.ok) throw new Error('dashboard-data isteği başarısız');
                    const data = await res.json();

                    currentPasswords = data.passwords || [];

                    try { renderPasswords(data.passwords); }
                    catch (e) { console.error('Şifre listesi çizilemedi:', e); }

                    try { renderLogs(data.logs); }
                    catch (e) { console.error('Log listesi çizilemedi:', e); }
                } catch (e) {
                    console.error('Panel verisi alınamadı:', e);
                }
            }

            loadData();

            const evtSource = new EventSource("/api/events");
            evtSource.onmessage = (event) => {
                loadData();
            };
            evtSource.onerror = () => console.warn('SSE bağlantısı kesildi, otomatik yeniden bağlanılacak.');
        </script>
    </body>
    </html>
    `);
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sunucu aktif: http://localhost:${PORT}`);
});

