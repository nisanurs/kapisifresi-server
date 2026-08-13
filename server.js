const express = require('express');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const PORT = 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.text());

// Server-Sent Events (SSE) İstemci Listesi
let sseClients = [];

// Veritabanı Bağlantısı ve Tablo Oluşturma
const db = new sqlite3.Database('./database.db', (err) => {
    if (err) {
        console.error('Veritabanı bağlantı hatası:', err.message);
    } else {
        console.log('SQLite Veritabanına bağlandı.');
        
        db.run(`CREATE TABLE IF NOT EXISTS logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entered_code TEXT,
            access_granted BOOLEAN,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS passwords (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT UNIQUE
        )`, () => {
            db.get("SELECT COUNT(*) as count FROM passwords", (err, row) => {
                if (row && row.count === 0) {
                    const stmt = db.prepare("INSERT INTO passwords (code) VALUES (?)");
                    ["1234", "9876", "5555"].forEach(pass => stmt.run(pass));
                    stmt.finalize();
                }
            });
        });
    }
});

// Arayüze Anlık Bildirim Gönderen Fonksiyon (Sadece olay olduğunda çalışır)
function notifyClients() {
    sseClients.forEach(client => client.res.write('data: update\n\n'));
}

// ================= API ENDPOINT'LERI =================

// SSE Bağlantı Noktası (Tarayıcı buraya bağlanır ve beklemeye geçer)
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
    db.all("SELECT code FROM passwords", [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        const passwords = rows.map(r => r.code);
        res.json({ passwords });
    });
});

// 2. ESP32 Log Kayıt (Şifre girildiğinde anında tetiklenir)
app.post('/api/logs', (req, res) => {
    const { entered_code, access_granted } = req.body;
    
    const query = `INSERT INTO logs (entered_code, access_granted) VALUES (?, ?)`;
    db.run(query, [entered_code, access_granted ? 1 : 0], function(err) {
        if (err) {
            console.error('Log kaydetme hatası:', err.message);
            return res.status(500).json({ status: "error" });
        }
        console.log(`[LOG KAYDEDILDI] Kod: ${entered_code} | Erişim: ${access_granted ? 'BAŞARILI' : 'BAŞARISIZ'}`);
        
        // Sadece şifre girildiğinde arayüzü tetikle!
        notifyClients();

        return res.status(200).json({ status: "ok" });
    });
});

// 3. Panel için Logları ve Şifreleri Getiren API
app.get('/api/dashboard-data', (req, res) => {
    db.all("SELECT * FROM logs ORDER BY timestamp DESC LIMIT 50", [], (err, logs) => {
        if (err) return res.status(500).json({ error: err.message });
        
        db.all("SELECT * FROM passwords", [], (err, passwords) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ logs, passwords });
        });
    });
});

// 4. Panelden Şifre Ekleme
app.post('/api/passwords/add', (req, res) => {
    const { code } = req.body;
    if (!code) return res.status(400).send("Şifre boş olamaz.");
    
    db.run("INSERT INTO passwords (code) VALUES (?)", [code], (err) => {
        if (err) console.error("Şifre eklenemedi:", err.message);
        notifyClients();
        res.redirect('/');
    });
});

// 5. Panelden Şifre Silme
app.post('/api/passwords/delete', (req, res) => {
    const { id } = req.body;
    db.run("DELETE FROM passwords WHERE id = ?", [id], (err) => {
        if (err) console.error("Şifre silinemedi:", err.message);
        notifyClients();
        res.redirect('/');
    });
});

// ================= ARAYÜZ (HTML DASHBOARD) =================

