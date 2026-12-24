-- Rollback of 2026-12-24_market_data.sql (YDC only).
-- WARNING: deletes every market visit and list entry. Back up first if any
-- real visits were submitted. Set MARKET_DATA_ENABLED=false (or remove it)
-- in .env.ydc and restart the API before running this.
-- Shop photo files on disk (EMP_DOCS/MARKET_PHOTOS) are not removed.

DROP TABLE MD_VISIT_BRAND PURGE;
DROP TABLE MD_VISIT_REASON PURGE;
DROP TABLE MD_VISIT_SHOP PURGE;
DROP TABLE MD_VISIT PURGE;
DROP TABLE MD_RETAILER PURGE;
DROP TABLE MD_MARKET PURGE;
DROP TABLE MD_FEEDBACK_REASON PURGE;
DROP TABLE MD_BRAND PURGE;
DROP TABLE MD_PRODUCT PURGE;
