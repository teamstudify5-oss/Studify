import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Paper } from '../src/types';
import {
  buildPredictionFingerprint,
  computeHistoricalAnalytics,
  computeLibraryOverviewStats,
  extractStructuredQuestionsFromPaper,
  filterMatchingLibraryPapers,
  getCachedPredictionPayload,
  setCachedPredictionPayload,
} from '../src/services/pyqAnalysisService';
import {
  ExamPredictionConfig,
  ExamPredictionPayload,
  ExtractedPyqEvidence,
} from '../src/types/predictor';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function makePaper(overrides: Partial<Paper> = {}): Paper {
  return {
    id: 'p-1',
    title: 'CBSE Class 12 Physics 2024',
    examBoard: 'CBSE',
    grade: 'Class 12',
    subject: 'Physics',
    year: 2024,
    chapter: 'Electrostatics',
    totalMarks: 70,
    timeAllowedMinutes: 180,
    description: 'Board exam paper',
    status: 'active',
    submittedBy: { id: 'u1', name: 'Student', email: '' },
    submittedAt: new Date().toISOString(),
    viewsCount: 10,
    downloadsCount: 5,
    fileName: 'physics2024.pdf',
    fileSizeBytes: 50000,
    sections: [],
    tags: ['Electrostatics', 'Optics'],
    ...overrides,
  };
}

const baseConfig: ExamPredictionConfig = {
  examBoard: 'CBSE',
  grade: 'Class 12',
  subject: 'Physics',
  academicYear: 2026,
  examType: 'Board / Final Examination',
  targetExamDate: '2026-03-15',
  totalMarks: 70,
  durationMinutes: 180,
  selectedChapters: [],
  syllabusText: '',
  additionalInfo: '',
  difficultyBias: 'Balanced',
  includeUploadedMaterials: true,
};

test('Predictor 1: filterMatchingLibraryPapers filters strictly by active status, board, grade, and subject', () => {
  const papers: Paper[] = [
    makePaper({ id: 'match-1', subject: 'Physics', examBoard: 'CBSE', grade: 'Class 12', status: 'active' }),
    makePaper({ id: 'match-2', subject: 'Physics', examBoard: 'CBSE', grade: 'Class 12', status: 'approved' }),
    makePaper({ id: 'removed-1', subject: 'Physics', examBoard: 'CBSE', grade: 'Class 12', isRemoved: true }),
    makePaper({ id: 'wrong-subj', title: 'CBSE Class 12 Chemistry 2024', subject: 'Chemistry', examBoard: 'CBSE', grade: 'Class 12' }),
    makePaper({ id: 'wrong-board', subject: 'Physics', examBoard: 'ICSE', grade: 'Class 10' }),
  ];

  const matched = filterMatchingLibraryPapers(papers, baseConfig);
  assert.deepEqual(
    matched.map((p) => p.id),
    ['match-1', 'match-2']
  );
});

test('Predictor 2: computeHistoricalAnalytics computes factual counts and marks insufficientData honestly when empty', () => {
  const emptyAnalytics = computeHistoricalAnalytics([], []);
  assert.equal(emptyAnalytics.totalLibraryPapersForFilter, 0);
  assert.equal(emptyAnalytics.totalQuestionsAnalyzed, 0);
  assert.equal(emptyAnalytics.insufficientData, true);
  assert.ok(emptyAnalytics.insufficientDataReason?.includes('No matching Community PYQs'));

  const evidence: ExtractedPyqEvidence[] = [
    {
      paperId: 'p-2023',
      title: 'CBSE Physics 2023',
      examBoard: 'CBSE',
      grade: 'Class 12',
      subject: 'Physics',
      year: 2023,
      totalMarks: 70,
      sourceKind: 'structured',
      questions: [
        {
          text: 'State Gauss Law in electrostatics.',
          marks: 2,
          type: 'Very Short Answer',
          chapter: 'Electrostatics',
          topics: ['Gauss Law'],
        },
        {
          text: 'Choose correct SI unit of electric flux.',
          marks: 1,
          type: 'MCQ',
          chapter: 'Electrostatics',
          topics: ['Electric Flux'],
        },
      ],
      topicsDetected: ['Gauss Law', 'Electric Flux'],
      rawTextSnippet: '',
    },
    {
      paperId: 'p-2024',
      title: 'CBSE Physics 2024',
      examBoard: 'CBSE',
      grade: 'Class 12',
      subject: 'Physics',
      year: 2024,
      totalMarks: 70,
      sourceKind: 'pdf_extracted',
      questions: [
        {
          text: 'Derive lens maker formula.',
          marks: 5,
          type: 'Long Answer',
          chapter: 'Ray Optics',
          topics: ['Lens Maker Formula', 'Gauss Law'],
        },
      ],
      topicsDetected: ['Lens Maker Formula', 'Gauss Law'],
      rawTextSnippet: '',
    },
  ];

  const analytics = computeHistoricalAnalytics(evidence, []);
  assert.equal(analytics.insufficientData, false);
  assert.equal(analytics.totalLibraryPapersForFilter, 2);
  assert.equal(analytics.structuredPapersCount, 1);
  assert.equal(analytics.extractedFilesCount, 1);
  assert.equal(analytics.totalQuestionsAnalyzed, 3);
  assert.deepEqual(analytics.yearsCovered, [2023, 2024]);
  assert.equal(analytics.chapterStats[0].chapter, 'Electrostatics');
  assert.equal(analytics.chapterStats[0].historicalQuestionCount, 2);
  assert.equal(analytics.repeatedConceptSignals[0].concept, 'Gauss Law');
  assert.equal(analytics.repeatedConceptSignals[0].occurrences, 2);
});

