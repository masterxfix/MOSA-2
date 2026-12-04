-- Additive MySQL 8 storage for original provider observations. All clocks UTC.
-- Writer constructs event_key from source, venue and stable message/revision identity.
-- Without a provider event ID use immutable publication identity and row position.
-- Replays must compare payloads on key conflicts. Never deduplicate on price/time.
CREATE TABLE m2_market_trades (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    asset_id BIGINT UNSIGNED NOT NULL,
    fetch_id BIGINT UNSIGNED NOT NULL,
    source_id BIGINT UNSIGNED NOT NULL,
    event_key BINARY(32) NOT NULL,
    venue CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    trade_ref VARCHAR(128) COLLATE utf8mb4_0900_bin NULL,
    original_ref VARCHAR(128) COLLATE utf8mb4_0900_bin NULL,
    event_kind ENUM('execution','correction','cancel') NOT NULL,
    market_at DATETIME(6) NOT NULL,
    submicro_ns SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    published_at DATETIME(6) NULL,
    currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    price DECIMAL(32,12) NULL,
    quantity DECIMAL(32,8) NULL,
    UNIQUE KEY uq_trade_event (source_id,event_key),
    KEY ix_trade_history (asset_id,venue,market_at,submicro_ns,id),
    FOREIGN KEY (asset_id) REFERENCES m2_assets(entity_id),
    FOREIGN KEY (fetch_id,source_id) REFERENCES m2_provider_fetches(id,source_id),
    CHECK (submicro_ns < 1000),
    CHECK (event_kind = 'cancel' OR (price IS NOT NULL AND price > 0 AND quantity IS NOT NULL AND quantity > 0)),
    CHECK (event_kind = 'execution' OR original_ref IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE m2_market_quote_levels (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    asset_id BIGINT UNSIGNED NOT NULL,
    source_id BIGINT UNSIGNED NOT NULL,
    fetch_id BIGINT UNSIGNED NOT NULL,
    event_key BINARY(32) NOT NULL,
    venue CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    market_at DATETIME(6) NOT NULL,
    submicro_ns SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    side ENUM('bid','ask') NOT NULL,
    level_no SMALLINT UNSIGNED NOT NULL,
    currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    price DECIMAL(32,12) NULL,
    quantity DECIMAL(32,8) NULL,
    is_empty BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE KEY uq_quote_event (source_id,event_key,side,level_no),
    KEY ix_quote_history (asset_id,venue,side,market_at,submicro_ns,id),
    FOREIGN KEY (asset_id) REFERENCES m2_assets(entity_id),
    FOREIGN KEY (fetch_id,source_id) REFERENCES m2_provider_fetches(id,source_id),
    CHECK (level_no > 0 AND submicro_ns < 1000),
    CHECK ((is_empty=1 AND price IS NULL AND quantity IS NULL) OR
           (is_empty=0 AND price IS NOT NULL AND price > 0 AND (quantity IS NULL OR quantity >= 0)))
) ENGINE=InnoDB;

CREATE TABLE m2_market_listings (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    asset_id BIGINT UNSIGNED NOT NULL,
    source_id BIGINT UNSIGNED NOT NULL,
    fetch_id BIGINT UNSIGNED NOT NULL,
    listing_figi CHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    composite_figi CHAR(12) CHARACTER SET ascii COLLATE ascii_bin NULL,
    share_class_figi CHAR(12) CHARACTER SET ascii COLLATE ascii_bin NULL,
    exchange_code VARCHAR(32) COLLATE utf8mb4_0900_bin NULL,
    ticker VARCHAR(64) COLLATE utf8mb4_0900_bin NULL,
    UNIQUE KEY uq_listing (source_id,listing_figi),
    KEY ix_asset_listing (asset_id,id),
    FOREIGN KEY (asset_id) REFERENCES m2_assets(entity_id),
    FOREIGN KEY (fetch_id,source_id) REFERENCES m2_provider_fetches(id,source_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE m2_market_fx_rates (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    source_id BIGINT UNSIGNED NOT NULL,
    fetch_id BIGINT UNSIGNED NOT NULL,
    event_key BINARY(32) NOT NULL,
    base_currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    quote_currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    rate_type VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    market_at DATETIME(6) NOT NULL,
    rate DECIMAL(32,14) NOT NULL,
    UNIQUE KEY uq_fx_event (source_id,event_key),
    KEY ix_fx_asof (base_currency,quote_currency,rate_type,source_id,market_at,id),
    FOREIGN KEY (fetch_id,source_id) REFERENCES m2_provider_fetches(id,source_id),
    CHECK (base_currency <> quote_currency AND rate > 0)
) ENGINE=InnoDB;
