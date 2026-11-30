import { supabase } from '../supabaseClient.js';
import { supabaseStorage } from './supabaseStorage';
import {
  ExamStudyPlan,
  MockTestAttempt,
  PredictedPaper,
  SavedExamPrediction,
  UploadedStudyMaterial,
} from '../types/predictor';

export interface PredictorVaultState {
  predictions: SavedExamPrediction[];
  predictedPapers: PredictedPaper[];
  studyPlans: ExamStudyPlan[];
  mockAttempts: MockTestAttempt[];
  materials: UploadedStudyMaterial[];
  cloudSynced: boolean;
  cloudSchemaNotice?: string;
}

const LOCAL_PREFIX = 'studify_predictor_vault_v1';

function getLocalStorageKey(userId?: string | null): string {
  return userId ? `${LOCAL_PREFIX}_user_${userId}` : `${LOCAL_PREFIX}_guest`;
}

function readLocalVault(userId?: string | null): Omit<PredictorVaultState, 'cloudSynced' | 'cloudSchemaNotice'> {
  try {
    const raw = localStorage.getItem(getLocalStorageKey(userId));
    if (!raw) {
      return { predictions: [], predictedPapers: [], studyPlans: [], mockAttempts: [], materials: [] };
    }
    const parsed = JSON.parse(raw);
    return {
      predictions: Array.isArray(parsed.predictions) ? parsed.predictions : [],
      predictedPapers: Array.isArray(parsed.predictedPapers) ? parsed.predictedPapers : [],
      studyPlans: Array.isArray(parsed.studyPlans) ? parsed.studyPlans : [],
      mockAttempts: Array.isArray(parsed.mockAttempts) ? parsed.mockAttempts : [],
      materials: Array.isArray(parsed.materials) ? parsed.materials : [],
    };
  } catch {
    return { predictions: [], predictedPapers: [], studyPlans: [], mockAttempts: [], materials: [] };
  }
}

