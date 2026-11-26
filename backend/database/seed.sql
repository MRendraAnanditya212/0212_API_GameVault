INSERT INTO users (nama_lengkap, email, password_hash, gamer_tag, role)
VALUES
(
    'Admin Kurator GameVault',
    'admin@gamevault.id',
    '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy',
    'VaultCurator_ID',
    'ADMIN'
),
(
    'Muhammad Rendra Ananditya',
    'rendra@gamevault.id',
    '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy',
    'RendraGV212',
    'USER'
);

INSERT INTO curated_collections (title, category_tag, description, banner_url, created_by)
VALUES (
    'Best Open-World RPGs of All Time',
    'RPG',
    'Koleksi pilihan game RPG dunia terbuka dengan eksplorasi mendalam dan cerita terbaik.',
    'https://media.rawg.io/media/games/618/618c2031a07bbff6b4f611f10b6bcdbc.jpg',
    1
);