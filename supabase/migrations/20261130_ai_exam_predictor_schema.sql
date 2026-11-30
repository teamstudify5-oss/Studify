-- ============================================================================
-- STUDIFY AI EXAM PREDICTOR SCHEMA & PRIVATE MATERIAL STORAGE MIGRATION
-- Filename: 20261130_ai_exam_predictor_schema.sql
--
-- Non-Destructive & Idempotent:
--   1. Creates user-scoped tables with strict auth.uid() RLS policies:
--      - public.exam_predictions
--      - public.predicted_papers
--      - public.exam_study_plans
--      - public.mock_test_attempts
--      - public.predictor_materials
--   2. Expands 'app-files' bucket allowed_mime_types to support DOCX/TXT/MD
--      personal study uploads alongside PDFs and images under owner-only RLS.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. EXAM PREDICTIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.exam_predictions (
    id text PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL,
    config jsonb NOT NULL DEFAULT '{}'::jsonb,
    analysis jsonb NOT NULL DEFAULT '{}'::jsonb,
    predictions jsonb NOT NULL DEFAULT '{}'::jsonb,
    source_paper_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
    uploaded_material_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_exam_predictions_user_created
    ON public.exam_predictions (user_id, created_at DESC);

ALTER TABLE public.exam_predictions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Exam Predictions Owner Select" ON public.exam_predictions;
DROP POLICY IF EXISTS "Exam Predictions Owner Insert" ON public.exam_predictions;
DROP POLICY IF EXISTS "Exam Predictions Owner Update" ON public.exam_predictions;
DROP POLICY IF EXISTS "Exam Predictions Owner Delete" ON public.exam_predictions;

CREATE POLICY "Exam Predictions Owner Select"
ON public.exam_predictions
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Exam Predictions Owner Insert"
ON public.exam_predictions
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Exam Predictions Owner Update"
ON public.exam_predictions
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Exam Predictions Owner Delete"
ON public.exam_predictions
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- ----------------------------------------------------------------------------
-- 2. PREDICTED QUESTION PAPERS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.predicted_papers (
    id text PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    prediction_id text REFERENCES public.exam_predictions(id) ON DELETE SET NULL,
    title text NOT NULL,
    config jsonb NOT NULL DEFAULT '{}'::jsonb,
    sections jsonb NOT NULL DEFAULT '[]'::jsonb,
    answer_key jsonb NOT NULL DEFAULT '[]'::jsonb,
    total_marks integer NOT NULL DEFAULT 80,
    duration_minutes integer NOT NULL DEFAULT 180,
    disclaimer text NOT NULL DEFAULT 'AI Practice Prediction based on historical PYQ patterns. Not an official exam paper or guarantee.',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_predicted_papers_user_created
    ON public.predicted_papers (user_id, created_at DESC);

ALTER TABLE public.predicted_papers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Predicted Papers Owner Select" ON public.predicted_papers;
DROP POLICY IF EXISTS "Predicted Papers Owner Insert" ON public.predicted_papers;
DROP POLICY IF EXISTS "Predicted Papers Owner Update" ON public.predicted_papers;
DROP POLICY IF EXISTS "Predicted Papers Owner Delete" ON public.predicted_papers;

CREATE POLICY "Predicted Papers Owner Select"
ON public.predicted_papers
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Predicted Papers Owner Insert"
ON public.predicted_papers
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Predicted Papers Owner Update"
ON public.predicted_papers
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Predicted Papers Owner Delete"
ON public.predicted_papers
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- ----------------------------------------------------------------------------
-- 3. EXAM STUDY PLANS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.exam_study_plans (
    id text PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    prediction_id text REFERENCES public.exam_predictions(id) ON DELETE SET NULL,
    title text NOT NULL,
    exam_date text,
    subject text NOT NULL,
    tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_exam_study_plans_user_created
    ON public.exam_study_plans (user_id, created_at DESC);

ALTER TABLE public.exam_study_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Study Plans Owner Select" ON public.exam_study_plans;
DROP POLICY IF EXISTS "Study Plans Owner Insert" ON public.exam_study_plans;
DROP POLICY IF EXISTS "Study Plans Owner Update" ON public.exam_study_plans;
DROP POLICY IF EXISTS "Study Plans Owner Delete" ON public.exam_study_plans;

CREATE POLICY "Study Plans Owner Select"
ON public.exam_study_plans
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Study Plans Owner Insert"
ON public.exam_study_plans
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Study Plans Owner Update"
ON public.exam_study_plans
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Study Plans Owner Delete"
ON public.exam_study_plans
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- ----------------------------------------------------------------------------
-- 4. MOCK TEST ATTEMPTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mock_test_attempts (
    id text PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    predicted_paper_id text REFERENCES public.predicted_papers(id) ON DELETE SET NULL,
    subject text NOT NULL,
    config jsonb NOT NULL DEFAULT '{}'::jsonb,
    questions jsonb NOT NULL DEFAULT '[]'::jsonb,
    answers jsonb NOT NULL DEFAULT '{}'::jsonb,
    score numeric NOT NULL DEFAULT 0,
    max_score integer NOT NULL DEFAULT 0,
    evaluation jsonb NOT NULL DEFAULT '{}'::jsonb,
    duration_seconds integer NOT NULL DEFAULT 0,
    completed_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mock_test_attempts_user_created
    ON public.mock_test_attempts (user_id, created_at DESC);

ALTER TABLE public.mock_test_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Mock Test Owner Select" ON public.mock_test_attempts;
DROP POLICY IF EXISTS "Mock Test Owner Insert" ON public.mock_test_attempts;
DROP POLICY IF EXISTS "Mock Test Owner Update" ON public.mock_test_attempts;
DROP POLICY IF EXISTS "Mock Test Owner Delete" ON public.mock_test_attempts;

CREATE POLICY "Mock Test Owner Select"
ON public.mock_test_attempts
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Mock Test Owner Insert"
ON public.mock_test_attempts
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Mock Test Owner Update"
ON public.mock_test_attempts
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Mock Test Owner Delete"
ON public.mock_test_attempts
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- ----------------------------------------------------------------------------
-- 5. PREDICTOR USER MATERIALS (SYLLABUS, PERSONAL PYQs, NOTES)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.predictor_materials (
    id text PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    file_name text NOT NULL,
    material_type text NOT NULL DEFAULT 'study_material',
    mime_type text NOT NULL,
    file_size_bytes bigint NOT NULL DEFAULT 0,
    storage_path text,
    extracted_text text NOT NULL DEFAULT '',
    summary text DEFAULT '',
    topics_detected jsonb NOT NULL DEFAULT '[]'::jsonb,
    extraction_status text NOT NULL DEFAULT 'extracted',
    extraction_error text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_predictor_materials_user_created
    ON public.predictor_materials (user_id, created_at DESC);

ALTER TABLE public.predictor_materials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Predictor Materials Owner Select" ON public.predictor_materials;
DROP POLICY IF EXISTS "Predictor Materials Owner Insert" ON public.predictor_materials;
DROP POLICY IF EXISTS "Predictor Materials Owner Update" ON public.predictor_materials;
DROP POLICY IF EXISTS "Predictor Materials Owner Delete" ON public.predictor_materials;

CREATE POLICY "Predictor Materials Owner Select"
ON public.predictor_materials
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Predictor Materials Owner Insert"
ON public.predictor_materials
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Predictor Materials Owner Update"
ON public.predictor_materials
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Predictor Materials Owner Delete"
ON public.predictor_materials
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

-- ----------------------------------------------------------------------------
-- 6. EXPAND PRIVATE 'app-files' ALLOWED MIME TYPES FOR DOCX / TXT / MD
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'app-files',
    'app-files',
    false,
    26214400,
    ARRAY[
        'application/pdf',
        'image/png',
        'image/jpeg',
        'image/jpg',
        'image/webp',
        'image/gif',
        'image/svg+xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/msword',
        'text/plain',
        'text/markdown'
    ]
)
ON CONFLICT (id) DO UPDATE
SET
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

COMMIT;
