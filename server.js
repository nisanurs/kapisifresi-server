const express = require('express');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

let sseClients = [];

const db = new sqlite3.Database('./database.db', (err) => {
    if (err) {
        console.error('Veritabanı bağlantı hatası:', err.message);
    } else {
        console.log('SQLite Veritabanına bağlandı.');

        // Log Tablosu
        db.run(`CREATE TABLE IF NOT EXISTS logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entered_code TEXT,
            access_granted BOOLEAN,
            role TEXT,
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
                    // 2 dakika geçerli örnek ziyaretçi şifresi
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

// 1. ESP32 İçin Şifre & Yetki Listesi
app.get('/api/passwords', (req, res) => {
    db.all("SELECT * FROM logs ORDER BY timestamp DESC, id DESC LIMIT 50", [], (err, logs) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ passwords: rows });
    });
});

// 2. ESP32 Tekil Canlı Log Kaydı
app.post('/api/logs', (req, res) => {
    const { entered_code, access_granted, role } = req.body;
    const stmt = db.prepare("INSERT INTO logs (entered_code, access_granted, role) VALUES (?, ?, ?)");
    stmt.run(entered_code, access_granted ? 1 : 0, role || 'unknown', (err) => {
        if (err) {
            console.error("Log kaydedilemedi:", err.message);
            return res.status(500).json({ error: err.message });
        }
        console.log(`[CANLI LOG] Kod: ${entered_code} - Sonuç: ${access_granted ? 'AÇILDI' : 'REDDEDİLDİ'}`);
        notifyClients();
        res.status(200).json({ status: "ok" });
    });
    stmt.finalize();
});

// 3. ESP32 Offline Toplu Log Yükleme (Batch Upload)
app.post('/api/logs/batch', (req, res) => {
    const { logs } = req.body;
    if (!logs || !Array.isArray(logs) || logs.length === 0) {
        return res.status(400).json({ error: "Geçersiz log verisi" });
    }

    const stmt = db.prepare("INSERT INTO logs (entered_code, access_granted, role, timestamp) VALUES (?, ?, ?, datetime(?, 'unixepoch', 'localtime'))");

    db.serialize(() => {
        logs.forEach(l => {
            const ts = l.timestamp ? Math.floor(l.timestamp) : Math.floor(Date.now() / 1000);
            stmt.run(l.entered_code, l.access_granted ? 1 : 0, l.role || 'unknown', ts);
        });
        stmt.finalize(() => {
            console.log(`[TOPLU LOG] ${logs.length} adet offline kayıt işlendi.`);
            notifyClients();
            res.status(200).json({ status: "ok", count: logs.length });
        });
    });
});

// 4. Web Dashboard Verisi
app.get('/api/dashboard-data', (req, res) => {
    ("SELECT * FROM logs ORDER BY timestamp DESC LIMIT 50", [], (err, logs) => {
        if (err) return res.status(500).json({ error: err.message });

        db.all("SELECT * FROM passwords", [], (err, passwords) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ logs, passwords });
        });
    });
});

// 5. Panelden Şifre / Ziyaretçi Kodu Ekleme (Dakika Bazlı)
app.post('/api/passwords/add', (req, res) => {
    const { code, role, type, duration_minutes } = req.body;
    if (!code) return res.status(400).send("Şifre boş olamaz.");

    let valid_until = 0;
    if (type === 'temporary' && duration_minutes) {
        valid_until = Math.floor(Date.now() / 1000) + Math.floor(parseFloat(duration_minutes) * 60);
    }

    db.run(
        "INSERT INTO passwords (code, role, type, valid_until) VALUES (?, ?, ?, ?)",
        [code, role || 'user', type || 'permanent', valid_until],
        (err) => {
            if (err) console.error("Şifre eklenemedi:", err.message);
            notifyClients();
            res.redirect('/');
        }
    );
});

// 6. Panelden Şifre Silme
app.post('/api/passwords/delete', (req, res) => {
    const { id } = req.body;
    db.run("DELETE FROM passwords WHERE id = ?", [id], (err) => {
        if (err) console.error("Şifre silinemedi:", err.message);
        notifyClients();
        res.redirect('/');
    });
});

// 7. Web Arayüzü
app.get('/', (req, res) => {
    res.send(`
    <!DOCTYPE html>
    <html lang="tr">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Kapı Kontrol Paneli</title>
        <link rel="preconnect" href="https://fonts.googleapis.com">db.all
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
        <link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Nunito:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap" rel="stylesheet">
        <style>
            :root {
                --bg: #fdf1e4;
                --panel: #fffaf2;
                --panel-2: #fdeee0;
                --line: #f2d9bf;
                --text: #5b4335;
                --text-dim: #b08a6f;
                --brass: #ef8354;
                --brass-soft: #fbe0cf;
                --ok: #4f9d6e;
                --ok-dim: #e2f2e6;
                --bad: #e2626b;
                --bad-dim: #fbe3e2;
            }
            * { box-sizing: border-box; }
            body {
                margin: 0;
                background-color: var(--bg);
                background-image:
                    radial-gradient(circle at 12% -10%, rgba(239,131,84,0.14), transparent 45%),
                    radial-gradient(circle at 90% 10%, rgba(255,209,161,0.25), transparent 40%),
                    url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='220'%20height='220'%3E%3Cg%20fill='none'%20stroke='%23ef8354'%20stroke-width='3'%20opacity='0.09'%3E%3Cg%20transform='translate(18,26)%20rotate(-8)'%3E%3Crect%20x='0'%20y='18'%20width='34'%20height='26'%20rx='7'/%3E%3Cpath%20d='M6%2018v-6a11%2011%200%200%201%2022%200v6'/%3E%3Ccircle%20cx='17'%20cy='31'%20r='2.4'%20fill='%23ef8354'%20stroke='none'/%3E%3C/g%3E%3Cg%20transform='translate(150,86)%20rotate(16)%20scale(0.75)'%3E%3Crect%20x='0'%20y='18'%20width='34'%20height='26'%20rx='7'/%3E%3Cpath%20d='M6%2018v-6a11%2011%200%200%201%2022%200v6'/%3E%3Ccircle%20cx='17'%20cy='31'%20r='2.4'%20fill='%23ef8354'%20stroke='none'/%3E%3C/g%3E%3Cg%20transform='translate(58,152)%20rotate(-18)%20scale(1.2)'%3E%3Crect%20x='0'%20y='18'%20width='34'%20height='26'%20rx='7'/%3E%3Cpath%20d='M6%2018v-6a11%2011%200%200%201%2022%200v6'/%3E%3Ccircle%20cx='17'%20cy='31'%20r='2.4'%20fill='%23ef8354'%20stroke='none'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E");
                background-repeat: no-repeat, no-repeat, repeat;
                background-attachment: fixed, fixed, fixed;
                color: var(--text);
                font-family: 'Nunito', sans-serif;
                padding: 28px 20px 60px;
            }

            .topbar {
                max-width: 1180px;
                margin: 0 auto 26px;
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
                width: 42px; height: 42px;
                border-radius: 13px;
                background: linear-gradient(155deg, #ffb27a, var(--brass));
                display: flex; align-items: center; justify-content: center;
                font-size: 19px;
                box-shadow: 0 0 0 1px rgba(239,131,84,0.25), 0 6px 18px rgba(239,131,84,0.22);
            }
            .brand h1 {
                font-family: 'Fredoka', sans-serif;
                font-weight: 600;
                font-size: 21px;
                margin: 0;
                letter-spacing: 0.2px;
                color: #4a3728;
            }
            .brand p {
                margin: 2px 0 0;
                font-size: 11.5px;
                color: var(--text-dim);
                letter-spacing: 0.4px;
                text-transform: uppercase;
            }
            .status-strip {
                display: flex;
                gap: 8px;
                background: var(--panel);
                border: 1px solid var(--line);
                border-radius: 20px;
                padding: 9px 16px;
                align-items: center;
                font-size: 12px;
                font-weight: 600;
                color: var(--text-dim);
                box-shadow: 0 4px 14px rgba(239,131,84,0.08);
            }
            .dot {
                width: 8px; height: 8px; border-radius: 50%;
                background: var(--ok);
                box-shadow: 0 0 0 3px var(--ok-dim);
                animation: pulse 2.2s ease-in-out infinite;
            }
            @keyframes pulse {
                0%, 100% { opacity: 1; }
                50% { opacity: 0.45; }
            }

            .container {
                max-width: 1180px;
                margin: 0 auto;
                display: grid;
                grid-template-columns: 380px 1fr;
                gap: 18px;
                align-items: start;
            }
            @media (max-width: 860px) {
                .container { grid-template-columns: 1fr; }
            }

            .card {
                background: var(--panel);
                border: 1px solid var(--line);
                border-radius: 18px;
                padding: 22px;
                box-shadow: 0 8px 24px rgba(180,120,80,0.07);
            }

            .eyebrow {
                font-family: 'Fredoka', sans-serif;
                font-size: 11px;
                letter-spacing: 1.4px;
                text-transform: uppercase;
                color: var(--brass);
                margin: 0 0 4px;
                font-weight: 600;
            }
            .card h2 {
                font-family: 'Fredoka', sans-serif;
                margin: 0 0 18px;
                font-size: 17px;
                font-weight: 600;
                color: #4a3728;
                padding-bottom: 14px;
                border-bottom: 1px dashed var(--line);
            }

            .form-group { display: flex; flex-direction: column; gap: 10px; margin-bottom: 18px; }
            label.field-label {
                font-size: 10.5px; color: var(--text-dim); text-transform: uppercase;
                letter-spacing: 0.8px; margin-bottom: -4px;
            }
            input, select {
                padding: 10px 12px;
                background: var(--panel-2);
                border: 1px solid var(--line);
                color: var(--text);
                border-radius: 10px;
                font-family: 'Nunito', sans-serif;
                font-weight: 600;
                font-size: 13.5px;
            }
            input:focus, select:focus {
                outline: none;
                border-color: var(--brass);
                box-shadow: 0 0 0 3px rgba(239,131,84,0.16);
            }
            input::placeholder { color: #c8a68c; font-weight: 500; }

            button {
                padding: 11px 16px;
                border: none;
                background: linear-gradient(135deg, #ffb27a, var(--brass));
                color: #fff8f2;
                border-radius: 10px;
                font-weight: 700;
                font-family: 'Fredoka', sans-serif;
                font-size: 13.5px;
                letter-spacing: 0.2px;
                cursor: pointer;
                transition: filter 0.15s ease, transform 0.15s ease;
                box-shadow: 0 6px 16px rgba(239,131,84,0.28);
            }
            button:hover { filter: brightness(1.06); }
            button:active { transform: translateY(1px); }
            button:focus-visible { outline: 2px solid var(--brass); outline-offset: 2px; }

            button.delete-btn {
                background: transparent;
                color: var(--bad);
                border: 1px solid rgba(226,98,107,0.35);
                padding: 5px 10px;
                font-size: 11px;
                box-shadow: none;
            }
            button.delete-btn:hover { background: var(--bad-dim); filter: none; }

            table { width: 100%; border-collapse: collapse; margin-top: 4px; }
            th, td {
                text-align: left;
                padding: 10px 8px;
                border-bottom: 1px solid var(--line);
                font-size: 12.5px;
            }
            th {
                color: var(--text-dim);
                font-weight: 500;
                text-transform: uppercase;
                letter-spacing: 0.5px;
                font-size: 10.5px;
            }
            tbody tr:hover { background: rgba(239,131,84,0.05); }
            .empty-row td {
                color: var(--text-dim);
                text-align: center;
                padding: 24px 8px;
                font-style: normal;
            }

            .badge {
                padding: 3px 9px;
                border-radius: 20px;
                font-weight: 600;
                font-size: 10.5px;
                letter-spacing: 0.3px;
                text-transform: uppercase;
                display: inline-block;
            }
            .badge-success { background: var(--ok-dim); color: var(--ok); }
            .badge-danger { background: var(--bad-dim); color: var(--bad); }
            .badge-role { background: var(--brass-soft); color: #c1652f; }

            code.code-pill {
                background: var(--panel-2);
                border: 1px solid var(--line);
                padding: 2px 8px;
                border-radius: 8px;
                font-family: 'JetBrains Mono', monospace;
                font-weight: 600;
                letter-spacing: 1px;
                color: #6b4a34;
            }
        </style>
    </head>
    <body>
        <div class="topbar">
            <div class="brand">
                <div class="brand-mark">🔐</div>
                <div>
                    <h1>Kapı Kontrol Paneli</h1>
                    <p>Erişim Yetkileri &amp; Giriş Kayıtları</p>
                </div>
            </div>
            <div class="status-strip"><span class="dot"></span> BAĞLANTI CANLI &middot; SSE AKTİF</div>
        </div>

        <div class="container">
            <div class="card">
                <p class="eyebrow">Yeni Kayıt</p>
                <h2>Şifre Oluştur</h2>
                <form action="/api/passwords/add" method="POST" class="form-group">
                    <label class="field-label" for="codeInput">Şifre</label>
                    <input id="codeInput" type="text" name="code" placeholder="Örn. 4821" required maxlength="10">

                    <label class="field-label" for="roleSelect">Rol</label>
                    <select id="roleSelect" name="role">
                        <option value="admin">Admin</option>
                        <option value="user" selected>Kullanıcı / Sakin</option>
                        <option value="guest">Ziyaretçi</option>
                        <option value="cleaner">Hizmet / Temizlik</option>
                    </select>

                    <label class="field-label" for="typeSelect">Tip</label>
                    <select name="type" id="typeSelect" onchange="toggleDuration()">
                        <option value="permanent">Kalıcı Şifre</option>
                        <option value="temporary">Süreli Ziyaretçi</option>
                    </select>

                    <input type="number" step="any" name="duration_minutes" id="durationInput" placeholder="Geçerlilik (Dakika)" style="display:none;" value="2">

                    <button type="submit">Şifreyi Kaydet</button>
                </form>

                <table>
                    <thead>
                        <tr><th>Kod</th><th>Rol</th><th>Tip</th><th>İşlem</th></tr>
                    </thead>
                    <tbody id="passwordList"></tbody>
                </table>
            </div>

            <div class="card">
                <p class="eyebrow">Aktivite</p>
                <h2>Canlı &amp; Çevrimdışı Giriş Kayıtları</h2>
                <table>
                    <thead>
                        <tr><th>Zaman</th><th>Girilen Kod</th><th>Rol</th><th>Durum</th></tr>
                    </thead>
                    <tbody id="logList"></tbody>
                </table>
            </div>
        </div>

        <script>
            function toggleDuration() {
                const isTemp = document.getElementById('typeSelect').value === 'temporary';
                document.getElementById('durationInput').style.display = isTemp ? 'block' : 'none';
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
                            tipEtiketi = '<span style="color: var(--bad); font-weight: bold;">⛔ Süresi Doldu</span>';
                        } else {
                            tipEtiketi = '⏳ Süreli';
                        }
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
                    el.innerHTML = '<tr class="empty-row"><td colspan="4">Henüz giriş kaydı yok</td></tr>';
                    return;
                }
                el.innerHTML = logs.map(l => {
                    const statusClass = l.access_granted ? 'badge-success' : 'badge-danger';
                    return \`
                        <tr>
                            <td>\${l.timestamp}</td>
                            <td><code class="code-pill">\${l.entered_code}</code></td>
                            <td><span class="badge badge-role">\${l.role || '-'}</span></td>
                            <td><span class="badge \${statusClass}">\${l.access_granted ? 'AÇILDI' : 'REDDEDİLDİ'}</span></td>
                        </tr>
                    \`;
                }).join('');
            }

            async function loadData() {
                try {
                    const res = await fetch('/api/dashboard-data');
                    if (!res.ok) throw new Error('dashboard-data isteği başarısız');
                    const data = await res.json();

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
            evtSource.onmessage = () => loadData();
            evtSource.onerror = () => console.warn('SSE bağlantısı kesildi, otomatik yeniden bağlanılacak.');
        </script>
    </body>
    </html>
    `);
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sunucu aktif: http://localhost:${PORT}`);
});