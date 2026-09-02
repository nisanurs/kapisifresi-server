const express = require('express');
const session = require('express-session');
const path = require('path');
const nodemailer = require('nodemailer');
const db = require('./config/db');
const { requireAuth } = require('./middleware/auth');

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
    secret: 'akilli_kapi_guvenlik_anahtari_2026',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// E-posta Sıfırlama Kodları Tablosu
db.run(`
  CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    email TEXT NOT NULL,
    reset_code TEXT NOT NULL,
    status TEXT DEFAULT 'active',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at INTEGER NOT NULL
  )
`);

db.run(`
  UPDATE passwords 
  SET user_id = (SELECT id FROM users WHERE users.prefix = SUBSTR(passwords.code, 1, 1))
  WHERE EXISTS (SELECT 1 FROM users WHERE users.prefix = SUBSTR(passwords.code, 1, 1))
`, (err) => {
    if (err) console.error("Şifre eşleştirme hatası:", err.message);
    else console.log("[DB] Eski şifreler doğru kullanıcı prefikslerine eşitlendi.");
});

let sseClients = [];
let doorUnlockTriggered = false;

function notifyClients() {
    sseClients.forEach(client => {
        try {
            client.res.write('data: update\n\n');
        } catch (e) {
            // İstemci bağlantıyı kapattıysa yoksay
        }
    });
}

// Mail Gönderici Yapılandırması
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: 'niisanur.st@gmail.com',
        pass: 'yzbe clkz dwwq uyok'
    }
});

