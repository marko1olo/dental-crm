-- 0350_fk_visit_diaries_and_revisions.sql
-- F43 / R22 FK-GAPS #3-#4 / R26 O1-O3: structural referential integrity for the
-- clinical diary chain (EMR, 25-year retention per 323-FZ / Order 834n & 785n).
--
-- Before this migration the only guard was application-level validation
-- (diaryUpsertHandler.ts); direct inserts, imports and migrations could create:
--   - visit_diaries rows pointing at a non-existent visit (visit_id NOT NULL, no FK);
--   - visit_diaries rows with a dangling patient_id (nullable, no FK);
--   - visit_diary_revisions rows orphaned from their diary (forensic hash chain
--     "proving" a record that no longer exists);
--   - tooth_state_history rows referencing a deleted visit.
--
-- Orphan policy (decided, reported via RAISE NOTICE, never silent):
--   1. visit_diaries.visit_id   -> no such visit:            DELETE (a diary without
--      a visit cannot be re-attached; EMR record without a clinical encounter is
--      direct-insert debris).
--   2. visit_diaries.patient_id -> dangling patient:         re-attach from the live
--      visit's patient_id when the visit exists; otherwise SET NULL (column is
--      nullable by design).
--   3. visit_diaries.patient_id -> valid but != visit's patient:
--      NOT touched, counted in NOTICE only (both values are valid; choosing
--      between them is a clinical decision, not DDL. diaryUpsertHandler.ts
--      prevents new mismatches).
--   4. visit_diary_revisions.diary_id -> no such diary:       DELETE (revision of a
--      non-existent diary is a dangling forensic claim).
--   5. tooth_state_history.visit_id -> no such visit:         SET NULL (column is
--      nullable by design: "the visit, if known"; tooth history outlives visits).
--
-- ON DELETE policy (verified against every visit/diary deletion path in the app):
--   visit_diaries.visit_id            -> visits.id            ON DELETE RESTRICT
--      (rollbackVisitsAndPatients.ts, trainingSandboxService.ts and the demo
--      seeder all delete diaries BEFORE visits; RESTRICT is the structural
--      EMR-integrity guarantee).
--   visit_diaries.patient_id          -> patients.id          ON DELETE RESTRICT
--      (a patient is deletable only after its visits; by then no diaries remain).
--   visit_diary_revisions.diary_id    -> visit_diaries.id     ON DELETE CASCADE
--      (the app deletes diaries without cleaning revisions; revisions of a
--      deleted diary are meaningless).
--   tooth_state_history.visit_id      -> visits.id            ON DELETE SET NULL
--      (no app path cleans tooth_state_history; tooth history must survive).
--
-- Covering indexes already exist (visit_diaries_visit_id_idx,
-- visit_diaries_patient_id_idx, visit_diary_revisions_diary_id_idx,
-- tooth_state_history_visit_id_idx) — no new indexes here (index wave: 0349).
--
-- Idempotent: guarded by IF NOT EXISTS-style duplicate_object exception handling,
-- safe to re-run on fresh and upgraded PG18 databases.

-- ── 1. Orphan cleanup: visit_diaries.visit_id → DELETE ─────────────────────────
DO $$
DECLARE
	v_removed integer;
BEGIN
	WITH orphans AS (
		SELECT d.id FROM visit_diaries d
		WHERE NOT EXISTS (SELECT 1 FROM visits v WHERE v.id = d.visit_id)
	), deleted AS (
		DELETE FROM visit_diaries WHERE id IN (SELECT id FROM orphans) RETURNING 1
	)
	SELECT count(*) INTO v_removed FROM deleted;
	RAISE NOTICE '[0350] visit_diaries: removed % orphan row(s) with non-existent visit_id', v_removed;
END;
--> statement-breakpoint

-- ── 2. Orphan cleanup: visit_diaries.patient_id → re-attach from visit, else NULL ─
DO $$
DECLARE
	v_reattached integer;
	v_nulled integer;
