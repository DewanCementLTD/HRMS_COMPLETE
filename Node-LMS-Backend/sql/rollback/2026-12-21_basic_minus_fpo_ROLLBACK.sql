-- Restores BASIC = GROSS / 1.55 (trigger + stored values).
CREATE OR REPLACE TRIGGER trg_hr_emp_master_biu
BEFORE INSERT OR UPDATE OF gross
ON hr_emp_master
FOR EACH ROW
DECLARE
    v_amt NUMBER := 0;
BEGIN
    -- only when insert or gross change
    IF INSERTING OR (UPDATING AND NVL(:OLD.gross,0) <> NVL(:NEW.gross,0)) THEN
        :NEW.basic := (NVL(:NEW.gross,0) - v_amt) / 1.55;
    END IF;
END;
/

UPDATE hr_emp_master SET basic = NVL(gross,0) / 1.55 WHERE gross IS NOT NULL;
COMMIT;