app.get('/', (req, res) => {
    res.send(`
    <!DOCTYPE html>
    <html lang="tr">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Akıllı Kapı Yönetim Paneli</title>
        <style>
            * { box-sizing: border-box; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; }
            body { background-color: #f4f7f6; margin: 0; padding: 20px; color: #333; }
            .container { max-width: 1000px; margin: 0 auto; display: grid; grid-template-columns: 1fr 2fr; gap: 20px; }
            .card { background: white; padding: 20px; border-radius: 10px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); }
            h2 { margin-top: 0; color: #2c3e50; border-bottom: 2px solid #eee; padding-bottom: 10px; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; }
            th, td { text-align: left; padding: 12px; border-bottom: 1px solid #ddd; }
            th { background-color: #f8f9fa; }
            .badge { padding: 4px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; }
            .badge-success { background: #d4edda; color: #155724; }
            .badge-danger { background: #f8d7da; color: #721c24; }
            .form-group { margin-bottom: 15px; display: flex; gap: 10px; }
            input[type="text"] { flex: 1; padding: 8px; border: 1px solid #ccc; border-radius: 4px; }
            button { padding: 8px 16px; border: none; background: #28a745; color: white; border-radius: 4px; cursor: pointer; }
            button.delete-btn { background: #dc3545; padding: 4px 8px; }
            button:hover { opacity: 0.9; }
            .full-width { grid-column: span 2; }
            @media (max-width: 768px) { .container { grid-template-columns: 1fr; } }
        </style>
    </head>
    <body>
        <h1 style="text-align:center; color:#2c3e50;">🚪 Akıllı Kapı Dashboard</h1>
        <div class="container">
            
            <div class="card">
                <h2>🔑 Şifre Yönetimi</h2>
                <form action="/api/passwords/add" method="POST" class="form-group">
                    <input type="text" name="code" placeholder="Yeni 4 Haneli Şifre" required maxlength="10">
                    <button type="submit">Ekle</button>
                </form>
                <table>
                    <thead>
                        <tr>
                            <th>Şifre</th>
                            <th>İşlem</th>
                        </tr>
                    </thead>
                    <tbody id="passwordList"></tbody>
                </table>
            </div>

            <div class="card">
                <h2>📋 Son Giriş Kayıtları</h2>
                <table>
                    <thead>
                        <tr>
                            <th>Tarih / Saat</th>
                            <th>Girilen Kod</th>
                            <th>Durum</th>
                        </tr>
                    </thead>
                    <tbody id="logList"></tbody>
                </table>
            </div>

        </div>

        <script>
            async function loadData() {
                try {
                    const response = await fetch('/api/dashboard-data');
                    const data = await response.json();

                    const passwordList = document.getElementById('passwordList');
                    passwordList.innerHTML = data.passwords.map(p => \`
                        <tr>
                            <td><b>\${p.code}</b></td>
                            <td>
                                <form action="/api/passwords/delete" method="POST" style="margin:0;">
                                    <input type="hidden" name="id" value="\${p.id}">
                                    <button type="submit" class="delete-btn">Sil</button>
                                </form>
                            </td>
                        </tr>
                    \`).join('');

                    const logList = document.getElementById('logList');
                    logList.innerHTML = data.logs.map(l => {
                        const date = new Date(l.timestamp).toLocaleString('tr-TR');
                        const statusClass = l.access_granted ? 'badge-success' : 'badge-danger';
                        const statusText = l.access_granted ? 'BAŞARILI' : 'BAŞARISIZ';
                        return \`
                            <tr>
                                <td>\${date}</td>
                                <td>\${l.entered_code}</td>
                                <td><span class="badge \${statusClass}">\${statusText}</span></td>
                            </tr>
                        \`;
                    }).join('');

                } catch (err) {
                    console.error("Veri yükleme hatası:", err);
                }
            }

            // Sayfa açıldığında 1 defa yükle
            loadData();

            // Sunucudan SADECE OLAY (Şifre Girildiğinde) Geldiğinde Çalışan EventListener
            const evtSource = new EventSource("/api/events");
            evtSource.onmessage = function(event) {
                console.log("Yeni hareket algılandı, tablo güncelleniyor...");
                loadData();
            };
        </script>
    </body>
    </html>
    `);
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`===========================================`);
    console.log(`Akıllı Kapı Sunucusu Çalışıyor!`);
    console.log(`Arayüz Paneli : http://localhost:${PORT}`);
    console.log(`===========================================`);
});