require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'gamevault_super_secret_access_key_2026';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'gamevault_super_secret_refresh_key_2026';
const JWT_ACCESS_EXPIRES_IN = process.env.JWT_ACCESS_EXPIRES_IN || '15m';
const JWT_REFRESH_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d';

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/gamevault_db'
});

function generateTokens(user) {
  const payload = {
    id_user: user.id_user,
    email: user.email,
    gamer_tag: user.gamer_tag,
    role: user.role
  };
  const accessToken = jwt.sign(payload, JWT_ACCESS_SECRET, { expiresIn: JWT_ACCESS_EXPIRES_IN });
  const refreshToken = jwt.sign({ id_user: user.id_user }, JWT_REFRESH_SECRET, {
    expiresIn: JWT_REFRESH_EXPIRES_IN
  });
  return { accessToken, refreshToken };
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ status: 'error', message: 'Access token diperlukan.' });
  }
  jwt.verify(token, JWT_ACCESS_SECRET, (err, decoded) => {
    if (err) {
      return res.status(401).json({ status: 'error', message: 'Access token tidak valid atau kedaluwarsa.' });
    }
    req.user = decoded;
    next();
  });
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      return res.status(403).json({
        status: 'error',
        message: `Akses ditolak. Endpoint ini memerlukan peran ${role}.`
      });
    }
    next();
  };
}

function sendApiError(res, err, message) {
  if (err.code === '23505') {
    return res.status(409).json({ status: 'error', message: 'Data tersebut sudah tersedia.' });
  }
  console.error(message, err);
  return res.status(500).json({ status: 'error', message });
}

const validPlayStatuses = new Set(['PLAYING', 'COMPLETED', 'DROPPED']);

function validateReview(body) {
  const rawgGameId = Number(body.rawg_game_id);
  const ratingScore = Number(body.rating_score);
  const ratingDecimals = (String(body.rating_score || '').split('.')[1] || '').replace(/0+$/, '');
  const playStatus = String(body.play_status || '').toUpperCase();
  const gameTitle = String(body.game_title || '').trim();
  const reviewText = String(body.review_text || '').trim();
  if (!Number.isInteger(rawgGameId) || rawgGameId <= 0 || !gameTitle ||
      !Number.isFinite(ratingScore) || ratingScore < 1 || ratingScore > 5 || ratingDecimals.length > 1 ||
      !validPlayStatuses.has(playStatus) || reviewText.length < 5) {
    return { error: 'Judul dan ID game wajib diisi, rating harus 1.0–5.0, status harus valid, dan ulasan minimal 5 karakter.' };
  }
  return { value: { rawgGameId, ratingScore, playStatus, gameTitle, reviewText } };
}

// Health check
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', service: 'gamevault-api', database: 'connected' });
  } catch (err) {
    res.status(500).json({ status: 'error', service: 'gamevault-api', message: err.message });
  }
});

// REQ-15–21: Curated collections
app.get('/api/v1/collections', authenticateToken, async (req, res) => {
  try {
    const values = [];
    const conditions = [];
    const search = String(req.query.search || '').trim();
    const category = String(req.query.category || '').trim();
    if (search) {
      values.push(`%${search}%`);
      conditions.push(`(c.title ILIKE $${values.length} OR c.description ILIKE $${values.length})`);
    }
    if (category) {
      values.push(category);
      conditions.push(`c.category_tag ILIKE $${values.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT c.id_collection, c.title, c.category_tag, c.description, c.banner_url,
              c.created_by, c.created_at, u.gamer_tag AS curator_name,
              COUNT(cg.id_entry)::int AS game_count
       FROM curated_collections c
       JOIN users u ON u.id_user = c.created_by
       LEFT JOIN collection_games cg ON cg.collection_id = c.id_collection
       ${where}
       GROUP BY c.id_collection, u.gamer_tag
       ORDER BY c.created_at DESC`,
      values
    );
    return res.json({ status: 'success', data: { collections: result.rows } });
  } catch (err) {
    return sendApiError(res, err, 'Gagal memuat koleksi kurasi.');
  }
});

app.get('/api/v1/collections/:id', authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ status: 'error', message: 'ID koleksi tidak valid.' });
  }
  try {
    const result = await pool.query(
      `SELECT c.id_collection, c.title, c.category_tag, c.description, c.banner_url,
              c.created_by, c.created_at, u.gamer_tag AS curator_name,
              COUNT(cg.id_entry)::int AS game_count,
              COALESCE(json_agg(json_build_object(
                'id_entry', cg.id_entry, 'rawg_game_id', cg.rawg_game_id,
                'game_title', cg.game_title, 'cover_image', cg.cover_image,
                'curator_note', cg.curator_note
              ) ORDER BY cg.id_entry) FILTER (WHERE cg.id_entry IS NOT NULL), '[]') AS games
       FROM curated_collections c
       JOIN users u ON u.id_user = c.created_by
       LEFT JOIN collection_games cg ON cg.collection_id = c.id_collection
       WHERE c.id_collection = $1
       GROUP BY c.id_collection, u.gamer_tag`,
      [id]
    );
    if (!result.rows.length) return res.status(404).json({ status: 'error', message: 'Koleksi tidak ditemukan.' });
    return res.json({ status: 'success', data: result.rows[0] });
  } catch (err) {
    return sendApiError(res, err, 'Gagal memuat detail koleksi.');
  }
});

