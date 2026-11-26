const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');

const generateAccessToken = (user) => {
  return jwt.sign(
    {
      id_user: user.id_user,
      email: user.email,
      gamer_tag: user.gamer_tag,
      role: user.role,
    },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: '15m' }
  );
};

const generateRefreshToken = (user) => {
  return jwt.sign(
    { id_user: user.id_user },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: '7d' }
  );
};

exports.register = async (req, res) => {
  const { nama_lengkap, email, gamer_tag, password } = req.body;

  if (!nama_lengkap || !email || !gamer_tag || !password || password.length < 6) {
    return res.status(400).json({
      success: false,
      message: 'Semua kolom wajib diisi dan kata sandi minimal 6 karakter.',
      data: null,
    });
  }

  try {
    const duplicateCheck = await pool.query(
      'SELECT id_user FROM users WHERE email = $1 OR gamer_tag = $2',
      [email.trim().toLowerCase(), gamer_tag.trim()]
    );

    if (duplicateCheck.rows.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'Email atau Gamer Tag sudah terdaftar.',
        data: null,
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (nama_lengkap, email, password_hash, gamer_tag, role)
       VALUES ($1, $2, $3, $4, 'USER')
       RETURNING id_user, nama_lengkap, email, gamer_tag, role, created_at`,
      [nama_lengkap.trim(), email.trim().toLowerCase(), passwordHash, gamer_tag.trim()]
    );

    return res.status(201).json({
      success: true,
      message: 'Registrasi akun berhasil. Silakan masuk.',
      data: result.rows[0],
    });
  } catch (error) {
    console.error('Register error:', error);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan pada server saat registrasi.',
      data: null,
    });
  }
};

exports.login = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({
      success: false,
      message: 'Email dan kata sandi wajib diisi.',
      data: null,
    });
  }

  try {
    const result = await pool.query(
      'SELECT * FROM users WHERE email = $1',
      [email.trim().toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Email atau kata sandi salah.',
        data: null,
      });
    }

    const user = result.rows[0];
    const isPasswordMatch = await bcrypt.compare(password, user.password_hash);

    if (!isPasswordMatch) {
      return res.status(401).json({
        success: false,
        message: 'Email atau kata sandi salah.',
        data: null,
      });
    }

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);

    await pool.query(
      'UPDATE users SET refresh_token = $1 WHERE id_user = $2',
      [refreshToken, user.id_user]
    );

    return res.status(200).json({
      success: true,
      message: 'Login berhasil.',
      data: {
        access_token: accessToken,
        refresh_token: refreshToken,
        user: {
          id_user: user.id_user,
          nama_lengkap: user.nama_lengkap,
          email: user.email,
          gamer_tag: user.gamer_tag,
          role: user.role,
        },
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan pada server saat login.',
      data: null,
    });
  }
};

exports.refresh = async (req, res) => {
  const { refresh_token } = req.body;

  if (!refresh_token) {
    return res.status(401).json({
      success: false,
      message: 'Refresh token tidak disertakan.',
      data: null,
    });
  }

  try {
    const decoded = jwt.verify(refresh_token, process.env.JWT_REFRESH_SECRET);
    const result = await pool.query(
      'SELECT * FROM users WHERE id_user = $1 AND refresh_token = $2',
      [decoded.id_user, refresh_token]
    );

    if (result.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Sesi refresh token tidak valid atau telah dicabut.',
        data: null,
      });
    }

    const user = result.rows[0];
    const newAccessToken = generateAccessToken(user);

    return res.status(200).json({
      success: true,
      message: 'Access token berhasil diperbarui.',
      data: {
        access_token: newAccessToken,
      },
    });
  } catch (error) {
    return res.status(403).json({
      success: false,
      message: 'Refresh token telah kedaluwarsa. Silakan login ulang.',
      data: null,
    });
  }
};

exports.logout = async (req, res) => {
  try {
    await pool.query(
      'UPDATE users SET refresh_token = NULL WHERE id_user = $1',
      [req.user.id_user]
    );

    return res.status(200).json({
      success: true,
      message: 'Logout berhasil. Sesi telah dicabut.',
      data: null,
    });
  } catch (error) {
    console.error('Logout error:', error);
    return res.status(500).json({
      success: false,
      message: 'Gagal melakukan logout.',
      data: null,
    });
  }
};