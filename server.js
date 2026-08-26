const express = require('express');
const session = require('express-session');
const path = require('path');
const db = require('./config/db');
const { requireAuth } = require('./middleware/auth');

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
    secret: 'akilli_kapi_guvenlik_anahtari_2026',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// Şifre sıfırlama tablosunu otomatik oluştur
db.run(`
  CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    display_name TEXT,
    reset_code TEXT NOT NULL,
    status TEXT DEFAULT 'active', -- active, completed, expired
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at INTEGER NOT NULL
  )
`);

let sseClients = [];
let doorUnlockTriggered = false;

function notifyClients() {
    sseClients.forEach(client => client.res.write('data: update\n\n'));
}

// --- GİRİŞ & ÇIKIŞ ---
app.get('/login', (req, res) => {
    if (req.session && req.session.user) return res.redirect('/');
    res.sendFile(path.join(__dirname, 'views', 'login.html'));
});

app.post('/login', (req, res) => {
    const { username, password } = req.body;
    db.get("SELECT * FROM users WHERE username = ? AND password = ?", [username, password], (err, user) => {
        if (err || !user) {
            return res.redirect('/login?error=1');
        }
        req.session.user = {
            id: user.id,
            username: user.username,
            display_name: user.display_name,
            prefix: user.prefix,
            role: user.role
        };
        res.redirect('/');
    });
});

app.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
});

// --- ŞİFREMİ UNUTTUM ROTALARI ---
app.post('/api/auth/forgot-password', (req, res) => {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: "Lütfen kullanıcı adınızı girin." });

    db.get("SELECT id, username, display_name, role FROM users WHERE username = ?", [username.trim()], (err, user) => {
        if (err || !user) {
            return res.status(404).json({ error: "Bu kullanıcı adına ait hesap bulunamadı." });
        }

        const resetCode = Math.floor(100000 + Math.random() * 900000).toString();
        const expiresAt = Math.floor(Date.now() / 1000) + (15 * 60); // 15 dakika geçerli

        // Eski aktif talepleri geçersiz kıl
        db.run("UPDATE password_resets SET status = 'expired' WHERE username = ? AND status = 'active'", [user.username], () => {
            // Yeni talep kaydı oluştur
            db.run(
                "INSERT INTO password_resets (username, display_name, reset_code, expires_at) VALUES (?, ?, ?, ?)",
                [user.username, user.display_name, resetCode, expiresAt],
                (err) => {
                    if (err) return res.status(500).json({ error: err.message });

                    notifyClients(); // Sayfadaki SSE istemcilerini tetikle

                    // Eğer talep eden YÖNETİCİ ise terminale belirgin güvenlik kutusu bas
                    if (user.role === 'admin') {
                        console.log("\n=======================================================");
                        console.log("🚨 [YÖNETİCİ ŞİFRE SIFIRLAMA TALEBİ ALGILANDI]");
                        console.log(`👤 Yönetici Hesabı     : ${user.username} (${user.display_name})`);
                        console.log(`🔑 6 Haneli Kurtarma Kodu: ${resetCode}`);
                        console.log("⏳ Geçerlilik Süresi    : 15 Dakika");
                        console.log("=======================================================\n");

                        return res.json({
                            success: true,
                            message: "Yönetici kurtarma kodu sunucu terminaline (konsol) basıldı. Lütfen sunucu ekranından kodu alınız."
                        });
                    }

                    // Standart kullanıcı ise normal mesaj dön
                    res.json({
                        success: true,
                        message: "Sıfırlama kodu oluşturuldu. Yöneticinizden kodu alabilirsiniz."
                    });
                }
            );
        });
    });
});
app.post('/api/auth/reset-password', (req, res) => {
    const { username, reset_code, new_password } = req.body;
    const nowSec = Math.floor(Date.now() / 1000);

    if (!username || !reset_code || !new_password) {
        return res.status(400).json({ error: "Tüm alanları doldurunuz." });
    }

    db.get(
        "SELECT * FROM password_resets WHERE username = ? AND reset_code = ? AND status = 'active'",
        [username.trim(), reset_code.trim()],
        (err, row) => {
            if (err || !row) {
                return res.status(400).json({ error: "Geçersiz veya kullanılmış sıfırlama kodu." });
            }

            if (nowSec > row.expires_at) {
                db.run("UPDATE password_resets SET status = 'expired' WHERE id = ?", [row.id]);
                notifyClients();
                return res.status(400).json({ error: "Bu kodun süresi dolmuş. Lütfen yeni kod isteyin." });
            }

            // Şifreyi güncelle ve kodu 'completed' yap
            db.run("UPDATE users SET password = ? WHERE username = ?", [new_password.trim(), username.trim()], (err) => {
                if (err) return res.status(500).json({ error: err.message });

                db.run("UPDATE password_resets SET status = 'completed' WHERE id = ?", [row.id], () => {
                    notifyClients();
                    res.json({ success: true, message: "Şifreniz güncellendi. Giriş yapabilirsiniz." });
                });
            });
        }
    );
});

