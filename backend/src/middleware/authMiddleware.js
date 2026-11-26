const jwt = require('jsonwebtoken');

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.split(' ')[1]
    : null;

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Access token tidak ditemukan.',
      data: null,
    });
  }

  jwt.verify(token, process.env.JWT_ACCESS_SECRET, (err, decoded) => {
    if (err) {
      return res.status(401).json({
        success: false,
        message: 'Access token tidak valid atau kedaluwarsa.',
        data: null,
      });
    }
    req.user = decoded; // { id_user, email, gamer_tag, role }
    next();
  });
};

const authorizeRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak. Peran Anda tidak memiliki izin untuk operasi ini.',
        data: null,
      });
    }
    next();
  };
};

module.exports = { authenticateToken, authorizeRole };