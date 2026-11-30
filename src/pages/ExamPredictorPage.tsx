import React, { Suspense, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileText,
  GraduationCap,
  History,
  Layers,
  Loader2,
  MessageSquare,
  Play,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import { Paper } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  ExamPredictionConfig,
  ExamStudyPlan,
  MaterialCategory,
  MockTestAttempt,
  PredictedPaper,
  SavedExamPrediction,
  UploadedStudyMaterial,
} from '../types/predictor';
import {
  buildPredictionFingerprint,
  computeHistoricalAnalytics,
  computeLibraryOverviewStats,
  filterMatchingLibraryPapers,
  gatherPyqEvidence,
  getCachedPredictionPayload,
  setCachedPredictionPayload,
} from '../services/pyqAnalysisService';
import {
  predictorPersistenceService,
  PredictorVaultState,
} from '../services/predictorPersistenceService';
import { PredictorSetupPanel } from '../components/predictor/PredictorSetupPanel';
import { ConfirmDialog } from '../components/ConfirmDialog';

const PredictionsAndChaptersView = React.lazy(() =>
  import('../components/predictor/PredictionsAndChaptersView').then((m) => ({
    default: m.PredictionsAndChaptersView,
  }))
);
const PredictorAnalyticsView = React.lazy(() =>
  import('../components/predictor/PredictorAnalyticsView').then((m) => ({
    default: m.PredictorAnalyticsView,
  }))
);
const PredictedPaperView = React.lazy(() =>
  import('../components/predictor/PredictedPaperView').then((m) => ({
    default: m.PredictedPaperView,
  }))
);
const StudyPlannerView = React.lazy(() =>
  import('../components/predictor/StudyPlannerView').then((m) => ({
    default: m.StudyPlannerView,
  }))
);
const MockTestEngineView = React.lazy(() =>
  import('../components/predictor/MockTestEngineView').then((m) => ({
    default: m.MockTestEngineView,
  }))
);
const ExamAssistantView = React.lazy(() =>
  import('../components/predictor/ExamAssistantView').then((m) => ({
    default: m.ExamAssistantView,
  }))
);

const LazySectionFallback: React.FC<{ label?: string }> = ({ label = 'Loading module...' }) => (
  <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-8 text-center shadow-[var(--shadow-card)] flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
    <Loader2 className="w-4 h-4 animate-spin text-[var(--color-blue)]" />
    <span>{label}</span>
  </div>
);

interface ExamPredictorPageProps {
  papers: Paper[];
  onNavigateToBrowse: (filters?: { subject?: string; examBoard?: string }) => void;
  onRequireLogin: () => void;
  onToast: (msg: string, variant?: 'info' | 'error') => void;
}

type PredictorTab =
  | 'overview'
  | 'configure'
  | 'predictions'
  | 'analytics'
  | 'paper'
  | 'planner'
  | 'mock'
  | 'assistant'
  | 'history';

const HISTORY_PAGE_SIZE = 6;

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function defaultTargetDateIso(): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + 21);
  return dt.toISOString().slice(0, 10);
}

