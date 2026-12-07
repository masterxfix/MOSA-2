CREATE TABLE m2_market_session_volumes (
    asset_id BIGINT UNSIGNED NOT NULL,
    venue CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    session_date DATE NOT NULL,
    source_id BIGINT UNSIGNED NOT NULL,
    pieces BIGINT UNSIGNED NOT NULL,
    basis ENUM('session_snapshot','executions') NOT NULL,
    coverage ENUM('partial','complete') NOT NULL,
    market_at DATETIME(6) NOT NULL,
    observed_at DATETIME(6) NOT NULL,
    PRIMARY KEY (asset_id, session_date, venue),
    KEY ix_session_volumes_source (source_id),
    CONSTRAINT fk_session_volumes_asset FOREIGN KEY (asset_id)
        REFERENCES m2_assets (entity_id) ON DELETE RESTRICT,
    CONSTRAINT fk_session_volumes_source FOREIGN KEY (source_id)
        REFERENCES m2_sources (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
