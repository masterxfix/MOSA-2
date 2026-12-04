INSERT INTO m2_entities VALUES(1,'asset','Test','active',NOW(),NOW());
INSERT INTO m2_assets VALUES(1,'equity','Test','NOK','active',NOW(),NOW());
INSERT INTO m2_sources VALUES(1,'fixture','market_data','Test',NULL,1,NOW(),NOW());
INSERT INTO m2_files VALUES(1,1,1,'fixture','fixture',NULL,1,UNHEX(SHA2('file',256)),NOW(),NOW());
INSERT INTO m2_provider_fetches(fetch_key,source_id,asset_id,file_id,payload_sha256,payload_bytes,content_type,observed_at,http_status,parse_status,created_at)
VALUES(UNHEX(SHA2('fetch',256)),1,1,1,UNHEX(SHA2('payload',256)),1,'application/json',NOW(),200,'unparsed',NOW());
CREATE TEMPORARY TABLE digits(n INT PRIMARY KEY);
INSERT INTO digits VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9);
CREATE TEMPORARY TABLE sequence_numbers(n INT PRIMARY KEY);
INSERT INTO sequence_numbers WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<999)
SELECT seq.n*10 + digits.n FROM seq CROSS JOIN digits;
SET @start=NOW(6);
INSERT INTO m2_market_trades(asset_id,fetch_id,source_id,event_key,venue,event_kind,market_at,currency,price,quantity)
SELECT 1,1,1,UNHEX(SHA2(n,256)),'XOSL','execution',TIMESTAMPADD(SECOND,n,'2026-01-01'),'NOK',1.96,100
FROM sequence_numbers;
SELECT COUNT(*) AS trades,TIMESTAMPDIFF(MICROSECOND,@start,NOW(6))/1000 AS insert_and_commit_ms FROM m2_market_trades;
ANALYZE TABLE m2_market_trades;
EXPLAIN ANALYZE SELECT price,quantity FROM m2_market_trades WHERE asset_id=1 AND venue='XOSL'
ORDER BY market_at DESC,submicro_ns DESC,id DESC LIMIT 50;
