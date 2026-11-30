export type PriorityLevel = 'High' | 'Medium' | 'Low';
export type ConfidenceLevel = 'High' | 'Medium' | 'Low';
export type DifficultyLevel = 'Easy' | 'Medium' | 'Hard';
export type QuestionCategoryType =
  | 'MCQ'
  | 'Very Short Answer'
  | 'Short Answer'
  | 'Long Answer'
  | 'Numerical / Application'
  | 'Conceptual / Case-Based';

export type MaterialCategory =
  | 'personal_pyq'
  | 'school_paper'
  | 'sample_paper'
  | 'syllabus'
  | 'chapter_notes'
  | 'study_material';

export interface ExamPredictionConfig {
  examBoard: string;
  grade: string;
  subject: string;
  academicYear: number;
  examType: string;
  targetExamDate: string;
  totalMarks: number;
  durationMinutes: number;
  selectedChapters: string[];
  syllabusText: string;
  additionalInfo: string;
  difficultyBias: 'Balanced' | 'Moderate' | 'Challenging';
  includeUploadedMaterials: boolean;
}

export interface ExtractedPyqQuestion {
  text: string;
  marks: number;
  type: QuestionCategoryType;
  chapter: string;
  topics: string[];
}

export interface ExtractedPyqEvidence {
  paperId: string;
  title: string;
  examBoard: string;
  grade: string;
  subject: string;
  year: number;
  totalMarks: number;
  sourceKind: 'structured' | 'pdf_extracted' | 'image_extracted' | 'metadata_only' | 'inaccessible';
  extractionNote?: string;
  questions: ExtractedPyqQuestion[];
  topicsDetected: string[];
  rawTextSnippet: string;
}

export interface UploadedStudyMaterial {
  id: string;
  fileName: string;
  materialType: MaterialCategory;
  mimeType: string;
  fileSizeBytes: number;
  storagePath?: string;
  extractedText: string;
  summary: string;
  topicsDetected: string[];
  questionCountEstimate: number;
  extractionStatus: 'extracting' | 'extracted' | 'failed';
  extractionError?: string;
  included: boolean;
  createdAt: string;
}

export interface YearTrendPoint {
  year: number;
  paperCount: number;
  totalQuestionsAnalyzed: number;
  avgMarks: number;
  mcqCount: number;
  subjectiveCount: number;
  numericalCount: number;
  caseStudyCount: number;
}

export interface ChapterHistoricalStat {
  chapter: string;
  historicalQuestionCount: number;
  papersAppearedCount: number;
  frequencyPercent: number;
  yearsAppeared: number[];
  historicalMarksTotal: number;
  dominantQuestionTypes: string[];
}

export interface QuestionTypeStat {
  type: string;
  count: number;
  percentage: number;
}

export interface HistoricalPyqAnalytics {
  totalLibraryPapersForFilter: number;
  structuredPapersCount: number;
  extractedFilesCount: number;
  metadataOnlyCount: number;
  inaccessibleCount: number;
  totalQuestionsAnalyzed: number;
  yearsCovered: number[];
  insufficientData: boolean;
  insufficientDataReason?: string;
  olderVsNewerSummary: string;
  yearTrends: YearTrendPoint[];
  chapterStats: ChapterHistoricalStat[];
  questionTypeDistribution: QuestionTypeStat[];
  repeatedConceptSignals: Array<{
    concept: string;
    occurrences: number;
    years: number[];
    supportingPaperTitles: string[];
  }>;
}

export interface TopicPrediction {
  id: string;
  topic: string;
  chapter: string;
  priority: PriorityLevel;
  confidence: ConfidenceLevel;
  estimatedMarks: number;
  rationale: string;
  supportingPaperRefs: string[];
  yearsAppeared: number[];
  expectedFormats: string[];
}

export interface ChapterPredictionRow {
  chapter: string;
  historicalQuestionCount: number;
  historicalFrequencyLabel: string;
  estimatedImportancePercent: number;
  estimatedMarksShare: number;
  revisionPriority: PriorityLevel;
  keySubtopics: string[];
  patternShiftNote: string;
  confidence: ConfidenceLevel;
  supportingPaperRefs: string[];
}

export interface PredictedQuestionItem {
  id: string;
  category: QuestionCategoryType;
  questionText: string;
  chapter: string;
  topic: string;
  marks: number;
  difficulty: DifficultyLevel;
  priority: PriorityLevel;
  confidence: ConfidenceLevel;
  rationale: string;
  supportingPaperRefs: string[];
  yearsAppeared: number[];
  options?: string[];
  hintOrKeyPoints: string;
}

