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

        // Şifreler Tablosu (Rol ve Süre Alanları Eklendi)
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
                    // 24 saat geçerli örnek ziyaretçi şifresi (Unix epoch saniyesi)
                    const visitorExpire = Math.floor(Date.now() / 1000) + 86400;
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
    db.all("SELECT code, role, type, valid_until FROM passwords", [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ passwords: rows });
    });
});

// 2. ESP32 Tekil Canlı Log Kaydı (404 Hatasını Çözen Kısım)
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
    db.all("SELECT * FROM logs ORDER BY timestamp DESC LIMIT 50", [], (err, logs) => {
        if (err) return res.status(500).json({ error: err.message });

        db.all("SELECT * FROM passwords", [], (err, passwords) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ logs, passwords });
        });
    });
});

// 5. Panelden Şifre / Ziyaretçi Kodu Ekleme
app.post('/api/passwords/add', (req, res) => {
    const { code, role, type, duration_hours } = req.body;
    if (!code) return res.status(400).send("Şifre boş olamaz.");

    let valid_until = 0;
    if (type === 'temporary' && duration_hours) {
        valid_until = Math.floor(Date.now() / 1000) + (parseInt(duration_hours) * 3600);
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
        <title>Akıllı Kapı Yönetim Paneli</title>
        <style>
            * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
            body { background: #f0f2f5; margin: 0; padding: 24px; color: #1c1e21; }
            .container { max-width: 1100px; margin: 0 auto; display: grid; grid-template-columns: 1fr 2fr; gap: 20px; }
            .card { background: white; padding: 20px; border-radius: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
            h2 { margin-top: 0; font-size: 18px; color: #111; border-bottom: 2px solid #f0f2f5; padding-bottom: 10px; }
            table { width: 100%; border-collapse: collapse; margin-top: 12px; }
            th, td { text-align: left; padding: 10px; border-bottom: 1px solid #edf0f2; font-size: 14px; }
            th { background: #f8f9fa; font-weight: 600; color: #65676b; }
            .badge { padding: 4px 8px; border-radius: 6px; font-weight: 600; font-size: 11px; }
            .badge-success { background: #e6f4ea; color: #137333; }
            .badge-danger { background: #fce8e6; color: #c5221f; }
            .badge-role { background: #e8f0fe; color: #1a73e8; }
            .form-group { display: flex; flex-direction: column; gap: 10px; margin-bottom: 16px; }
            input, select { padding: 8px 12px; border: 1px solid #ccd0d5; border-radius: 6px; }
            button { padding: 9px 16px; border: none; background: #1877f2; color: white; border-radius: 6px; font-weight: 600; cursor: pointer; }
            button.delete-btn { background: #dc3545; padding: 4px 8px; font-size: 12px; }
        </style>
    </head>
    <body>
        <h1 style="text-align:center; margin-bottom: 24px;">🚪 Kapı Yetki & Log Paneli</h1>
        <div class="container">
            <div class="card">
                <h2>🔑 Şifre Oluştur</h2>
                <form action="/api/passwords/add" method="POST" class="form-group">
                    <input type="text" name="code" placeholder="4 Haneli Şifre" required maxlength="10">
                    <select name="role">
                        <option value="admin">Admin</option>
                        <option value="user" selected>Kullanıcı / Sakin</option>
                        <option value="guest">Ziyaretçi</option>
                        <option value="cleaner">Hizmet / Temizlik</option>
                    </select>
                    <select name="type" id="typeSelect" onchange="toggleDuration()">
                        <option value="permanent">Kalıcı Şifre</option>
                        <option value="temporary">Süreli Ziyaretçi</option>
                    </select>
                    <input type="number" name="duration_hours" id="durationInput" placeholder="Geçerlilik (Saat)" style="display:none;" value="24">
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
                <h2>📋 Canlı & Çevrimdışı Log Kayıtları</h2>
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

            async function loadData() {
                const res = await fetch('/api/dashboard-data');
                const data = await res.json();

                document.getElementById('passwordList').innerHTML = data.passwords.map(p => \`
                    <tr>
                        <td><b>\${p.code}</b></td>
                        <td><span class="badge badge-role">\${p.role}</span></td>
                        <td>\${p.type === 'temporary' ? '⏳ Süreli' : 'Sürekli'}</td>
                        <td>
                            <form action="/api/passwords/delete" method="POST" style="margin:0;">
                                <input type="hidden" name="id" value="\${p.id}">
                                <button type="submit" class="delete-btn">Sil</button>
                            </form>
                        </td>
                    </tr>
                \`).join('');

                document.getElementById('logList').innerHTML = data.logs.map(l => {
                    const statusClass = l.access_granted ? 'badge-success' : 'badge-danger';
                    return \`
                        <tr>
                            <td>\${l.timestamp}</td>
                            <td>\${l.entered_code}</td>
                            <td><span class="badge badge-role">\${l.role || '-'}</span></td>
                            <td><span class="badge \${statusClass}">\${l.access_granted ? 'AÇILDI' : 'REDDEDİLDİ'}</span></td>
                        </tr>
                    \`;
                }).join('');
            }

            loadData();
            const evtSource = new EventSource("/api/events");
            evtSource.onmessage = () => loadData();
        </script>
    </body>
    </html>
    `);
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sunucu aktif: http://localhost:${PORT}`);
});