function writeLocalVault(
  userId: string | null | undefined,
  data: Omit<PredictorVaultState, 'cloudSynced' | 'cloudSchemaNotice'>
) {
  try {
    localStorage.setItem(getLocalStorageKey(userId), JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

function isMissingTableError(error: unknown): boolean {
  const err = error as { code?: string; message?: string };
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

export const predictorPersistenceService = {
  async loadVault(userId?: string | null): Promise<PredictorVaultState> {
    const localData = readLocalVault(userId);
    if (!userId) {
      return {
        ...localData,
        cloudSynced: false,
      };
    }

    try {
      const [predRes, paperRes, planRes, mockRes, matRes] = await Promise.all([
        supabase
          .from('exam_predictions')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
        supabase
          .from('predicted_papers')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
        supabase
          .from('exam_study_plans')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
        supabase
          .from('mock_test_attempts')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
        supabase
          .from('predictor_materials')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
      ]);

      const firstError =
        predRes.error || paperRes.error || planRes.error || mockRes.error || matRes.error;
      if (firstError) {
        if (isMissingTableError(firstError)) {
          return {
            ...localData,
            cloudSynced: false,
            cloudSchemaNotice:
              'Exam Predictor cloud tables are awaiting database migration execution. Data is currently saved locally for your account.',
          };
        }
        throw firstError;
      }

      const predictions: SavedExamPrediction[] = (predRes.data || []).map((r: any) => ({
        id: r.id,
        title: r.title,
        config: r.config,
        analysis: r.analysis,
        predictions: r.predictions,
        sourcePaperIds: r.source_paper_ids || [],
        uploadedMaterialIds: r.uploaded_material_ids || [],
        completedTopics: Array.isArray(r.config?._completedTopics) ? r.config._completedTopics : [],
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const predictedPapers: PredictedPaper[] = (paperRes.data || []).map((r: any) => ({
        id: r.id,
        predictionId: r.prediction_id || undefined,
        title: r.title,
        config: r.config,
        generalInstructions: r.config?.generalInstructions || [
          'All questions are compulsory unless internal choices are specified.',
          'AI Practice Prediction Paper generated from historical PYQ pattern insights.',
        ],
        sections: r.sections || [],
        answerKey: r.answer_key || [],
        totalMarks: r.total_marks || 80,
        durationMinutes: r.duration_minutes || 180,
        disclaimer: r.disclaimer,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const studyPlans: ExamStudyPlan[] = (planRes.data || []).map((r: any) => ({
        id: r.id,
        predictionId: r.prediction_id || undefined,
        title: r.title,
        examDate: r.exam_date || '',
        subject: r.subject,
        strategySummary: r.tasks?.strategySummary || '',
        tasks: Array.isArray(r.tasks) ? r.tasks : r.tasks?.items || [],
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const mockAttempts: MockTestAttempt[] = (mockRes.data || []).map((r: any) => ({
        id: r.id,
        predictedPaperId: r.predicted_paper_id || undefined,
        subject: r.subject,
        config: r.config,
        questions: r.questions || [],
        answers: r.answers || {},
        score: Number(r.score) || 0,
        maxScore: Number(r.max_score) || 0,
        evaluation: r.evaluation,
        durationSeconds: Number(r.duration_seconds) || 0,
        completedAt: r.completed_at,
        createdAt: r.created_at,
      }));

      const materials: UploadedStudyMaterial[] = (matRes.data || []).map((r: any) => ({
        id: r.id,
        fileName: r.file_name,
        materialType: r.material_type || 'study_material',
        mimeType: r.mime_type,
        fileSizeBytes: Number(r.file_size_bytes) || 0,
        storagePath: r.storage_path || undefined,
        extractedText: r.extracted_text || '',
        summary: r.summary || '',
        topicsDetected: r.topics_detected || [],
        questionCountEstimate: 0,
        extractionStatus: r.extraction_status || 'extracted',
        extractionError: r.extraction_error || undefined,
        included: true,
        createdAt: r.created_at,
      }));

      writeLocalVault(userId, { predictions, predictedPapers, studyPlans, mockAttempts, materials });
      return {
        predictions,
        predictedPapers,
        studyPlans,
        mockAttempts,
        materials,
        cloudSynced: true,
      };
    } catch {
      return {
        ...localData,
        cloudSynced: false,
      };
    }
  },

  async savePrediction(userId: string | null | undefined, item: SavedExamPrediction): Promise<{ cloudSaved: boolean }> {
    const local = readLocalVault(userId);
    const updated = [item, ...local.predictions.filter((p) => p.id !== item.id)];
    writeLocalVault(userId, { ...local, predictions: updated });

    if (!userId) return { cloudSaved: false };
    const { error } = await supabase.from('exam_predictions').upsert({
      id: item.id,
      user_id: userId,
      title: item.title,
      config: { ...item.config, _completedTopics: item.completedTopics || [] },
      analysis: item.analysis,
      predictions: item.predictions,
      source_paper_ids: item.sourcePaperIds,
      uploaded_material_ids: item.uploadedMaterialIds,
      created_at: item.createdAt,
      updated_at: item.updatedAt,
    });
    return { cloudSaved: !error };
  },

  async deletePrediction(userId: string | null | undefined, id: string): Promise<void> {
    const local = readLocalVault(userId);
    writeLocalVault(userId, {
      ...local,
      predictions: local.predictions.filter((p) => p.id !== id),
    });
    if (userId) {
      await supabase.from('exam_predictions').delete().eq('id', id).eq('user_id', userId);
    }
  },

  async savePredictedPaper(userId: string | null | undefined, paper: PredictedPaper): Promise<{ cloudSaved: boolean }> {
    const local = readLocalVault(userId);
    const updated = [paper, ...local.predictedPapers.filter((p) => p.id !== paper.id)];
    writeLocalVault(userId, { ...local, predictedPapers: updated });

    if (!userId) return { cloudSaved: false };
    const { error } = await supabase.from('predicted_papers').upsert({
      id: paper.id,
      user_id: userId,
      prediction_id: paper.predictionId || null,
      title: paper.title,
      config: { ...paper.config, generalInstructions: paper.generalInstructions },
      sections: paper.sections,
      answer_key: paper.answerKey,
      total_marks: paper.totalMarks,
      duration_minutes: paper.durationMinutes,
      disclaimer: paper.disclaimer,
      created_at: paper.createdAt,
      updated_at: paper.updatedAt,
    });
    return { cloudSaved: !error };
  },

  async deletePredictedPaper(userId: string | null | undefined, id: string): Promise<void> {
    const local = readLocalVault(userId);
    writeLocalVault(userId, {
      ...local,
      predictedPapers: local.predictedPapers.filter((p) => p.id !== id),
    });
    if (userId) {
      await supabase.from('predicted_papers').delete().eq('id', id).eq('user_id', userId);
    }
  },

  async saveStudyPlan(userId: string | null | undefined, plan: ExamStudyPlan): Promise<{ cloudSaved: boolean }> {
    const local = readLocalVault(userId);
    const updated = [plan, ...local.studyPlans.filter((p) => p.id !== plan.id)];
    writeLocalVault(userId, { ...local, studyPlans: updated });

    if (!userId) return { cloudSaved: false };
    const { error } = await supabase.from('exam_study_plans').upsert({
      id: plan.id,
      user_id: userId,
      prediction_id: plan.predictionId || null,
      title: plan.title,
      exam_date: plan.examDate,
      subject: plan.subject,
      tasks: plan.tasks,
      created_at: plan.createdAt,
      updated_at: plan.updatedAt,
    });
    return { cloudSaved: !error };
  },

  async deleteStudyPlan(userId: string | null | undefined, id: string): Promise<void> {
    const local = readLocalVault(userId);
    writeLocalVault(userId, {
      ...local,
      studyPlans: local.studyPlans.filter((p) => p.id !== id),
    });
    if (userId) {
      await supabase.from('exam_study_plans').delete().eq('id', id).eq('user_id', userId);
    }
  },

  async saveMockAttempt(userId: string | null | undefined, attempt: MockTestAttempt): Promise<{ cloudSaved: boolean }> {
    const local = readLocalVault(userId);
    const updated = [attempt, ...local.mockAttempts.filter((m) => m.id !== attempt.id)];
    writeLocalVault(userId, { ...local, mockAttempts: updated });

    if (!userId) return { cloudSaved: false };
    const { error } = await supabase.from('mock_test_attempts').upsert({
      id: attempt.id,
      user_id: userId,
      predicted_paper_id: attempt.predictedPaperId || null,
      subject: attempt.subject,
      config: attempt.config,
      questions: attempt.questions,
      answers: attempt.answers,
      score: attempt.score,
      max_score: attempt.maxScore,
      evaluation: attempt.evaluation,
      duration_seconds: attempt.durationSeconds,
      completed_at: attempt.completedAt,
      created_at: attempt.createdAt,
    });
    return { cloudSaved: !error };
  },

  async deleteMockAttempt(userId: string | null | undefined, id: string): Promise<void> {
    const local = readLocalVault(userId);
    writeLocalVault(userId, {
      ...local,
      mockAttempts: local.mockAttempts.filter((m) => m.id !== id),
    });
    if (userId) {
      await supabase.from('mock_test_attempts').delete().eq('id', id).eq('user_id', userId);
    }
  },

  async saveMaterial(
    userId: string | null | undefined,
    material: UploadedStudyMaterial,
    rawFile?: File
  ): Promise<UploadedStudyMaterial> {
    let storagePath = material.storagePath;

    if (userId && rawFile) {
      const uploadRes = await supabaseStorage.uploadAppFile({
        userId,
        featureName: 'exam_predictor',
        itemId: material.id,
        file: rawFile,
        fileName: rawFile.name,
        contentType: rawFile.type,
      });
      if (uploadRes.path) {
        storagePath = uploadRes.path;
      }
    }

    const enriched: UploadedStudyMaterial = {
      ...material,
      storagePath,
    };

    const local = readLocalVault(userId);
    const updated = [enriched, ...local.materials.filter((m) => m.id !== enriched.id)];
    writeLocalVault(userId, { ...local, materials: updated });

    if (userId) {
      await supabase.from('predictor_materials').upsert({
        id: enriched.id,
        user_id: userId,
        file_name: enriched.fileName,
        material_type: enriched.materialType,
        mime_type: enriched.mimeType,
        file_size_bytes: enriched.fileSizeBytes,
        storage_path: enriched.storagePath || null,
        extracted_text: enriched.extractedText,
        summary: enriched.summary,
        topics_detected: enriched.topicsDetected,
        extraction_status: enriched.extractionStatus,
        extraction_error: enriched.extractionError || null,
        created_at: enriched.createdAt,
      });
    }

    return enriched;
  },

  async deleteMaterial(userId: string | null | undefined, material: UploadedStudyMaterial): Promise<void> {
    const local = readLocalVault(userId);
    writeLocalVault(userId, {
      ...local,
      materials: local.materials.filter((m) => m.id !== material.id),
    });
    if (userId) {
      if (material.storagePath) {
        await supabaseStorage.deleteAppFile(material.storagePath);
      }
      await supabase.from('predictor_materials').delete().eq('id', material.id).eq('user_id', userId);
    }
  },
};