// Admin Sıfırlama Taleplerini Listele
app.get('/api/admin/reset-requests', requireAuth, (req, res) => {
    if (req.session.user.role !== 'admin') {
        return res.status(403).json({ error: "Yetkisiz erişim" });
    }
    const nowSec = Math.floor(Date.now() / 1000);
    // Süresi geçmişleri güncelle
    db.run("UPDATE password_resets SET status = 'expired' WHERE status = 'active' AND expires_at < ?", [nowSec], () => {
        db.all("SELECT * FROM password_resets ORDER BY id DESC LIMIT 20", [], (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ requests: rows });
        });
    });
});

// --- AYARLAR SAYFASI & ŞİFRE DEĞİŞTİRME ---
app.get('/settings', requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'settings.html'));
});

app.post('/api/user/change-password', requireAuth, (req, res) => {
    const { current_password, new_password, confirm_password } = req.body;
    const userId = req.session.user.id;

    if (!current_password || !new_password || !confirm_password) {
        return res.status(400).json({ error: "Lütfen tüm alanları doldurunuz." });
    }
    if (new_password !== confirm_password) {
        return res.status(400).json({ error: "Yeni şifreler eşleşmiyor." });
    }

    db.get("SELECT password FROM users WHERE id = ?", [userId], (err, user) => {
        if (err || !user || user.password !== current_password.trim()) {
            return res.status(400).json({ error: "Mevcut şifreniz hatalı." });
        }

        db.run("UPDATE users SET password = ? WHERE id = ?", [new_password.trim(), userId], (err) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ success: true, message: "Giriş şifreniz güncellendi." });
        });
    });
});

// --- ADMIN KULLANICI YÖNETİMİ ---
app.get('/api/admin/users', requireAuth, (req, res) => {
    if (req.session.user.role !== 'admin') {
        return res.status(403).json({ error: "Yetkisiz erişim" });
    }
    db.all("SELECT id, username, display_name, prefix, role FROM users", [], (err, users) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ users });
    });
});

app.post('/api/admin/users/add', requireAuth, (req, res) => {
    if (req.session.user.role !== 'admin') {
        return res.status(403).json({ error: "Yetkisiz erişim!" });
    }
    const { username, password, display_name, prefix, role } = req.body;

    if (!username || !password || !prefix) {
        return res.status(400).json({ error: "Lütfen zorunlu alanları doldurun." });
    }
    if (!/^[1-9]$/.test(prefix)) {
        return res.status(400).json({ error: "Prefiks 1-9 arası tek haneli rakam olmalıdır." });
    }

    const assignedRole = (role === 'admin') ? 'admin' : 'user';
    const stmt = db.prepare("INSERT INTO users (username, password, display_name, prefix, role) VALUES (?, ?, ?, ?, ?)");
    stmt.run(username.trim(), password.trim(), display_name.trim() || username.trim(), prefix.trim(), assignedRole, (err) => {
        if (err) return res.status(400).json({ error: "Kullanıcı adı veya prefiks zaten kullanımda!" });
        notifyClients();
        res.json({ success: true, message: "Kullanıcı oluşturuldu." });
    });
    stmt.finalize();
});

app.post('/api/admin/users/delete', requireAuth, (req, res) => {
    if (req.session.user.role !== 'admin') return res.status(403).send("Yetkisiz işlem.");
    const { id } = req.body;
    if (Number(id) === Number(req.session.user.id)) return res.status(400).send("Kendi hesabınızı silemezsiniz!");

    db.run("DELETE FROM users WHERE id = ?", [id], (err) => {
        if (err) return res.status(500).send(err.message);
        db.run("DELETE FROM passwords WHERE user_id = ?", [id], () => {
            notifyClients();
            res.redirect('/');
        });
    });
});


// ESP32 Menüsü İçin: Onaylanan Toplam Giriş Sayısı
app.get('/api/occupancy', (req, res) => {
    db.get("SELECT COUNT(*) as count FROM logs WHERE access_granted = 1", [], (err, row) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ count: row ? row.count : 0 });
    });
});
// --- ESP32 API ROTALARI ---
app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const clientId = Date.now();
    sseClients.push({ id: clientId, res });

    req.on('close', () => {
        sseClients = sseClients.filter(c => c.id !== clientId);
    });
});

app.get('/api/passwords', (req, res) => {
    db.all("SELECT code, role, type, valid_until FROM passwords", [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ passwords: rows });
    });
});

app.get('/api/door/status', (req, res) => {
    if (doorUnlockTriggered) {
        doorUnlockTriggered = false;
        return res.json({ unlock: true });
    }
    res.json({ unlock: false });
});