app.post('/api/v1/collections', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  const { title, category_tag, description, banner_url } = req.body;
  if (![title, category_tag, description].every(value => typeof value === 'string' && value.trim())) {
    return res.status(400).json({ status: 'error', message: 'Judul, kategori, dan deskripsi wajib diisi.' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO curated_collections (title, category_tag, description, banner_url, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [title.trim(), category_tag.trim(), description.trim(), String(banner_url || '').trim() || null, req.user.id_user]
    );
    return res.status(201).json({ status: 'success', data: result.rows[0] });
  } catch (err) {
    return sendApiError(res, err, 'Gagal membuat koleksi.');
  }
});

app.put('/api/v1/collections/:id', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  const id = Number(req.params.id);
  const { title, category_tag, description, banner_url } = req.body;
  if (!Number.isInteger(id) || id <= 0 || ![title, category_tag, description].every(value => typeof value === 'string' && value.trim())) {
    return res.status(400).json({ status: 'error', message: 'ID, judul, kategori, dan deskripsi wajib valid.' });
  }
  try {
    const result = await pool.query(
      `UPDATE curated_collections SET title = $1, category_tag = $2, description = $3, banner_url = $4
       WHERE id_collection = $5 RETURNING *`,
      [title.trim(), category_tag.trim(), description.trim(), String(banner_url || '').trim() || null, id]
    );
    if (!result.rows.length) return res.status(404).json({ status: 'error', message: 'Koleksi tidak ditemukan.' });
    return res.json({ status: 'success', data: result.rows[0] });
  } catch (err) {
    return sendApiError(res, err, 'Gagal memperbarui koleksi.');
  }
});

app.delete('/api/v1/collections/:id', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ status: 'error', message: 'ID koleksi tidak valid.' });
  try {
    const result = await pool.query('DELETE FROM curated_collections WHERE id_collection = $1 RETURNING id_collection', [id]);
    if (!result.rows.length) return res.status(404).json({ status: 'error', message: 'Koleksi tidak ditemukan.' });
    return res.json({ status: 'success', message: 'Koleksi berhasil dihapus.' });
  } catch (err) {
    return sendApiError(res, err, 'Gagal menghapus koleksi.');
  }
});

app.post('/api/v1/collections/:id/games', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  const collectionId = Number(req.params.id);
  const { rawg_game_id, game_title, cover_image, curator_note } = req.body;
  const gameId = Number(rawg_game_id);
  if (!Number.isInteger(collectionId) || collectionId <= 0 || !Number.isInteger(gameId) || gameId <= 0 || typeof game_title !== 'string' || !game_title.trim()) {
    return res.status(400).json({ status: 'error', message: 'ID koleksi, ID game, dan judul game wajib valid.' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO collection_games (collection_id, rawg_game_id, game_title, cover_image, curator_note)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [collectionId, gameId, game_title.trim(), String(cover_image || '').trim() || null, String(curator_note || '').trim() || null]
    );
    return res.status(201).json({ status: 'success', data: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ status: 'error', message: 'Game sudah ada di koleksi ini.' });
    if (err.code === '23503') return res.status(404).json({ status: 'error', message: 'Koleksi tidak ditemukan.' });
    return sendApiError(res, err, 'Gagal menambahkan game ke koleksi.');
  }
});

app.delete('/api/v1/collections/:id/games/:entryId', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  const collectionId = Number(req.params.id);
  const entryId = Number(req.params.entryId);
  if (!Number.isInteger(collectionId) || collectionId <= 0 || !Number.isInteger(entryId) || entryId <= 0) {
    return res.status(400).json({ status: 'error', message: 'ID koleksi atau entri tidak valid.' });
  }
  try {
    const result = await pool.query(
      'DELETE FROM collection_games WHERE id_entry = $1 AND collection_id = $2 RETURNING id_entry',
      [entryId, collectionId]
    );
    if (!result.rows.length) return res.status(404).json({ status: 'error', message: 'Entri game tidak ditemukan.' });
    return res.json({ status: 'success', message: 'Entri game berhasil dihapus.' });
  } catch (err) {
    return sendApiError(res, err, 'Gagal menghapus entri game.');
  }
});