export interface SmartRevisionRecommendation {
  title: string;
  chapter: string;
  reason: string;
  urgency: PriorityLevel;
  actionType: 'revise' | 'practice' | 'mock';
}

export interface ExamPredictionPayload {
  executiveSummary: string;
  evidenceCoverageNote: string;
  disclaimer: string;
  patternComparisonInsight: string;
  difficultyBreakdown?: {
    Easy: number;
    Medium: number;
    Hard: number;
  };
  smartRecommendations?: SmartRevisionRecommendation[];
  highPriorityChapters: ChapterPredictionRow[];
  importantTopics: TopicPrediction[];
  frequentlyRepeatedQuestions: Array<{
    questionTheme: string;
    chapter: string;
    occurrences: number;
    yearsAppeared: number[];
    supportingPaperRefs: string[];
    expectedVariation: string;
    priority: PriorityLevel;
  }>;
  expectedFormatsSummary: Array<{
    format: QuestionCategoryType;
    estimatedCount: number;
    estimatedMarks: number;
    trendNote: string;
  }>;
  predictedQuestions: PredictedQuestionItem[];
  aiEstimatedMarksDistribution: Array<{
    chapter: string;
    estimatedMarks: number;
    basis: string;
  }>;
}

export interface SavedExamPrediction {
  id: string;
  title: string;
  config: ExamPredictionConfig;
  analysis: HistoricalPyqAnalytics;
  predictions: ExamPredictionPayload;
  sourcePaperIds: string[];
  uploadedMaterialIds: string[];
  completedTopics?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: string[];
  followUpSuggestions?: string[];
  createdAt: string;
}

export interface PredictedPaperQuestion {
  questionNumber: number;
  questionText: string;
  type: QuestionCategoryType;
  marks: number;
  difficulty?: DifficultyLevel;
  chapter: string;
  topic: string;
  options?: string[];
  internalChoiceText?: string;
}

export interface PredictedPaperSection {
  name: string;
  instructions: string;
  totalSectionMarks: number;
  questions: PredictedPaperQuestion[];
}

export interface PredictedPaperAnswerItem {
  questionNumber: number;
  correctOption?: string;
  modelAnswer: string;
  markingSchemePoints: string[];
  marks: number;
}

export interface PredictedPaper {
  id: string;
  predictionId?: string;
  title: string;
  config: ExamPredictionConfig;
  generalInstructions: string[];
  sections: PredictedPaperSection[];
  answerKey: PredictedPaperAnswerItem[];
  totalMarks: number;
  durationMinutes: number;
  disclaimer: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudyPlanTask {
  id: string;
  dayNumber: number;
  dateLabel: string;
  chapter: string;
  taskTitle: string;
  taskType: 'revision' | 'practice' | 'mock_test' | 'review';
  durationMinutes: number;
  priority: PriorityLevel;
  reminderTime: string;
  completed: boolean;
  notes: string;
}

export interface ExamStudyPlan {
  id: string;
  predictionId?: string;
  title: string;
  examDate: string;
  subject: string;
  strategySummary: string;
  tasks: StudyPlanTask[];
  createdAt: string;
  updatedAt: string;
}

export interface MockTestConfig {
  subject: string;
  examBoard: string;
  grade: string;
  chapters: string[];
  difficulty: 'Easy' | 'Balanced' | 'Hard';
  totalMarks: number;
  durationMinutes: number;
  sourcePredictedPaperId?: string;
}

export interface MockTestQuestion {
  id: string;
  questionNumber: number;
  questionText: string;
  type: QuestionCategoryType;
  marks: number;
  chapter: string;
  topic: string;
  options?: string[];
  correctAnswer: string;
  explanation: string;
}

export interface MockQuestionEvaluation {
  questionId: string;
  questionNumber: number;
  awardedMarks: number;
  maxMarks: number;
  isCorrect: boolean;
  feedback: string;
}

export interface MockTestEvaluation {
  totalScore: number;
  maxScore: number;
  accuracyPercent: number;
  correctCount: number;
  partialCount: number;
  incorrectCount: number;
  unansweredCount: number;
  chapterBreakdown: Array<{
    chapter: string;
    scoredMarks: number;
    maxMarks: number;
    accuracyPercent: number;
    status: 'Strong' | 'Moderate' | 'Needs Focus';
  }>;
  weakTopics: string[];
  recommendations: string[];
  questionEvaluations: MockQuestionEvaluation[];
}

export interface MockTestAttempt {
  id: string;
  predictedPaperId?: string;
  subject: string;
  config: MockTestConfig;
  questions: MockTestQuestion[];
  answers: Record<string, string>;
  score: number;
  maxScore: number;
  evaluation: MockTestEvaluation;
  durationSeconds: number;
  completedAt: string;
  createdAt: string;
}