// ESP32 Canlı Log Bildirimi
app.post('/api/logs', (req, res) => {
    const { entered_code, access_granted, role } = req.body;
    const isGranted = access_granted ? 1 : 0;
    const prefix = entered_code ? entered_code.charAt(0) : "";

    db.get("SELECT display_name FROM users WHERE prefix = ?", [prefix], (err, user) => {
        const ownerName = user ? user.display_name : "Tanımsız";
        const stmt = db.prepare("INSERT INTO logs (entered_code, access_granted, role, source, owner_name) VALUES (?, ?, ?, 'online', ?)");
        stmt.run(entered_code, isGranted, role || 'unknown', ownerName, (err) => {
            if (err) return res.status(500).json({ error: err.message });
            if (isGranted) {
                db.run("DELETE FROM passwords WHERE code = ? AND type = 'one_time'", [entered_code], () => notifyClients());
            } else {
                notifyClients();
            }
            res.status(200).json({ status: "ok" });
        });
        stmt.finalize();
    });
});

app.post('/api/logs/batch', (req, res) => {
    const { logs } = req.body;
    if (!logs || !Array.isArray(logs) || logs.length === 0) {
        return res.status(400).json({ error: "Geçersiz log verisi" });
    }

    const stmt = db.prepare("INSERT INTO logs (entered_code, access_granted, role, source, owner_name, timestamp) VALUES (?, ?, ?, 'offline', ?, datetime(?, 'unixepoch', 'localtime'))");

    db.serialize(() => {
        const successfulCodes = [];
        logs.forEach(l => {
            const ts = l.timestamp ? Math.floor(l.timestamp) : Math.floor(Date.now() / 1000);
            const isGranted = l.access_granted ? 1 : 0;
            const prefix = l.entered_code ? l.entered_code.charAt(0) : "";

            stmt.run(l.entered_code, isGranted, l.role || 'unknown', 'Prefiks:' + prefix, ts);
            if (isGranted) successfulCodes.push(l.entered_code);
        });

        stmt.finalize(() => {
            if (successfulCodes.length > 0) {
                const placeholders = successfulCodes.map(() => '?').join(',');
                db.run(`DELETE FROM passwords WHERE type = 'one_time' AND code IN (${placeholders})`, successfulCodes, () => notifyClients());
            } else {
                notifyClients();
            }
            res.status(200).json({ status: "ok", count: logs.length });
        });
    });
});

// --- DASHBOARD VERİSİ ---
app.post('/api/door/open', requireAuth, (req, res) => {
    doorUnlockTriggered = true;
    db.run("INSERT INTO logs (entered_code, access_granted, role, source, owner_name) VALUES ('UZAKTAN', 1, 'panel', 'panel', ?)", [req.session.user.display_name], () => notifyClients());
    res.status(200).json({ status: "ok" });
});

app.get('/api/dashboard-data', requireAuth, (req, res) => {
    const user = req.session.user;
    let passQuery = "SELECT * FROM passwords WHERE user_id = ?";
    let passParams = [user.id];
    let logQuery = "SELECT * FROM logs WHERE owner_name = ? ORDER BY timestamp DESC, id DESC LIMIT 100";
    let logParams = [user.display_name];

    if (user.role === 'admin') {
        passQuery = "SELECT * FROM passwords";
        passParams = [];
        logQuery = "SELECT * FROM logs ORDER BY timestamp DESC, id DESC LIMIT 100";
        logParams = [];
    }

    db.all(logQuery, logParams, (err, logs) => {
        if (err) return res.status(500).json({ error: err.message });
        db.all(passQuery, passParams, (err, passwords) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ user, logs, passwords });
        });
    });
});

app.post('/api/passwords/add', requireAuth, (req, res) => {
    const user = req.session.user;
    let { code, role, type, duration_minutes } = req.body;

    if (code) code = code.trim();
    if (!code || !/^\d{4}$/.test(code) || !code.startsWith(user.prefix)) {
        return res.status(400).send(`Şifre tam 4 haneli olmalı ve sizin prefiksiniz (${user.prefix}) ile başlamalıdır!`);
    }

    let valid_until = 0;
    if (type === 'temporary' && duration_minutes) {
        valid_until = Math.floor(Date.now() / 1000) + Math.floor(parseFloat(duration_minutes) * 60);
    }

    db.run(
        `INSERT INTO passwords (user_id, code, role, type, valid_until) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET role=excluded.role, type=excluded.type, valid_until=excluded.valid_until`,
        [user.id, code, role || 'user', type || 'permanent', valid_until],
        (err) => {
            if (err) return res.status(500).send("Şifre kaydedilemedi.");
            notifyClients();
            res.redirect('/');
        }
    );
});

app.post('/api/passwords/delete', requireAuth, (req, res) => {
    const user = req.session.user;
    let delQuery = "DELETE FROM passwords WHERE id = ? AND user_id = ?";
    let delParams = [req.body.id, user.id];

    if (user.role === 'admin') {
        delQuery = "DELETE FROM passwords WHERE id = ?";
        delParams = [req.body.id];
    }

    db.run(delQuery, delParams, () => {
        notifyClients();
        res.redirect('/');
    });
});

app.get('/', requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'dashboard.html'));
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sunucu aktif: http://localhost:${PORT}`);
});