// REQ-22–28: Community reviews
app.get('/api/v1/reviews', authenticateToken, async (req, res) => {
  const status = String(req.query.play_status || '').trim().toUpperCase();
  const gameId = req.query.rawg_game_id == null ? null : Number(req.query.rawg_game_id);
  if ((status && !validPlayStatuses.has(status)) || (gameId != null && (!Number.isInteger(gameId) || gameId <= 0))) {
    return res.status(400).json({ status: 'error', message: 'Filter status atau ID game tidak valid.' });
  }
  try {
    const values = [];
    const conditions = [];
    const search = String(req.query.search || '').trim();
    if (search) {
      values.push(`%${search}%`);
      conditions.push(`(r.game_title ILIKE $${values.length} OR r.review_text ILIKE $${values.length})`);
    }
    if (status) {
      values.push(status);
      conditions.push(`r.play_status = $${values.length}`);
    }
    if (gameId != null) {
      values.push(gameId);
      conditions.push(`r.rawg_game_id = $${values.length}`);
    }
    if (String(req.query.mine || '').toLowerCase() === 'true') {
      values.push(req.user.id_user);
      conditions.push(`r.user_id = $${values.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT r.id_review, r.user_id, r.rawg_game_id, r.game_title, r.rating_score,
              r.play_status, r.review_text, r.created_at, r.updated_at, u.gamer_tag
       FROM game_reviews r JOIN users u ON u.id_user = r.user_id
       ${where} ORDER BY r.updated_at DESC`,
      values
    );
    return res.json({ status: 'success', data: { reviews: result.rows } });
  } catch (err) {
    return sendApiError(res, err, 'Gagal memuat ulasan.');
  }
});

app.post('/api/v1/reviews', authenticateToken, async (req, res) => {
  const validated = validateReview(req.body);
  if (validated.error) return res.status(400).json({ status: 'error', message: validated.error });
  const { rawgGameId, ratingScore, playStatus, gameTitle, reviewText } = validated.value;
  try {
    const result = await pool.query(
      `INSERT INTO game_reviews (user_id, rawg_game_id, game_title, rating_score, play_status, review_text)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id_review, user_id, rawg_game_id, game_title, rating_score, play_status, review_text, created_at, updated_at`,
      [req.user.id_user, rawgGameId, gameTitle, ratingScore, playStatus, reviewText]
    );
    return res.status(201).json({ status: 'success', data: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ status: 'error', message: 'Anda sudah mengulas game ini.' });
    return sendApiError(res, err, 'Gagal membuat ulasan.');
  }
});

app.put('/api/v1/reviews/:id', authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ status: 'error', message: 'ID ulasan tidak valid.' });
  const validated = validateReview(req.body);
  if (validated.error) return res.status(400).json({ status: 'error', message: validated.error });
  const { rawgGameId, ratingScore, playStatus, gameTitle, reviewText } = validated.value;
  try {
    const existing = await pool.query('SELECT user_id FROM game_reviews WHERE id_review = $1', [id]);
    if (!existing.rows.length) return res.status(404).json({ status: 'error', message: 'Ulasan tidak ditemukan.' });
    if (existing.rows[0].user_id !== req.user.id_user) return res.status(403).json({ status: 'error', message: 'Hanya penulis ulasan yang dapat mengubahnya.' });
    const result = await pool.query(
      `UPDATE game_reviews SET rawg_game_id = $1, game_title = $2, rating_score = $3,
       play_status = $4, review_text = $5, updated_at = CURRENT_TIMESTAMP
       WHERE id_review = $6 RETURNING id_review, user_id, rawg_game_id, game_title, rating_score, play_status, review_text, created_at, updated_at`,
      [rawgGameId, gameTitle, ratingScore, playStatus, reviewText, id]
    );
    return res.json({ status: 'success', data: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ status: 'error', message: 'Anda sudah mengulas game ini.' });
    return sendApiError(res, err, 'Gagal memperbarui ulasan.');
  }
});

app.delete('/api/v1/reviews/:id', authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ status: 'error', message: 'ID ulasan tidak valid.' });
  try {
    const existing = await pool.query('SELECT user_id FROM game_reviews WHERE id_review = $1', [id]);
    if (!existing.rows.length) return res.status(404).json({ status: 'error', message: 'Ulasan tidak ditemukan.' });
    if (existing.rows[0].user_id !== req.user.id_user && req.user.role !== 'ADMIN') {
      return res.status(403).json({ status: 'error', message: 'Hanya penulis atau ADMIN yang dapat menghapus ulasan.' });
    }
    await pool.query('DELETE FROM game_reviews WHERE id_review = $1', [id]);
    return res.json({ status: 'success', message: 'Ulasan berhasil dihapus.' });
  } catch (err) {
    return sendApiError(res, err, 'Gagal menghapus ulasan.');
  }
});