export const ExamPredictorPage: React.FC<ExamPredictorPageProps> = ({
  papers,
  onNavigateToBrowse,
  onRequireLogin,
  onToast,
}) => {
  const { currentUser, isAuthenticated } = useAuth();
  const userId = isAuthenticated ? currentUser?.id : null;

  const [activeTab, setActiveTab] = useState<PredictorTab>('overview');
  const [aiConfigured, setAiConfigured] = useState<boolean>(true);
  const [deepScanAttachedFiles, setDeepScanAttachedFiles] = useState<boolean>(true);

  const [config, setConfig] = useState<ExamPredictionConfig>({
    examBoard: 'CBSE',
    grade: 'Class 12',
    subject: 'Physics',
    academicYear: new Date().getFullYear(),
    examType: 'Board / Final Examination',
    targetExamDate: defaultTargetDateIso(),
    totalMarks: 70,
    durationMinutes: 180,
    selectedChapters: [],
    syllabusText: '',
    additionalInfo: '',
    difficultyBias: 'Balanced',
    includeUploadedMaterials: true,
  });

  const [vault, setVault] = useState<PredictorVaultState>({
    predictions: [],
    predictedPapers: [],
    studyPlans: [],
    mockAttempts: [],
    materials: [],
    cloudSynced: false,
  });

  const [activePrediction, setActivePrediction] = useState<SavedExamPrediction | null>(null);
  const [activePredictedPaper, setActivePredictedPaper] = useState<PredictedPaper | null>(null);
  const [activeStudyPlan, setActiveStudyPlan] = useState<ExamStudyPlan | null>(null);
  const [paperToLaunchAsMock, setPaperToLaunchAsMock] = useState<PredictedPaper | null>(null);
  const [mockFocusChapters, setMockFocusChapters] = useState<string[] | undefined>(undefined);
  const [predHistoryPage, setPredHistoryPage] = useState(1);
  const [paperHistoryPage, setPaperHistoryPage] = useState(1);

  const [isGeneratingPrediction, setIsGeneratingPrediction] = useState(false);
  const [predictionProgress, setPredictionProgress] = useState<string | null>(null);
  const [isGeneratingPaper, setIsGeneratingPaper] = useState(false);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'prediction' | 'paper' | 'plan' | 'mock';
    id: string;
    label: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Check backend Gemini configuration status
  useEffect(() => {
    fetch('/api/predictor/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.aiConfigured === 'boolean') {
          setAiConfigured(data.aiConfigured);
        }
      })
      .catch(() => {
        // leave default true; server error will clarify if unavailable
      });
  }, []);

  // Load user-scoped vault from Supabase / local cache
  useEffect(() => {
    let active = true;
    predictorPersistenceService.loadVault(userId).then((loaded) => {
      if (!active) return;
      setVault(loaded);
      setActivePrediction((prev) => prev || loaded.predictions[0] || null);
      setActivePredictedPaper((prev) => prev || loaded.predictedPapers[0] || null);
      setActiveStudyPlan((prev) => prev || loaded.studyPlans[0] || null);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const libraryStats = computeLibraryOverviewStats(papers);

  // Upload & extract personal material (PDF, DOCX, image, TXT/MD)
  const handleUploadMaterial = async (file: File, category: MaterialCategory) => {
    const base64Data = await fileToBase64(file);
    const resp = await fetch('/api/predictor/extract-material', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        base64Data,
        materialType: category,
      }),
    });

    const extracted = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(extracted.error || 'Failed to extract content from uploaded file.');
    }

    const material: UploadedStudyMaterial = {
      id: `mat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fileName: file.name,
      materialType: category,
      mimeType: file.type || 'application/octet-stream',
      fileSizeBytes: file.size,
      extractedText: extracted.text || '',
      summary: extracted.summary || '',
      topicsDetected: Array.isArray(extracted.topicsDetected) ? extracted.topicsDetected : [],
      questionCountEstimate: Number(extracted.questionCountEstimate) || 0,
      extractionStatus: 'extracted',
      included: true,
      createdAt: new Date().toISOString(),
    };

    const saved = await predictorPersistenceService.saveMaterial(userId, material, file);
    setVault((prev) => ({
      ...prev,
      materials: [saved, ...prev.materials.filter((m) => m.id !== saved.id)],
    }));
    onToast(`Extracted ${saved.fileName}`);
  };

  const handleToggleMaterialIncluded = (id: string) => {
    setVault((prev) => ({
      ...prev,
      materials: prev.materials.map((m) => (m.id === id ? { ...m, included: !m.included } : m)),
    }));
  };

  const handleDeleteMaterial = async (material: UploadedStudyMaterial) => {
    await predictorPersistenceService.deleteMaterial(userId, material);
    setVault((prev) => ({
      ...prev,
      materials: prev.materials.filter((m) => m.id !== material.id),
    }));
    onToast('Material removed');
  };

  // Run full AI Exam Prediction (with fingerprint cache & parallel PYQ scan)
  const handleRunPrediction = async () => {
    if (!config.subject.trim()) {
      onToast('Please enter a subject name.', 'error');
      return;
    }

    setIsGeneratingPrediction(true);
    setPredictionProgress('Matching STUDIFY Community PYQs...');

    try {
      const matched = filterMatchingLibraryPapers(papers, config);
      const includedMaterials = config.includeUploadedMaterials
        ? vault.materials.filter((m) => m.included && m.extractionStatus === 'extracted')
        : [];

      const fingerprint = buildPredictionFingerprint(
        config,
        matched.map((p) => p.id),
        includedMaterials.map((m) => m.id)
      );

      const cached = getCachedPredictionPayload(fingerprint);
      if (cached) {
        const nowIso = new Date().toISOString();
        const cachedPrediction: SavedExamPrediction = {
          id: `pred-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: `${config.examBoard} ${config.grade} ${config.subject} (${config.academicYear}) Prediction`,
          config: { ...config },
          analysis: cached.analysis,
          predictions: cached.predictions,
          sourcePaperIds: matched.map((p) => p.id),
          uploadedMaterialIds: includedMaterials.map((m) => m.id),
          completedTopics: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        await predictorPersistenceService.savePrediction(userId, cachedPrediction);
        setVault((prev) => ({
          ...prev,
          predictions: [cachedPrediction, ...prev.predictions.filter((p) => p.id !== cachedPrediction.id)],
        }));
        setActivePrediction(cachedPrediction);
        setActiveTab('predictions');
        onToast('Loaded instant prediction from session cache');
        return;
      }

      const evidences = await gatherPyqEvidence(matched, {
        extractAttachedFiles: deepScanAttachedFiles,
        maxFileExtractions: 5,
        onProgress: (msg) => setPredictionProgress(msg),
      });

      setPredictionProgress('Computing factual historical trends...');
      const historicalAnalytics = computeHistoricalAnalytics(evidences, includedMaterials);

      setPredictionProgress('Generating AI exam predictions...');
      const resp = await fetch('/api/predictor/analyze-and-predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config,
          historicalAnalytics,
          pyqEvidence: evidences,
          uploadedMaterials: includedMaterials.map((m) => ({
            fileName: m.fileName,
            materialType: m.materialType,
            topicsDetected: m.topicsDetected,
            extractedText: m.extractedText,
          })),
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.predictions) {
        throw new Error(data.error || 'Could not generate AI exam predictions.');
      }

      setCachedPredictionPayload(fingerprint, data.predictions, historicalAnalytics);

      const nowIso = new Date().toISOString();
      const newPrediction: SavedExamPrediction = {
        id: `pred-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: `${config.examBoard} ${config.grade} ${config.subject} (${config.academicYear}) Prediction`,
        config: { ...config },
        analysis: historicalAnalytics,
        predictions: data.predictions,
        sourcePaperIds: matched.map((p) => p.id),
        uploadedMaterialIds: includedMaterials.map((m) => m.id),
        completedTopics: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await predictorPersistenceService.savePrediction(userId, newPrediction);
      setVault((prev) => ({
        ...prev,
        predictions: [newPrediction, ...prev.predictions.filter((p) => p.id !== newPrediction.id)],
      }));
      setActivePrediction(newPrediction);
      setActiveTab('predictions');
      onToast('AI Exam Prediction generated & saved');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Prediction failed.', 'error');
    } finally {
      setIsGeneratingPrediction(false);
      setPredictionProgress(null);
    }
  };

  // Generate AI Predicted Question Paper
  const handleGeneratePredictedPaper = async (variantSeed = 1) => {
    const targetConfig = activePrediction?.config || config;
    setIsGeneratingPaper(true);
    setActiveTab('paper');

    try {
      const resp = await fetch('/api/predictor/generate-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: targetConfig,
          predictionSummary: activePrediction
            ? {
                highPriorityChapters: activePrediction.predictions.highPriorityChapters?.slice(0, 8),
                importantTopics: activePrediction.predictions.importantTopics?.slice(0, 10),
                expectedFormatsSummary: activePrediction.predictions.expectedFormatsSummary,
              }
            : undefined,
          paperVariantSeed: variantSeed,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.paper) {
        throw new Error(data.error || 'Could not generate predicted question paper.');
      }

      const nowIso = new Date().toISOString();
      const generated: PredictedPaper = {
        id: `pp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        predictionId: activePrediction?.id,
        title: data.paper.title || `${targetConfig.subject} Predicted Practice Paper`,
        config: { ...targetConfig },
        generalInstructions: data.paper.generalInstructions || [],
        sections: data.paper.sections || [],
        answerKey: data.paper.answerKey || [],
        totalMarks: Number(data.paper.totalMarks) || targetConfig.totalMarks,
        durationMinutes: Number(data.paper.durationMinutes) || targetConfig.durationMinutes,
        disclaimer:
          data.paper.disclaimer ||
          'AI Practice Prediction Paper derived from historical PYQ patterns. Not an official exam paper.',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      setActivePredictedPaper(generated);
      onToast('Predicted practice paper generated');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not generate paper.', 'error');
    } finally {
      setIsGeneratingPaper(false);
    }
  };

  const handleSavePredictedPaper = async (paper: PredictedPaper) => {
    await predictorPersistenceService.savePredictedPaper(userId, paper);
    setVault((prev) => ({
      ...prev,
      predictedPapers: [paper, ...prev.predictedPapers.filter((p) => p.id !== paper.id)],
    }));
    onToast('Predicted paper saved to My Predictions');
  };

  // Generate Personal Study Plan
  const handleGenerateStudyPlan = async () => {
    const targetPrediction = activePrediction;
    if (!targetPrediction) {
      onToast('Run an exam prediction first to build a personalized study plan.', 'error');
      return;
    }

    setIsGeneratingPlan(true);
    setActiveTab('planner');

    try {
      const resp = await fetch('/api/predictor/generate-study-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: targetPrediction.config.subject,
          examBoard: targetPrediction.config.examBoard,
          grade: targetPrediction.config.grade,
          targetExamDate: targetPrediction.config.targetExamDate,
          highPriorityChapters: targetPrediction.predictions.highPriorityChapters || [],
          importantTopics: targetPrediction.predictions.importantTopics || [],
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.plan) {
        throw new Error(data.error || 'Could not generate study plan.');
      }

      const nowIso = new Date().toISOString();
      const newPlan: ExamStudyPlan = {
        id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        predictionId: targetPrediction.id,
        title: data.plan.title || `${targetPrediction.config.subject} Exam Revision Plan`,
        examDate: targetPrediction.config.targetExamDate,
        subject: targetPrediction.config.subject,
        strategySummary: data.plan.strategySummary || '',
        tasks: (data.plan.tasks || []).map((t: any, idx: number) => ({
          ...t,
          id: t.id || `task-${idx + 1}`,
          completed: false,
        })),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await predictorPersistenceService.saveStudyPlan(userId, newPlan);
      setVault((prev) => ({
        ...prev,
        studyPlans: [newPlan, ...prev.studyPlans.filter((p) => p.id !== newPlan.id)],
      }));
      setActiveStudyPlan(newPlan);
      onToast('Personal AI Study Plan generated');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to build study plan.', 'error');
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  const handleToggleStudyTask = async (taskId: string) => {
    if (!activeStudyPlan) return;
    const updatedPlan: ExamStudyPlan = {
      ...activeStudyPlan,
      updatedAt: new Date().toISOString(),
      tasks: activeStudyPlan.tasks.map((t) =>
        t.id === taskId ? { ...t, completed: !t.completed } : t
      ),
    };
    setActiveStudyPlan(updatedPlan);
    setVault((prev) => ({
      ...prev,
      studyPlans: prev.studyPlans.map((p) => (p.id === updatedPlan.id ? updatedPlan : p)),
    }));
    await predictorPersistenceService.saveStudyPlan(userId, updatedPlan);
  };

  const handleUpdateReminderTime = async (taskId: string, time: string) => {
    if (!activeStudyPlan) return;
    const updatedPlan: ExamStudyPlan = {
      ...activeStudyPlan,
      updatedAt: new Date().toISOString(),
      tasks: activeStudyPlan.tasks.map((t) =>
        t.id === taskId ? { ...t, reminderTime: time } : t
      ),
    };
    setActiveStudyPlan(updatedPlan);
    setVault((prev) => ({
      ...prev,
      studyPlans: prev.studyPlans.map((p) => (p.id === updatedPlan.id ? updatedPlan : p)),
    }));
    await predictorPersistenceService.saveStudyPlan(userId, updatedPlan);
  };

  const handleMockAttemptCompleted = async (attempt: MockTestAttempt) => {
    await predictorPersistenceService.saveMockAttempt(userId, attempt);
    setVault((prev) => ({
      ...prev,
      mockAttempts: [attempt, ...prev.mockAttempts.filter((m) => m.id !== attempt.id)],
    }));
    onToast(`Mock Test Completed: ${attempt.score}/${attempt.maxScore}`);
  };

  const handleToggleTopicCompleted = async (topicName: string) => {
    if (!activePrediction) return;
    const prevList = activePrediction.completedTopics || [];
    const exists = prevList.some((t) => t.toLowerCase() === topicName.toLowerCase());
    const nextList = exists
      ? prevList.filter((t) => t.toLowerCase() !== topicName.toLowerCase())
      : [...prevList, topicName];

    const updatedPrediction: SavedExamPrediction = {
      ...activePrediction,
      completedTopics: nextList,
      updatedAt: new Date().toISOString(),
    };

    setActivePrediction(updatedPrediction);
    setVault((prev) => ({
      ...prev,
      predictions: prev.predictions.map((p) =>
        p.id === updatedPrediction.id ? updatedPrediction : p
      ),
    }));
    await predictorPersistenceService.savePrediction(userId, updatedPrediction);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (deleteTarget.kind === 'prediction') {
        await predictorPersistenceService.deletePrediction(userId, deleteTarget.id);
        setVault((prev) => ({
          ...prev,
          predictions: prev.predictions.filter((p) => p.id !== deleteTarget.id),
        }));
        if (activePrediction?.id === deleteTarget.id) setActivePrediction(null);
      } else if (deleteTarget.kind === 'paper') {
        await predictorPersistenceService.deletePredictedPaper(userId, deleteTarget.id);
        setVault((prev) => ({
          ...prev,
          predictedPapers: prev.predictedPapers.filter((p) => p.id !== deleteTarget.id),
        }));
        if (activePredictedPaper?.id === deleteTarget.id) setActivePredictedPaper(null);
      } else if (deleteTarget.kind === 'plan') {
        await predictorPersistenceService.deleteStudyPlan(userId, deleteTarget.id);
        setVault((prev) => ({
          ...prev,
          studyPlans: prev.studyPlans.filter((p) => p.id !== deleteTarget.id),
        }));
        if (activeStudyPlan?.id === deleteTarget.id) setActiveStudyPlan(null);
      } else if (deleteTarget.kind === 'mock') {
        await predictorPersistenceService.deleteMockAttempt(userId, deleteTarget.id);
        setVault((prev) => ({
          ...prev,
          mockAttempts: prev.mockAttempts.filter((m) => m.id !== deleteTarget.id),
        }));
      }
      onToast('Deleted from history');
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const navTabs: Array<{ id: PredictorTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: GraduationCap },
    { id: 'configure', label: 'New Prediction', icon: SlidersHorizontal },
    { id: 'predictions', label: 'Predictions & Chapters', icon: Layers },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'paper', label: 'Predicted Paper', icon: FileText },
    { id: 'planner', label: 'Study Planner', icon: Calendar },
    { id: 'mock', label: 'Mock Test', icon: Target },
    { id: 'assistant', label: 'AI Assistant', icon: MessageSquare },
    { id: 'history', label: 'My Predictions', icon: History },
  ];

  const isSavedCurrentPaper = Boolean(
    activePredictedPaper && vault.predictedPapers.some((p) => p.id === activePredictedPaper.id)
  );
  const totalPredHistoryPages = Math.max(1, Math.ceil(vault.predictions.length / HISTORY_PAGE_SIZE));
  const safePredHistoryPage = Math.min(predHistoryPage, totalPredHistoryPages);
  const paginatedPredictions = vault.predictions.slice(
    (safePredHistoryPage - 1) * HISTORY_PAGE_SIZE,
    safePredHistoryPage * HISTORY_PAGE_SIZE
  );
  const totalPaperHistoryPages = Math.max(1, Math.ceil(vault.predictedPapers.length / HISTORY_PAGE_SIZE));
  const safePaperHistoryPage = Math.min(paperHistoryPage, totalPaperHistoryPages);
  const paginatedPapers = vault.predictedPapers.slice(
    (safePaperHistoryPage - 1) * HISTORY_PAGE_SIZE,
    safePaperHistoryPage * HISTORY_PAGE_SIZE
  );

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-6 pb-16 space-y-6">
      {/* Top Educational Header */}
      <div className="print:hidden bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--color-blue)]">
            <GraduationCap className="w-4 h-4" />
            <span>STUDIFY AI EXAM PREDICTOR</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
            Intelligent PYQ Analysis & Exam Preparation
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-2xl">
            Analyze historical Previous Year Papers across STUDIFY, identify high-priority chapters and recurring concepts, generate practice papers, build study schedules, and take timed mock exams.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('configure')}
            className="btn-primary px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-xs"
          >
            <Sparkles className="w-4 h-4" />
            <span>Start Prediction</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('mock')}
            className="btn-outline px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Play className="w-4 h-4 text-[var(--color-green)]" />
            <span>Quick Mock Test</span>
          </button>
        </div>
      </div>

      {/* Predictor Sub-Navigation Tabs */}
      <div className="print:hidden flex items-center gap-1.5 overflow-x-auto pb-1">
        {navTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const disabled =
            (tab.id === 'predictions' || tab.id === 'analytics') && !activePrediction;
          return (
            <button
              key={tab.id}
              type="button"
              disabled={disabled}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                active
                  ? 'btn-primary shadow-xs'
                  : 'bg-[var(--surface-main)] border border-[var(--border-divider)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Non-blocking Background AI Status Banner */}
      {(isGeneratingPrediction || isGeneratingPaper || isGeneratingPlan) && (
        <div className="print:hidden p-3 rounded-xl bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/30 text-xs text-[var(--color-blue)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-medium">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>
              {isGeneratingPrediction
                ? predictionProgress || 'Running background PYQ analysis & AI prediction...'
                : isGeneratingPaper
                ? 'Generating Predicted Question Paper in the background...'
                : 'Building AI Study Planner schedule in the background...'}
            </span>
          </div>
          <span className="text-[11px] opacity-80 hidden sm:inline">
            You can continue browsing tabs while this completes.
          </span>
        </div>
      )}

      {/* Cloud Schema Notice if authenticated & SQL migration pending */}
      {vault.cloudSchemaNotice && (
        <div className="print:hidden p-3.5 rounded-xl bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/25 text-xs text-[var(--color-blue)] flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{vault.cloudSchemaNotice}</span>
        </div>
      )}

      {/* TAB 1: OVERVIEW HUB */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Live Available PYQ Statistics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-1">
              <div className="text-xs text-[var(--text-muted)] font-medium">Available Library PYQs</div>
              <div className="text-2xl font-bold text-[var(--color-blue)] font-mono tabular-nums">
                {libraryStats.totalPapers}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Live from STUDIFY Supabase repository
              </div>
            </div>

            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-1">
              <div className="text-xs text-[var(--text-muted)] font-medium">Subjects Covered</div>
              <div className="text-2xl font-bold text-[var(--color-green)] font-mono tabular-nums">
                {libraryStats.totalSubjects}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Across {libraryStats.totalBoards} exam boards
              </div>
            </div>

            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-1">
              <div className="text-xs text-[var(--text-muted)] font-medium">Historical Span</div>
              <div className="text-2xl font-bold text-[var(--color-purple)] font-mono tabular-nums">
                {libraryStats.oldestYear && libraryStats.latestYear
                  ? libraryStats.oldestYear === libraryStats.latestYear
                    ? libraryStats.latestYear
                    : `${libraryStats.oldestYear}–${libraryStats.latestYear}`
                  : '—'}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Years indexed in PYQ library
              </div>
            </div>

            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-1">
              <div className="text-xs text-[var(--text-muted)] font-medium">Your Saved Predictions</div>
              <div className="text-2xl font-bold text-[var(--color-orange)] font-mono tabular-nums">
                {vault.predictions.length}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {vault.predictedPapers.length} papers · {vault.mockAttempts.length} mock tests
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Subject-wise PYQ Analysis */}
            <div className="lg:col-span-7 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[var(--color-blue)]" />
                    <span>Subject-Wise PYQ Availability</span>
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    Click a subject to prefill Smart Exam Configuration or browse its historical papers.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateToBrowse()}
                  className="text-xs font-semibold text-[var(--color-blue)] hover:underline cursor-pointer"
                >
                  Browse Library →
                </button>
              </div>

              {libraryStats.subjects.length === 0 ? (
                <div className="p-6 rounded-xl bg-[var(--surface-elevated)] border border-dashed border-[var(--border-divider)] text-center text-xs text-[var(--text-muted)]">
                  No Community PYQs are currently loaded. You can still upload your own syllabus, school papers, or notes under New Prediction.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {libraryStats.subjects.slice(0, 8).map((subj) => (
                    <div
                      key={subj.subject}
                      className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                          {subj.subject}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          {subj.paperCount} paper{subj.paperCount > 1 ? 's' : ''} · {subj.yearCount} year{subj.yearCount > 1 ? 's' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setConfig((prev) => ({
                            ...prev,
                            subject: subj.subject,
                            examBoard: subj.boards[0] || prev.examBoard,
                          }));
                          setActiveTab('configure');
                        }}
                        className="btn-outline px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer shrink-0"
                      >
                        Predict →
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recently Generated Predictions & Important Insights */}
            <div className="lg:col-span-5 space-y-5">
              {/* Recent Predictions */}
              <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <History className="w-4 h-4 text-[var(--color-purple)]" />
                    <span>Recently Generated Predictions</span>
                  </h2>
                  {vault.predictions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('history')}
                      className="text-xs font-semibold text-[var(--color-blue)] hover:underline cursor-pointer"
                    >
                      View All
                    </button>
                  )}
                </div>

                {vault.predictions.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-dashed border-[var(--border-divider)] text-xs text-[var(--text-muted)] space-y-2 text-center">
                    <p>No predictions generated yet.</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('configure')}
                      className="btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>Create First Prediction</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {vault.predictions.slice(0, 3).map((pred) => (
                      <button
                        key={pred.id}
                        type="button"
                        onClick={() => {
                          setActivePrediction(pred);
                          setActiveTab('predictions');
                        }}
                        className="w-full text-left p-3 rounded-xl bg-[var(--surface-elevated)] hover:bg-[var(--surface-secondary)] border border-[var(--border-divider)] transition-colors cursor-pointer flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                            {pred.title}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                            {pred.analysis.totalLibraryPapersForFilter} PYQs · {pred.predictions.importantTopics?.length || 0} topics
                          </div>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Saved Predicted Papers */}
              <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
                <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[var(--color-green)]" />
                  <span>Saved Predicted Papers</span>
                </h2>
                {vault.predictedPapers.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    Generated predicted practice papers you save will appear here for quick PDF export or timed mock practice.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {vault.predictedPapers.slice(0, 3).map((paper) => (
                      <div
                        key={paper.id}
                        className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                            {paper.title}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                            {paper.totalMarks}M · {paper.durationMinutes}m
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActivePredictedPaper(paper);
                            setActiveTab('paper');
                          }}
                          className="btn-outline px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer shrink-0"
                        >
                          Open
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Important Topic Insights from Latest Prediction */}
          {activePrediction && activePrediction.predictions.importantTopics?.length > 0 && (
            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Important Topic Insights — {activePrediction.config.subject}
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('predictions')}
                  className="text-xs font-semibold text-[var(--color-blue)] hover:underline cursor-pointer"
                >
                  Explore Full Prediction →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {activePrediction.predictions.importantTopics.slice(0, 3).map((t) => (
                  <div
                    key={t.id}
                    className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[var(--color-purple)]">{t.chapter}</span>
                      <span className="font-mono font-bold text-[var(--color-blue)]">~{t.estimatedMarks}M</span>
                    </div>
                    <div className="text-xs font-bold text-[var(--text-primary)]">{t.topic}</div>
                    <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2">{t.rationale}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SMART EXAM CONFIGURATION & UPLOAD MATERIALS */}
      {activeTab === 'configure' && (
        <PredictorSetupPanel
          config={config}
          onChangeConfig={setConfig}
          papers={papers}
          materials={vault.materials}
          onUploadMaterial={handleUploadMaterial}
          onToggleMaterialIncluded={handleToggleMaterialIncluded}
          onDeleteMaterial={handleDeleteMaterial}
          deepScanAttachedFiles={deepScanAttachedFiles}
          onToggleDeepScan={setDeepScanAttachedFiles}
          isGenerating={isGeneratingPrediction}
          progressText={predictionProgress}
          aiConfigured={aiConfigured}
          onRunPrediction={handleRunPrediction}
        />
      )}

      {/* TAB 3: PREDICTIONS & CHAPTER-WISE DASHBOARD */}
      {activeTab === 'predictions' && activePrediction && (
        <Suspense fallback={<LazySectionFallback label="Loading predictions dashboard..." />}>
          <PredictionsAndChaptersView
            prediction={activePrediction}
            completedTopics={activePrediction.completedTopics || []}
            onToggleTopicCompleted={handleToggleTopicCompleted}
            onPracticeTopicsMock={(chapters) => {
              setMockFocusChapters(chapters);
              setActiveTab('mock');
            }}
            onGeneratePredictedPaper={() => handleGeneratePredictedPaper(1)}
            onGenerateStudyPlan={handleGenerateStudyPlan}
            onOpenAnalytics={() => setActiveTab('analytics')}
            onToast={onToast}
            isBusyAction={isGeneratingPaper || isGeneratingPlan}
          />
        </Suspense>
      )}

      {/* TAB 4: PREDICTION ANALYTICS */}
      {activeTab === 'analytics' && activePrediction && (
        <Suspense fallback={<LazySectionFallback label="Loading analytics charts..." />}>
          <PredictorAnalyticsView
            prediction={activePrediction}
            mockAttempts={vault.mockAttempts}
            onStartMockTest={() => setActiveTab('mock')}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* TAB 5: PREDICTED QUESTION PAPER GENERATOR */}
      {activeTab === 'paper' && (
        <Suspense fallback={<LazySectionFallback label="Loading predicted paper studio..." />}>
          <PredictedPaperView
            paper={activePredictedPaper}
            isGenerating={isGeneratingPaper}
            isSaved={isSavedCurrentPaper}
            onGenerateNew={(seed) => handleGeneratePredictedPaper(seed)}
            onSavePaper={handleSavePredictedPaper}
            onAttemptAsMock={(paper) => {
              setPaperToLaunchAsMock(paper);
              setActiveTab('mock');
            }}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* TAB 6: PERSONAL AI STUDY PLANNER */}
      {activeTab === 'planner' && (
        <Suspense fallback={<LazySectionFallback label="Loading AI study planner..." />}>
          <StudyPlannerView
            studyPlan={activeStudyPlan}
            isGenerating={isGeneratingPlan}
            hasActivePrediction={Boolean(activePrediction)}
            onGeneratePlan={handleGenerateStudyPlan}
            onToggleTask={handleToggleStudyTask}
            onUpdateReminderTime={handleUpdateReminderTime}
          />
        </Suspense>
      )}

      {/* TAB 7: PERSONALIZED MOCK TEST ENGINE */}
      {activeTab === 'mock' && (
        <Suspense fallback={<LazySectionFallback label="Loading mock test engine..." />}>
          <MockTestEngineView
            activePrediction={activePrediction}
            savedPredictedPapers={vault.predictedPapers}
            externalPaperToAttempt={paperToLaunchAsMock}
            initialFocusChapters={mockFocusChapters}
            onClearExternalPaper={() => setPaperToLaunchAsMock(null)}
            onClearFocusChapters={() => setMockFocusChapters(undefined)}
            onAttemptCompleted={handleMockAttemptCompleted}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* TAB 8: INTERACTIVE AI EXAM ASSISTANT */}
      {activeTab === 'assistant' && (
        <Suspense fallback={<LazySectionFallback label="Loading AI Exam Assistant..." />}>
          <ExamAssistantView
            activePrediction={activePrediction}
            materials={vault.materials}
            mockAttempts={vault.mockAttempts}
            libraryStats={libraryStats}
            onToast={onToast}
          />
        </Suspense>
      )}

      {/* TAB 9: MY PREDICTIONS HISTORY VAULT */}
      {activeTab === 'history' && (
        <div className="space-y-6">
          {!isAuthenticated && (
            <div className="p-4 rounded-2xl bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="text-[var(--text-primary)]">
                <strong>Sign in to sync your Exam Predictor vault across devices.</strong> Currently showing predictions saved in this browser session.
              </div>
              <button
                type="button"
                onClick={onRequireLogin}
                className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
              >
                Sign In
              </button>
            </div>
          )}

          {/* Saved Predictions (Paginated) */}
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                Saved Exam Predictions ({vault.predictions.length})
              </h2>
              {totalPredHistoryPages > 1 && (
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    disabled={safePredHistoryPage <= 1}
                    onClick={() => setPredHistoryPage((p) => Math.max(1, p - 1))}
                    className="btn-outline p-1.5 rounded-lg cursor-pointer disabled:opacity-40"
                    aria-label="Previous predictions page"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                    {safePredHistoryPage}/{totalPredHistoryPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePredHistoryPage >= totalPredHistoryPages}
                    onClick={() => setPredHistoryPage((p) => Math.min(totalPredHistoryPages, p + 1))}
                    className="btn-outline p-1.5 rounded-lg cursor-pointer disabled:opacity-40"
                    aria-label="Next predictions page"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
            {vault.predictions.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No saved predictions yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {paginatedPredictions.map((pred) => (
                  <div
                    key={pred.id}
                    className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-bold text-[var(--text-primary)] truncate">{pred.title}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {new Date(pred.createdAt).toLocaleDateString()} · {pred.analysis.totalLibraryPapersForFilter} PYQs analyzed
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActivePrediction(pred);
                            setActiveTab('predictions');
                          }}
                          className="btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                        >
                          Open Predictions
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActivePrediction(pred);
                            setActiveTab('analytics');
                          }}
                          className="btn-outline px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                        >
                          Analytics
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({ kind: 'prediction', id: pred.id, label: pred.title })
                      }
                      className="p-1.5 rounded-lg bg-[var(--accent-red-bg)] text-[var(--color-red)] border border-[var(--color-red)]/25 cursor-pointer shrink-0"
                      aria-label="Delete prediction"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Saved Predicted Papers (Paginated) */}
          <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                Saved Predicted Question Papers ({vault.predictedPapers.length})
              </h2>
              {totalPaperHistoryPages > 1 && (
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    disabled={safePaperHistoryPage <= 1}
                    onClick={() => setPaperHistoryPage((p) => Math.max(1, p - 1))}
                    className="btn-outline p-1.5 rounded-lg cursor-pointer disabled:opacity-40"
                    aria-label="Previous papers page"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                    {safePaperHistoryPage}/{totalPaperHistoryPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePaperHistoryPage >= totalPaperHistoryPages}
                    onClick={() => setPaperHistoryPage((p) => Math.min(totalPaperHistoryPages, p + 1))}
                    className="btn-outline p-1.5 rounded-lg cursor-pointer disabled:opacity-40"
                    aria-label="Next papers page"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
            {vault.predictedPapers.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No saved predicted papers yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {paginatedPapers.map((paper) => (
                  <div
                    key={paper.id}
                    className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-bold text-[var(--text-primary)] truncate">{paper.title}</div>
                      <div className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                        {paper.totalMarks} Marks · {paper.durationMinutes} Mins · {paper.config.subject}
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActivePredictedPaper(paper);
                            setActiveTab('paper');
                          }}
                          className="btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                        >
                          View Paper
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaperToLaunchAsMock(paper);
                            setActiveTab('mock');
                          }}
                          className="btn-success px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                        >
                          Attempt Mock
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({ kind: 'paper', id: paper.id, label: paper.title })
                      }
                      className="p-1.5 rounded-lg bg-[var(--accent-red-bg)] text-[var(--color-red)] border border-[var(--color-red)]/25 cursor-pointer shrink-0"
                      aria-label="Delete predicted paper"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Study Plans & Mock Test Results */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                Saved Study Plans ({vault.studyPlans.length})
              </h2>
              {vault.studyPlans.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No saved study plans yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {vault.studyPlans.map((plan) => (
                    <div
                      key={plan.id}
                      className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-primary)] truncate">{plan.title}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {plan.tasks.filter((t) => t.completed).length}/{plan.tasks.length} tasks done
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveStudyPlan(plan);
                            setActiveTab('planner');
                          }}
                          className="btn-outline px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                        >
                          Continue
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteTarget({ kind: 'plan', id: plan.id, label: plan.title })
                          }
                          className="p-1.5 rounded-lg bg-[var(--accent-red-bg)] text-[var(--color-red)] cursor-pointer"
                          aria-label="Delete study plan"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-3">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                Mock Test Results ({vault.mockAttempts.length})
              </h2>
              {vault.mockAttempts.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No mock test attempts recorded yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {vault.mockAttempts.map((m) => (
                    <div
                      key={m.id}
                      className="p-3.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                          {m.subject} · {m.config.examBoard}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                          Score: {m.score}/{m.maxScore} ({m.evaluation?.accuracyPercent ?? 0}%) · {new Date(m.completedAt).toLocaleDateString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({ kind: 'mock', id: m.id, label: `${m.subject} mock attempt` })
                        }
                        className="p-1.5 rounded-lg bg-[var(--accent-red-bg)] text-[var(--color-red)] cursor-pointer shrink-0"
                        aria-label="Delete mock result"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title="Delete Saved Item?"
        description={`Are you sure you want to delete "${deleteTarget?.label || ''}"? This cannot be undone.`}
        confirmLabel="Delete"
        busyLabel="Deleting..."
        tone="danger"
        isBusy={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