BEGIN
	-- 2a. Dangling patient_id, live visit: take the visit's patient.
	WITH fixable AS (
		SELECT d.id, v.patient_id AS correct_patient_id FROM visit_diaries d
		JOIN visits v ON v.id = d.visit_id
		WHERE d.patient_id IS NOT NULL
		  AND NOT EXISTS (SELECT 1 FROM patients p WHERE p.id = d.patient_id)
		  AND EXISTS (SELECT 1 FROM patients p2 WHERE p2.id = v.patient_id)
	), updated AS (
		UPDATE visit_diaries d SET patient_id = f.correct_patient_id
		FROM fixable f WHERE d.id = f.id RETURNING 1
	)
	SELECT count(*) INTO v_reattached FROM updated;

	-- 2b. Still dangling (no live visit or visit's patient also gone): SET NULL.
	WITH dangling AS (
		SELECT d.id FROM visit_diaries d
		WHERE d.patient_id IS NOT NULL
		  AND NOT EXISTS (SELECT 1 FROM patients p WHERE p.id = d.patient_id)
	), updated AS (
		UPDATE visit_diaries SET patient_id = NULL
		WHERE id IN (SELECT id FROM dangling) RETURNING 1
	)
	SELECT count(*) INTO v_nulled FROM updated;

	RAISE NOTICE '[0350] visit_diaries: re-attached % dangling patient_id(s) from live visit, set NULL on %',
		v_reattached, v_nulled;
END;
--> statement-breakpoint

-- ── 3. Mismatch report only: patient_id valid but differs from visit's patient ──
DO $$
DECLARE
	v_mismatch integer;
BEGIN
	SELECT count(*) INTO v_mismatch
	FROM visit_diaries d
	JOIN visits v ON v.id = d.visit_id
	WHERE d.patient_id IS NOT NULL AND d.patient_id <> v.patient_id;
	RAISE NOTICE '[0350] visit_diaries: % row(s) have a valid patient_id differing from the visit patient (reported, not modified)', v_mismatch;
END;
--> statement-breakpoint

-- ── 4. Orphan cleanup: visit_diary_revisions.diary_id → DELETE ──────────────────
DO $$
DECLARE
	v_removed integer;
BEGIN
	WITH orphans AS (
		SELECT r.id FROM visit_diary_revisions r
		WHERE NOT EXISTS (SELECT 1 FROM visit_diaries d WHERE d.id = r.diary_id)
	), deleted AS (
		DELETE FROM visit_diary_revisions WHERE id IN (SELECT id FROM orphans) RETURNING 1
	)
	SELECT count(*) INTO v_removed FROM deleted;
	RAISE NOTICE '[0350] visit_diary_revisions: removed % orphan row(s) with non-existent diary_id', v_removed;
END;
--> statement-breakpoint

-- ── 5. Orphan cleanup: tooth_state_history.visit_id → SET NULL ──────────────────
DO $$
DECLARE
	v_nulled integer;
BEGIN
	WITH dangling AS (
		SELECT t.id FROM tooth_state_history t
		WHERE t.visit_id IS NOT NULL
		  AND NOT EXISTS (SELECT 1 FROM visits v WHERE v.id = t.visit_id)
	), updated AS (
		UPDATE tooth_state_history SET visit_id = NULL
		WHERE id IN (SELECT id FROM dangling) RETURNING 1
	)
	SELECT count(*) INTO v_nulled FROM updated;
	RAISE NOTICE '[0350] tooth_state_history: set visit_id to NULL on % row(s) referencing non-existent visit', v_nulled;
END;
--> statement-breakpoint

-- ── 6. Foreign keys ──────────────────────────────────────────────────────────────
DO $$ BEGIN
	ALTER TABLE "visit_diaries" ADD CONSTRAINT "visit_diaries_visit_id_visits_id_fk"
		FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE RESTRICT;
EXCEPTION
	WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
	ALTER TABLE "visit_diaries" ADD CONSTRAINT "visit_diaries_patient_id_patients_id_fk"
		FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT;
EXCEPTION
	WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
	ALTER TABLE "visit_diary_revisions" ADD CONSTRAINT "visit_diary_revisions_diary_id_visit_diaries_id_fk"
		FOREIGN KEY (diary_id) REFERENCES visit_diaries(id) ON DELETE CASCADE;
EXCEPTION
	WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
	ALTER TABLE "tooth_state_history" ADD CONSTRAINT "tooth_state_history_visit_id_visits_id_fk"
		FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION
	WHEN duplicate_object THEN null;
END $$;