async function sendEmailNotification(toEmail, code) {
    try {
        await transporter.sendMail({
            from: '"Akıllı Kilit Sistemi" <niisanur.st@gmail.com>',
            to: toEmail,
            subject: '🔑 Şifre Sıfırlama Kodunuz',
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px; max-width: 480px;">
                    <h2 style="color: #4f46e5; margin-top: 0;">Akıllı Kilit Şifre Sıfırlama</h2>
                    <p style="color: #334155; font-size: 14px;">Hesabınız için bir şifre sıfırlama talebinde bulunuldu.</p>
                    <p style="font-size: 13px; color: #64748b;">Doğrulama Kodunuz:</p>
                    <div style="background: #f1f5f9; padding: 12px 20px; border-radius: 6px; letter-spacing: 5px; font-size: 24px; font-weight: bold; color: #1e293b; display: inline-block;">
                        ${code}
                    </div>
                    <p style="color: #94a3b8; font-size: 12px; margin-top: 20px;">Bu kod 5 dakika boyunca geçerlidir. Talebi siz yapmadıysanız lütfen dikkate almayınız.</p>
                </div>
            `
        });
        console.log(`[Mail Başarılı] ${toEmail} adresine kod gönderildi: ${code}`);
    } catch (err) {
        console.error('[Mail Hatası]:', err.message);
        console.log(`\n🚨 [YEDEK KONSOL KODU] Kullanıcı: ${toEmail} | Kod: ${code}\n`);
    }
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
            email: user.email,
            prefix: user.prefix,
            role: user.role
        };
        res.redirect('/');
    });
});

// Mobil Uygulama İçin JSON Login API Endpoint'i
app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        return res.status(400).json({ error: 'Kullanıcı adı ve şifre gereklidir.' });
    }

    db.get(
        "SELECT id, username, display_name, email, prefix, role FROM users WHERE username = ? AND password = ?",
        [username.trim(), password.trim()],
        (err, user) => {
            if (err) return res.status(500).json({ error: err.message });
            if (!user) {
                return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı!' });
            }
            return res.status(200).json({ success: true, user });
        }
    );
});

app.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
});

// --- PROFİL / GÖRÜNEN İSİM GÜNCELLEME (Web + Mobil Uyumlu) ---
app.post('/api/user/update-profile', (req, res) => {
    const { user_id, display_name } = req.body;
    const targetId = (req.session && req.session.user) ? req.session.user.id : user_id;

    if (!targetId) {
        return res.status(401).json({ error: "Oturum bulunamadı!" });
    }

    if (!display_name || display_name.trim().length === 0) {
        return res.status(400).json({ error: "Görünen isim boş bırakılamaz." });
    }

    const newDisplayName = display_name.trim();

    db.run("UPDATE users SET display_name = ? WHERE id = ?", [newDisplayName, targetId], (err) => {
        if (err) return res.status(500).json({ error: err.message });

        if (req.session && req.session.user) {
            req.session.user.display_name = newDisplayName;
        }

        notifyClients();
        console.log(`[Profil] ID: ${targetId} olan kullanıcının yeni ismi: ${newDisplayName}`);
        res.json({ success: true, message: "Görünen isminiz başarıyla güncellendi." });
    });
});

// --- E-POSTA İLE ŞİFRE SIFIRLAMA ROTALARI ---
app.post('/api/auth/forgot-password', (req, res) => {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: "Lütfen kullanıcı adınızı girin." });

    db.get("SELECT id, username, email, display_name FROM users WHERE username = ?", [username.trim()], (err, user) => {
        if (err || !user) {
            return res.status(404).json({ error: "Bu kullanıcı adına ait hesap bulunamadı." });
        }
        if (!user.email) {
            return res.status(400).json({ error: "Hesabınıza tanımlı e-posta adresi bulunamadı." });
        }

        const resetCode = Math.floor(100000 + Math.random() * 900000).toString();
        const expiresAt = Math.floor(Date.now() / 1000) + (5 * 60);

        db.run("UPDATE password_resets SET status = 'expired' WHERE username = ? AND status = 'active'", [user.username], () => {
            db.run(
                "INSERT INTO password_resets (username, email, reset_code, expires_at) VALUES (?, ?, ?, ?)",
                [user.username, user.email, resetCode, expiresAt],
                async (err) => {
                    if (err) return res.status(500).json({ error: err.message });

                    await sendEmailNotification(user.email, resetCode);

                    const parts = user.email.split('@');
                    const maskedName = parts[0].length > 2 ? parts[0][0] + '***' + parts[0].slice(-1) : '***';
                    const maskedEmail = `${maskedName}@${parts[1]}`;

                    res.json({
                        success: true,
                        message: `Doğrulama kodu ${maskedEmail} adresinize gönderildi.`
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
                return res.status(400).json({ error: "Geçersiz veya kullanılmış doğrulama kodu." });
            }

            if (nowSec > row.expires_at) {
                db.run("UPDATE password_resets SET status = 'expired' WHERE id = ?", [row.id]);
                return res.status(400).json({ error: "Bu kodun süresi dolmuş. Lütfen yeni kod isteyin." });
            }

            db.run("UPDATE users SET password = ? WHERE username = ?", [new_password.trim(), username.trim()], (err) => {
                if (err) return res.status(500).json({ error: err.message });

                db.run("UPDATE password_resets SET status = 'completed' WHERE id = ?", [row.id], () => {
                    res.json({ success: true, message: "Şifreniz güncellendi. Giriş yapabilirsiniz." });
                });
            });
        }
    );
});

// --- AYARLAR & ŞİFRE DEĞİŞTİRME ---
app.get('/settings', requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'settings.html'));
});

app.post('/api/user/change-password', (req, res) => {
    const { user_id, username, current_password, new_password, confirm_password } = req.body;
    const targetId = (req.session && req.session.user) ? req.session.user.id : user_id;
    const targetUsername = (req.session && req.session.user) ? req.session.user.username : username;

    if (!targetId && !targetUsername) {
        return res.status(400).json({ error: "Kullanıcı bilgisi eksik!" });
    }

    if (!current_password || !new_password || !confirm_password) {
        return res.status(400).json({ error: "Lütfen tüm alanları doldurunuz." });
    }

    if (new_password !== confirm_password) {
        return res.status(400).json({ error: "Yeni şifreler birbiriyle eşleşmiyor." });
    }

    const query = targetId ? "SELECT * FROM users WHERE id = ?" : "SELECT * FROM users WHERE username = ?";
    const param = targetId || targetUsername;

    db.get(query, [param], (err, user) => {
        if (err || !user) {
            return res.status(404).json({ error: "Kullanıcı veritabanında bulunamadı." });
        }

        if (user.password.trim() !== current_password.trim()) {
            return res.status(400).json({ error: "Mevcut şifreniz hatalı." });
        }

        db.run("UPDATE users SET password = ? WHERE id = ?", [new_password.trim(), user.id], (err) => {
            if (err) return res.status(500).json({ error: err.message });

            if (req.session && req.session.user) {
                req.session.user.password = new_password.trim();
            }

            console.log(`[Şifre Değiştirme] ${user.username} kullanıcısının şifresi başarıyla güncellendi.`);
            res.json({ success: true, message: "Giriş şifreniz güncellendi." });
        });
    });
});

// --- KULLANICI YÖNETİM SAYFASI & APİ'LERİ ---
app.get('/user', requireAuth, (req, res) => {
    if (req.session.user.role !== 'admin') {
        return res.status(403).send('Bu sayfaya erişim yetkiniz yok!');
    }
    res.sendFile(path.join(__dirname, 'views', 'user.html'));
});

app.get('/api/admin/users', (req, res) => {
    db.all("SELECT id, username, display_name, email, prefix, role FROM users", [], (err, users) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ users });
    });
});

app.get('/api/users/:id/passwords', (req, res) => {
    const userId = req.params.id;
    db.all("SELECT id, code, role, type, valid_until FROM passwords WHERE user_id = ?", [userId], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ passwords: rows || [] });
    });
});

app.post('/api/admin/users/add', (req, res) => {
    const { username, password, display_name, email, role } = req.body;

    if (!username || !password || !email) {
        return res.status(400).json({ error: "Lütfen zorunlu alanları (Kullanıcı adı, şifre, e-posta) doldurun." });
    }

    const trimmedUsername = username.trim();
    const trimmedEmail = email.trim();

    db.get("SELECT id FROM users WHERE username = ?", [trimmedUsername], (err, userRow) => {
        if (err) return res.status(500).json({ error: err.message });
        if (userRow) return res.status(400).json({ error: "Bu kullanıcı adı zaten kullanımda!" });

        db.get("SELECT id FROM users WHERE email = ?", [trimmedEmail], (err, emailRow) => {
            if (err) return res.status(500).json({ error: err.message });
            if (emailRow) return res.status(400).json({ error: "Bu e-posta adresi zaten kullanımda!" });

            db.all("SELECT prefix FROM users", [], (err, usedPrefixRows) => {
                if (err) return res.status(500).json({ error: err.message });

                const usedPrefixes = usedPrefixRows.map(r => String(r.prefix));
                const allPrefixes = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
                const availablePrefix = allPrefixes.find(p => !usedPrefixes.includes(p));

                if (!availablePrefix) {
                    return res.status(400).json({ error: "Sistemde boşta prefiks kalmadı! (Maksimum 9 kullanıcı sınırı)" });
                }

                const assignedRole = (role === 'admin') ? 'admin' : 'user';
                const stmt = db.prepare("INSERT INTO users (username, password, display_name, email, prefix, role) VALUES (?, ?, ?, ?, ?, ?)");
                stmt.run(
                    trimmedUsername,
                    password.trim(),
                    display_name ? display_name.trim() : trimmedUsername,
                    trimmedEmail,
                    availablePrefix,
                    assignedRole,
                    (err) => {
                        if (err) return res.status(500).json({ error: err.message });
                        notifyClients();
                        res.json({ success: true, message: `Kullanıcı oluşturuldu. Otomatik atanan prefiks: ${availablePrefix}` });
                    }
                );
                stmt.finalize();
            });
        });
    });
});

app.post('/api/admin/users/delete', (req, res) => {
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: "Kullanıcı ID eksik." });

    db.run("DELETE FROM users WHERE id = ?", [id], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        db.run("DELETE FROM passwords WHERE user_id = ?", [id], () => {
            notifyClients();
            res.json({ success: true, message: "Kullanıcı ve şifreleri silindi." });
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

// --- KAPIYI UZAKTAN AÇMA (Web + Mobil Uyumlu) ---
app.post('/api/door/open', (req, res) => {
    doorUnlockTriggered = true;
    const userName = (req.session && req.session.user)
        ? req.session.user.display_name
        : (req.body && req.body.display_name ? req.body.display_name : 'Mobil Kullanıcı');

    db.run(
        "INSERT INTO logs (entered_code, access_granted, role, source, owner_name) VALUES ('UZAKTAN', 1, 'panel', 'mobil', ?)",
        [userName],
        (err) => {
            if (err) console.error('Log ekleme hatası:', err.message);
            notifyClients();
            res.status(200).json({ status: "ok", message: "Kapı açma sinyali iletildi." });
        }
    );
});

// --- DASHBOARD / VERİ LİSTELEME ---
app.get('/api/dashboard-data', (req, res) => {
    let sessionUser = (req.session && req.session.user) ? req.session.user : null;
    const requestedUserId = req.query.user_id;
    let activeUserId = sessionUser ? sessionUser.id : requestedUserId;

    if (!activeUserId) {
        return res.status(401).json({ error: "Yetkisiz erişim!" });
    }

    db.get("SELECT * FROM users WHERE id = ?", [activeUserId], (err, user) => {
        if (err || !user) {
            return res.status(404).json({ error: "Kullanıcı bulunamadı!" });
        }

        let passQuery = "SELECT * FROM passwords WHERE user_id = ?";
        let passParams = [user.id];

        let logQuery = "";
        let logParams = [];

        if (user.role === 'admin') {
            passQuery = "SELECT * FROM passwords";
            passParams = [];
            logQuery = "SELECT * FROM logs ORDER BY timestamp DESC, id DESC LIMIT 100";
            logParams = [];
        } else {
            logQuery = `
                SELECT * FROM logs 
                WHERE entered_code LIKE ? OR owner_name = ?
                ORDER BY timestamp DESC, id DESC LIMIT 100
            `;
            logParams = [`${user.prefix}%`, user.display_name];
        }

        db.all(passQuery, passParams, (err, passwords) => {
            if (err) return res.status(500).json({ error: err.message });

            db.all(logQuery, logParams, (err, logs) => {
                if (err) return res.status(500).json({ error: err.message });

                res.json({
                    user: {
                        id: user.id,
                        username: user.username,
                        display_name: user.display_name,
                        email: user.email,
                        role: user.role,
                        prefix: user.prefix
                    },
                    passwords: passwords || [],
                    logs: logs || []
                });
            });
        });
    });
});

// --- ŞİFRE EKLEME (duration parametresi standartlaştırıldı) ---
app.post('/api/passwords/add', (req, res) => {
    const { code, type, duration, duration_minutes, user_id } = req.body;

    if (!code || code.length !== 4) {
        return res.status(400).json({ error: "Şifre 4 haneli olmalıdır!" });
    }

    let valid_until = null;

    if (type === 'temporary') {
        const rawMins = duration !== undefined ? duration : duration_minutes;
        const mins = parseInt(rawMins, 10);

        if (isNaN(mins) || mins <= 0) {
            return res.status(400).json({ error: "Lütfen geçerli bir süre (dakika) girin!" });
        }
        const nowSeconds = Math.floor(Date.now() / 1000);
        valid_until = nowSeconds + (mins * 60);
    }

    const query = `
        INSERT INTO passwords (code, type, valid_until, user_id) 
        VALUES (?, ?, ?, ?)
    `;

    db.run(query, [code, type, valid_until, user_id || null], function (err) {
        if (err) {
            console.error("Şifre ekleme hatası:", err.message);
            return res.status(400).json({ error: "Bu şifre zaten tanımlı veya kayıt başarısız!" });
        }

        notifyClients();
        res.json({ success: true, message: "Şifre başarıyla kaydedildi." });
    });
});

// --- ŞİFRE SİLME (Web JSON & Mobil Uyumlu) ---
app.post('/api/passwords/delete', (req, res) => {
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: "Şifre ID eksik." });

    db.run("DELETE FROM passwords WHERE id = ?", [id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        notifyClients();
        res.status(200).json({ success: true, message: "Şifre silindi." });
    });
});

// --- SÜRESİ DOLMUŞ ŞİFRELERİ TOPLU TEMİZLEME ---
app.post('/api/passwords/cleanup-expired', (req, res) => {
    const { user_id, role } = req.body;
    const nowEpoch = Math.floor(Date.now() / 1000);

    let query = "DELETE FROM passwords WHERE type = 'temporary' AND valid_until IS NOT NULL AND valid_until < ?";
    let params = [nowEpoch];

    if (role !== 'admin' && user_id) {
        query += " AND user_id = ?";
        params.push(user_id);
    }

    db.run(query, params, function (err) {
        if (err) {
            console.error("Temizleme hatası:", err.message);
            return res.status(500).json({ error: "Veritabanı temizleme hatası!" });
        }

        notifyClients();
        res.json({
            success: true,
            deletedCount: this.changes,
            message: `${this.changes} adet süresi dolmuş şifre temizlendi.`
        });
    });
});

// Ana sayfa yönlendirmesi
// Hem '/' hem de '/dashboard' için garantili rota
app.get(['/', '/dashboard'], (req, res) => {
    // Oturum yoksa doğrudan login sayfasına yönlendir
    if (!req.session || !req.session.user) {
        return res.redirect('/login');
    }
    // Oturum varsa dashboard sayfasını aç
    res.sendFile(path.join(__dirname, 'views', 'dashboard.html'));
});
app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sunucu aktif: http://localhost:${PORT}`);
});