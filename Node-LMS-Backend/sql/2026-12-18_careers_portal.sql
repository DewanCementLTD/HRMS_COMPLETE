-- ============================================================
-- External careers portal (public "Apply Now" → HRMS recruitment)
-- ------------------------------------------------------------
-- Additive only: three NEW tables + one unique index. No existing
-- recruitment table or column is altered, so the current recruitment
-- screens and queries keep working on a schema where this has not run.
--
-- Run once per tenant schema (HRMS, HRMS_YDC, ...).
-- Rollback: rollback/2026-12-18_careers_portal_ROLLBACK.sql
-- ============================================================

-- Per-company portal settings. SLUG is the public company identifier used
-- in apply links (?company=<slug>); the numeric COMPC never has to be
-- trusted from the browser.
CREATE TABLE RECRUITMENT_PORTAL_CONFIG (
    COMPC         NUMBER        PRIMARY KEY,
    SLUG          VARCHAR2(60)  NOT NULL,
    ENABLED       VARCHAR2(1)   DEFAULT 'N' NOT NULL,
    DISPLAY_NAME  VARCHAR2(200),
    CAREERS_URL   VARCHAR2(400),
    PORTAL_URL    VARCHAR2(400),
    SOURCE_LABEL  VARCHAR2(100),
    UPDATED_BY    VARCHAR2(50),
    UPDATED_AT    DATE          DEFAULT SYSDATE,
    CONSTRAINT RECRUITMENT_PORTAL_SLUG_UQ UNIQUE (SLUG),
    CONSTRAINT RECRUITMENT_PORTAL_EN_CK CHECK (ENABLED IN ('Y', 'N'))
);

-- A job is shown on the careers portal only while it has a row here AND
-- RECRUITMENT_JOBS.STATUS = 'OPEN' AND its company's portal is enabled.
CREATE TABLE RECRUITMENT_PORTAL_JOBS (
    JOB_ID        NUMBER        PRIMARY KEY,
    PUBLISHED_BY  VARCHAR2(50),
    PUBLISHED_AT  DATE          DEFAULT SYSDATE
);

-- The full Pre-Employment Application Form submitted with a portal
-- application (JSON). Core fields also go to the normal candidate tables.
CREATE TABLE RECRUITMENT_APP_FORMS (
    APP_ID        NUMBER        PRIMARY KEY,
    FORM_DATA     CLOB,
    PHOTO_PATH    VARCHAR2(1000),
    SUBMITTED_IP  VARCHAR2(64),
    CREATED_AT    DATE          DEFAULT SYSDATE
);

-- One application per candidate per job, enforced by the database (guards
-- concurrent/double submits). Legacy rows without CANDIDATE_ID are exempt.
CREATE UNIQUE INDEX RECRUITMENT_APPS_CAND_JOB_UX ON RECRUITMENT_APPLICATIONS (
    CASE WHEN CANDIDATE_ID IS NOT NULL THEN CANDIDATE_ID END,
    CASE WHEN CANDIDATE_ID IS NOT NULL THEN JOB_ID END
);
