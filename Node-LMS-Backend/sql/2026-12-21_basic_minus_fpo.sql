-- ============================================================
-- HR_EMP_MASTER.BASIC = (GROSS - designation FPO) / 1.55
-- ------------------------------------------------------------
-- Was GROSS / 1.55 (v_amt was hard-coded 0). FPO = HR_DESG.FPO_AMOUNT for
-- the employee's DESG_CD in the same company (UNIT_ID = COMPC), the same
-- lookup the salary process uses for PF.
-- Also recalculates when the designation changes (its FPO may differ).
--
-- Pay is NOT changed: TRG_HR_EMP_MASTER_AIU builds HR_EMP_ALLOW
-- (basic / house rent / utility) with its own GROSS / 1.55 and is untouched.
--
-- Run once per tenant schema. Rollback: rollback/2026-12-21_basic_minus_fpo_ROLLBACK.sql
-- ============================================================
CREATE OR REPLACE TRIGGER trg_hr_emp_master_biu
BEFORE INSERT OR UPDATE OF gross, desg_cd
ON hr_emp_master
FOR EACH ROW
DECLARE
    v_amt NUMBER := 0;
BEGIN
    IF INSERTING
       OR (UPDATING AND (NVL(:OLD.gross,0) <> NVL(:NEW.gross,0)
                         OR NVL(TO_CHAR(:OLD.desg_cd),'~') <> NVL(TO_CHAR(:NEW.desg_cd),'~')))
    THEN
        BEGIN
            SELECT NVL(MAX(fpo_amount), 0) INTO v_amt
              FROM hr_desg
             WHERE desg_cd = :NEW.desg_cd
               AND compc   = :NEW.unit_id;
        EXCEPTION
            WHEN OTHERS THEN v_amt := 0;
        END;

        :NEW.basic := GREATEST(NVL(:NEW.gross,0) - v_amt, 0) / 1.55;
    END IF;
END;
/

-- Existing employees: bring the stored BASIC in line once. Updating BASIC
-- alone fires neither trigger (both watch GROSS / DESG_CD), so allowances
-- and HR_EMP_MASTER_SAL are not touched.
UPDATE hr_emp_master e
   SET e.basic = GREATEST(NVL(e.gross,0) - NVL((SELECT MAX(d.fpo_amount) FROM hr_desg d
                                                WHERE d.desg_cd = e.desg_cd AND d.compc = e.unit_id), 0), 0) / 1.55
 WHERE e.gross IS NOT NULL;
COMMIT;