// REQ-1: POST /api/auth/register
app.post('/api/auth/register', async (req, res) => {
  try {
    const { nama_lengkap, email, password, gamer_tag } = req.body;
    if (!nama_lengkap || !email || !password || !gamer_tag) {
      return res.status(400).json({
        status: 'error',
        message: 'Nama lengkap, email, gamer tag, dan password wajib diisi.'
      });
    }
    if (password.length < 6) {
      return res.status(400).json({
        status: 'error',
        message: 'Password minimal harus terdiri dari 6 karakter.'
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const normalizedTag = String(gamer_tag).trim();
    // Elevated roles are assigned in the database, never from public registration input.
    const userRole = 'USER';

    const existing = await pool.query(
      'SELECT id_user FROM users WHERE LOWER(email) = $1 OR LOWER(gamer_tag) = LOWER($2)',
      [normalizedEmail, normalizedTag]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: 'Email atau Gamer Tag sudah terdaftar.'
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const insertResult = await pool.query(
      `INSERT INTO users (nama_lengkap, email, password_hash, gamer_tag, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id_user, nama_lengkap, email, gamer_tag, role, created_at`,
      [nama_lengkap.trim(), normalizedEmail, passwordHash, normalizedTag, userRole]
    );

    const newUser = insertResult.rows[0];
    const tokens = generateTokens(newUser);
    await pool.query('UPDATE users SET refresh_token = $1 WHERE id_user = $2', [
      tokens.refreshToken,
      newUser.id_user
    ]);

    return res.status(201).json({
      status: 'success',
      message: 'Registrasi akun GameVault berhasil.',
      data: {
        user: newUser,
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken
      }
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

// REQ-2: POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({
        status: 'error',
        message: 'Email dan password wajib diisi.'
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
    if (result.rows.length === 0) {
      return res.status(401).json({
        status: 'error',
        message: 'Email atau password tidak sesuai.'
      });
    }

    const userRow = result.rows[0];
    const passwordValid = await bcrypt.compare(password, userRow.password_hash);
    if (!passwordValid) {
      return res.status(401).json({
        status: 'error',
        message: 'Email atau password tidak sesuai.'
      });
    }

    const tokens = generateTokens(userRow);
    await pool.query('UPDATE users SET refresh_token = $1 WHERE id_user = $2', [
      tokens.refreshToken,
      userRow.id_user
    ]);

    const safeUser = {
      id_user: userRow.id_user,
      nama_lengkap: userRow.nama_lengkap,
      email: userRow.email,
      gamer_tag: userRow.gamer_tag,
      role: userRow.role,
      created_at: userRow.created_at
    };

    return res.json({
      status: 'success',
      message: 'Login berhasil.',
      data: {
        user: safeUser,
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken
      }
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

// REQ-3: POST /api/auth/refresh
app.post('/api/auth/refresh', async (req, res) => {
  try {
    const { refresh_token } = req.body;
    if (!refresh_token) {
      return res.status(400).json({
        status: 'error',
        message: 'Refresh token wajib disertakan.'
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(refresh_token, JWT_REFRESH_SECRET);
    } catch (_err) {
      return res.status(401).json({
        status: 'error',
        message: 'Refresh token tidak valid atau sudah kedaluwarsa.'
      });
    }

    const result = await pool.query(
      'SELECT id_user, nama_lengkap, email, gamer_tag, role, refresh_token, created_at FROM users WHERE id_user = $1',
      [decoded.id_user]
    );
    if (result.rows.length === 0 || result.rows[0].refresh_token !== refresh_token) {
      return res.status(401).json({
        status: 'error',
        message: 'Sesi refresh token tidak ditemukan atau telah dicabut.'
      });
    }

    const userRow = result.rows[0];
    const tokens = generateTokens(userRow);
    await pool.query('UPDATE users SET refresh_token = $1 WHERE id_user = $2', [
      tokens.refreshToken,
      userRow.id_user
    ]);

    return res.json({
      status: 'success',
      message: 'Token berhasil diperbarui.',
      data: {
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken
      }
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

// REQ-4: POST /api/auth/logout
app.post('/api/auth/logout', authenticateToken, async (req, res) => {
  try {
    await pool.query('UPDATE users SET refresh_token = NULL WHERE id_user = $1', [
      req.user.id_user
    ]);
    return res.json({
      status: 'success',
      message: 'Logout berhasil dan refresh token telah dihapus.'
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

// REQ-5: GET /api/auth/me
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id_user, nama_lengkap, email, gamer_tag, role, created_at FROM users WHERE id_user = $1',
      [req.user.id_user]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ status: 'error', message: 'Pengguna tidak ditemukan.' });
    }
    return res.json({ status: 'success', data: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`GameVault REST API running on http://localhost:${PORT}`);
  });
}

module.exports = { app, pool, authenticateToken, requireRole };