test('Predictor 3: extractStructuredQuestionsFromPaper and computeLibraryOverviewStats work accurately', () => {
  const paper = makePaper({
    sections: [
      {
        id: 'sec-a',
        name: 'Section A',
        title: 'MCQ Section',
        instructions: 'Choose one option',
        totalMarks: 2,
        questions: [
          {
            id: 'q1',
            number: 1,
            section: 'Current Electricity',
            text: 'What is Ohm law?',
            marks: 1,
            type: 'mcq',
          },
          {
            id: 'q2',
            number: 2,
            section: 'Magnetism',
            text: 'Numerical on Biot Savart law',
            marks: 3,
            type: 'numerical',
          },
        ],
      },
    ],
  });

  const extracted = extractStructuredQuestionsFromPaper(paper);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].type, 'MCQ');
  assert.equal(extracted[1].type, 'Numerical / Application');

  const stats = computeLibraryOverviewStats([
    paper,
    makePaper({ id: 'p-chem', subject: 'Chemistry', year: 2022, examBoard: 'ICSE' }),
  ]);
  assert.equal(stats.totalPapers, 2);
  assert.equal(stats.totalSubjects, 2);
  assert.equal(stats.latestYear, 2024);
  assert.equal(stats.oldestYear, 2022);
});

test('Predictor 4: Server-side Gemini security, Node 22 compatibility, and Supabase RLS migration integrity', () => {
  const migrationPath = path.join(ROOT, 'supabase/migrations/20261130_ai_exam_predictor_schema.sql');
  const migrationSql = fs.readFileSync(migrationPath, 'utf8');

  for (const table of [
    'public.exam_predictions',
    'public.predicted_papers',
    'public.exam_study_plans',
    'public.mock_test_attempts',
    'public.predictor_materials',
  ]) {
    assert.ok(migrationSql.includes(table), `Missing table ${table} in migration SQL`);
  }
  assert.ok(migrationSql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migrationSql.includes('user_id = (SELECT auth.uid())'));
  assert.ok(migrationSql.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document'));

  // Verify no GEMINI_API_KEY leaks in client src/
  const srcDir = path.join(ROOT, 'src');
  const walkFiles = (dir: string): string[] => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return entries.flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walkFiles(full) : [full];
    });
  };
  const clientFiles = walkFiles(srcDir);
  for (const file of clientFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes('GEMINI_API_KEY'), `Client file ${file} must never reference GEMINI_API_KEY`);
    assert.ok(!content.includes('@google/genai'), `Client file ${file} must never import @google/genai`);
  }

  // Verify server modules avoid TypeScript enum for Node 22 native execution
  for (const serverFile of ['server.ts', 'server/geminiPredictor.ts']) {
    const content = fs.readFileSync(path.join(ROOT, serverFile), 'utf8');
    assert.ok(!/\benum\s+[A-Za-z0-9_]+/.test(content), `${serverFile} must not declare TypeScript enums`);
    assert.ok(!content.includes('gemini-1.5') && !content.includes('gemini-2.0'), 'Deprecated Gemini models prohibited');
  }

  const serverTs = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.ok(serverTs.includes('/api/predictor/assistant'), 'Server must expose /api/predictor/assistant route');
  const geminiMod = fs.readFileSync(path.join(ROOT, 'server/geminiPredictor.ts'), 'utf8');
  assert.ok(geminiMod.includes('answerExamAssistantQuestion'), 'geminiPredictor must export answerExamAssistantQuestion');
});

test('Predictor 5: buildPredictionFingerprint, session cache, and difficulty/smartRecommendations payload support', () => {
  const fpA = buildPredictionFingerprint(baseConfig, ['p2', 'p1'], ['m1']);
  const fpB = buildPredictionFingerprint(baseConfig, ['p1', 'p2'], ['m1']);
  assert.equal(fpA, fpB, 'Fingerprint must be deterministic regardless of paper ID order');

  const fpChanged = buildPredictionFingerprint(
    { ...baseConfig, subject: 'Chemistry' },
    ['p1', 'p2'],
    ['m1']
  );
  assert.notEqual(fpA, fpChanged, 'Fingerprint must change when subject changes');

  // Provide lightweight sessionStorage polyfill in Node test runtime
  const store = new Map<string, string>();
  (globalThis as any).sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  };

  const samplePayload: ExamPredictionPayload = {
    executiveSummary: 'Electrostatics and Optics dominate recent trends.',
    evidenceCoverageNote: '2 papers analyzed',
    disclaimer: 'Practice guide only.',
    patternComparisonInsight: 'More application questions recently.',
    difficultyBreakdown: { Easy: 2, Medium: 3, Hard: 1 },
    smartRecommendations: [
      {
        title: 'Master Gauss Law Applications',
        chapter: 'Electrostatics',
        reason: 'High recurring frequency across 2023 and 2024.',
        urgency: 'High',
        actionType: 'revise',
      },
    ],
    highPriorityChapters: [],
    importantTopics: [],
    frequentlyRepeatedQuestions: [],
    expectedFormatsSummary: [],
    predictedQuestions: [],
    aiEstimatedMarksDistribution: [],
  };

  const emptyAnalytics = computeHistoricalAnalytics([], []);
  setCachedPredictionPayload(fpA, samplePayload, emptyAnalytics);
  const hit = getCachedPredictionPayload(fpA);
  assert.ok(hit, 'Expected session cache hit for matching fingerprint');
  assert.equal(hit?.predictions.difficultyBreakdown?.Medium, 3);
  assert.equal(hit?.predictions.smartRecommendations?.[0].chapter, 'Electrostatics');
  assert.equal(getCachedPredictionPayload(fpChanged), null);
});
