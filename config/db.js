const sqlite3 = require('sqlite3').verbose();

const db = new sqlite3.Database('./database.db', (err) => {
    if (err) {
        console.error('Veritabanı bağlantı hatası:', err.message);
    } else {
        console.log('SQLite Veritabanına bağlandı.');

        // 1. Panel Kullanıcıları Tablosu (Web Auth)
        db.run(`CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE,
            password TEXT,
            display_name TEXT,
            prefix TEXT UNIQUE,
            role TEXT DEFAULT 'user'
        )`, () => {

            db.get("SELECT COUNT(*) as count FROM users", (err, row) => {
                if (row && row.count === 0) {
                    const stmt = db.prepare("INSERT INTO users (username, password, display_name, prefix, role) VALUES (?, ?, ?, ?, ?)");

                    // İlk Süper Yönetici (Örn: nisanur)
                    stmt.run("nisanur", "123456", "Nisanur Sütçü", "1", "admin");

                    // Standart Kullanıcı
                    stmt.run("ahmet", "123456", "Ahmet Yılmaz", "3", "user");

                    stmt.finalize();
                    console.log("[DB] Başlangıç kullanıcıları oluşturuldu.");
                }
            });
        });

        // 2. Log Tablosu
        db.run(`CREATE TABLE IF NOT EXISTS logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entered_code TEXT,
            access_granted BOOLEAN,
            role TEXT,
            source TEXT DEFAULT 'online',
            owner_name TEXT DEFAULT '-',
            timestamp DATETIME DEFAULT (datetime('now', 'localtime'))
        )`);

        // 3. Kapı Şifreleri Tablosu (user_id ile ilişkilendirildi)
        db.run(`CREATE TABLE IF NOT EXISTS passwords (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            code TEXT UNIQUE,
            role TEXT DEFAULT 'user',
            type TEXT DEFAULT 'permanent',
            valid_until INTEGER DEFAULT 0,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )`, () => {
            db.get("SELECT COUNT(*) as count FROM passwords", (err, row) => {
                if (row && row.count === 0) {
                    const stmt = db.prepare("INSERT INTO passwords (user_id, code, role, type, valid_until) VALUES (?, ?, ?, ?, ?)");
                    stmt.run(1, "1234", "admin", "permanent", 0);
                    stmt.run(2, "3821", "user", "permanent", 0);
                    stmt.finalize();
                }
            });
        });
    }
});

module.exports = db;