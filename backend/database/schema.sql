-- Hapus tabel jika sudah ada (urutan memperhatikan Foreign Key)
DROP TABLE IF EXISTS user_wishlists CASCADE;
DROP TABLE IF EXISTS game_reviews CASCADE;
DROP TABLE IF EXISTS collection_games CASCADE;
DROP TABLE IF EXISTS curated_collections CASCADE;
DROP TABLE IF EXISTS users CASCADE;

-- 1. Tabel users
CREATE TABLE users (
    id_user SERIAL PRIMARY KEY,
    nama_lengkap VARCHAR(100) NOT NULL,
    email VARCHAR(120) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    gamer_tag VARCHAR(50) NOT NULL UNIQUE,
    role VARCHAR(10) NOT NULL DEFAULT 'USER' CHECK (role IN ('ADMIN', 'USER')),
    refresh_token TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. Tabel curated_collections
CREATE TABLE curated_collections (
    id_collection SERIAL PRIMARY KEY,
    title VARCHAR(150) NOT NULL,
    category_tag VARCHAR(50) NOT NULL,
    description TEXT NOT NULL,
    banner_url TEXT NULL,
    created_by INT NOT NULL REFERENCES users(id_user) ON DELETE CASCADE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. Tabel collection_games
CREATE TABLE collection_games (
    id_entry SERIAL PRIMARY KEY,
    collection_id INT NOT NULL REFERENCES curated_collections(id_collection) ON DELETE CASCADE,
    rawg_game_id INT NOT NULL,
    game_title VARCHAR(200) NOT NULL,
    cover_image TEXT NULL,
    curator_note TEXT NULL,
    UNIQUE (collection_id, rawg_game_id)
);

-- 4. Tabel game_reviews
CREATE TABLE game_reviews (
    id_review SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id_user) ON DELETE CASCADE,
    rawg_game_id INT NOT NULL,
    game_title VARCHAR(200) NOT NULL,
    rating_score NUMERIC(2,1) NOT NULL CHECK (rating_score >= 1.0 AND rating_score <= 5.0),
    play_status VARCHAR(15) NOT NULL CHECK (play_status IN ('PLAYING', 'COMPLETED', 'DROPPED')),
    review_text TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 5. Tabel user_wishlists
CREATE TABLE user_wishlists (
    id_wishlist SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id_user) ON DELETE CASCADE,
    rawg_game_id INT NOT NULL,
    game_title VARCHAR(200) NOT NULL,
    cover_image TEXT NULL,
    released_date VARCHAR(20) NULL,
    metacritic_score INT NULL,
    priority_level VARCHAR(10) NOT NULL DEFAULT 'MEDIUM' CHECK (priority_level IN ('HIGH', 'MEDIUM', 'LOW')),
    notes TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, rawg_game_id)
);