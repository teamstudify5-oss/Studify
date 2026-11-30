import { Paper } from '../types';
import { supabaseStorage, COMMUNITY_BUCKET } from './supabaseStorage';
import {
  ChapterHistoricalStat,
  ExamPredictionConfig,
  ExamPredictionPayload,
  ExtractedPyqEvidence,
  ExtractedPyqQuestion,
  HistoricalPyqAnalytics,
  QuestionCategoryType,
  QuestionTypeStat,
  UploadedStudyMaterial,
  YearTrendPoint,
} from '../types/predictor';

const PYQ_EXTRACTION_CACHE_KEY = 'studify_pyq_extraction_cache_v1';
const PREDICTION_RESULT_CACHE_KEY = 'studify_prediction_result_cache_v1';

interface CachedExtraction {
  updatedAt?: string;
  evidence: ExtractedPyqEvidence;
}

function getExtractionCache(): Record<string, CachedExtraction> {
  try {
    const raw = sessionStorage.getItem(PYQ_EXTRACTION_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, CachedExtraction>) : {};
  } catch {
    return {};
  }
}

function saveExtractionCache(cache: Record<string, CachedExtraction>) {
  try {
    sessionStorage.setItem(PYQ_EXTRACTION_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

export function buildPredictionFingerprint(
  config: ExamPredictionConfig,
  matchedPaperIds: string[],
  includedMaterialIds: string[]
): string {
  return JSON.stringify({
    b: config.examBoard,
    g: config.grade,
    s: config.subject.trim().toLowerCase(),
    y: config.academicYear,
    t: config.examType,
    m: config.totalMarks,
    c: [...config.selectedChapters].sort(),
    syl: config.syllabusText.trim(),
    add: config.additionalInfo.trim(),
    p: [...matchedPaperIds].sort(),
    u: [...includedMaterialIds].sort(),
  });
}

export function getCachedPredictionPayload(
  fingerprint: string
): { predictions: ExamPredictionPayload; analysis: HistoricalPyqAnalytics } | null {
  try {
    const raw = sessionStorage.getItem(PREDICTION_RESULT_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<
      string,
      { savedAt: number; predictions: ExamPredictionPayload; analysis: HistoricalPyqAnalytics }
    >;
    const entry = map[fingerprint];
    if (!entry) return null;
    // Valid for 30 minutes within session
    if (Date.now() - entry.savedAt > 30 * 60 * 1000) return null;
    return { predictions: entry.predictions, analysis: entry.analysis };
  } catch {
    return null;
  }
}

export function setCachedPredictionPayload(
  fingerprint: string,
  predictions: ExamPredictionPayload,
  analysis: HistoricalPyqAnalytics
): void {
  try {
    const raw = sessionStorage.getItem(PREDICTION_RESULT_CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const keys = Object.keys(map);
    if (keys.length > 8) {
      delete map[keys[0]];
    }
    map[fingerprint] = { savedAt: Date.now(), predictions, analysis };
    sessionStorage.setItem(PREDICTION_RESULT_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function normalizeQuestionType(rawType?: string, questionText?: string): QuestionCategoryType {
  const t = (rawType || '').toLowerCase();
  const q = (questionText || '').toLowerCase();
  if (t.includes('mcq') || t.includes('multiple')) return 'MCQ';
  if (t.includes('very short') || t === 'vsa') return 'Very Short Answer';
  if (t.includes('case') || t.includes('concept') || q.includes('case study') || q.includes('read the passage')) {
    return 'Conceptual / Case-Based';
  }
  if (t.includes('numerical') || t.includes('application') || t.includes('problem')) {
    return 'Numerical / Application';
  }
  if (t.includes('long') || t === 'la') return 'Long Answer';
  if (t.includes('short') || t === 'sa') return 'Short Answer';
  return 'Short Answer';
}

function normalizeText(value?: string): string {
  return (value || '').trim().toLowerCase();
}

export function filterMatchingLibraryPapers(papers: Paper[], config: ExamPredictionConfig): Paper[] {
  const activePapers = papers.filter(
    (p) => !p.isRemoved && (p.status === 'active' || p.status === 'approved' || !p.status)
  );

  const targetBoard = normalizeText(config.examBoard);
  const targetGrade = normalizeText(config.grade);
  const targetSubject = normalizeText(config.subject);

  return activePapers.filter((paper) => {
    const boardMatch =
      !targetBoard ||
      targetBoard === 'all' ||
      normalizeText(paper.examBoard) === targetBoard ||
      normalizeText(paper.examBoard).includes(targetBoard);

    const gradeMatch =
      !targetGrade ||
      targetGrade === 'all' ||
      normalizeText(paper.grade) === targetGrade ||
      normalizeText(paper.grade).includes(targetGrade);

    const subjectStr = normalizeText(paper.subject);
    const subjectMatch =
      !targetSubject ||
      (subjectStr && subjectStr !== 'general'
        ? subjectStr === targetSubject ||
          subjectStr.includes(targetSubject) ||
          targetSubject.includes(subjectStr)
        : normalizeText(paper.title).includes(targetSubject));

    return boardMatch && gradeMatch && subjectMatch;
  });
}

export function extractStructuredQuestionsFromPaper(paper: Paper): ExtractedPyqQuestion[] {
  const collected: ExtractedPyqQuestion[] = [];
  if (!Array.isArray(paper.sections)) return collected;

  for (const section of paper.sections) {
    if (!section || !Array.isArray(section.questions)) continue;
    for (const q of section.questions) {
      if (!q || !q.text) continue;
      collected.push({
        text: q.text.trim(),
        marks: Math.max(1, Number(q.marks) || 1),
        type: normalizeQuestionType(q.type || section.title, q.text),
        chapter: (paper.chapter || q.section || section.title || section.name || 'General').trim(),
        topics: q.section ? [q.section.trim()] : [],
      });
    }
  }
  return collected;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function gatherPyqEvidence(
  matchedPapers: Paper[],
  options: {
    extractAttachedFiles: boolean;
    maxFileExtractions?: number;
    onProgress?: (message: string) => void;
  }
): Promise<ExtractedPyqEvidence[]> {
  const results: ExtractedPyqEvidence[] = [];
  const cache = getExtractionCache();
  let fileExtractionsRemaining = options.maxFileExtractions ?? 5;

  const sorted = [...matchedPapers].sort((a, b) => (b.year || 0) - (a.year || 0));

  const extractSinglePaper = async (paper: Paper, shouldExtractFile: boolean): Promise<ExtractedPyqEvidence> => {
    const structuredQuestions = extractStructuredQuestionsFromPaper(paper);
    if (structuredQuestions.length > 0) {
      const topics = Array.from(
        new Set(
          [
            ...(paper.tags || []),
            ...(paper.chapter ? [paper.chapter] : []),
            ...structuredQuestions.flatMap((q) => q.topics),
          ].filter(Boolean)
        )
      );

      return {
        paperId: paper.id,
        title: paper.title,
        examBoard: paper.examBoard,
        grade: paper.grade,
        subject: paper.subject,
        year: paper.year,
        totalMarks: paper.totalMarks || 0,
        sourceKind: 'structured',
        questions: structuredQuestions,
        topicsDetected: topics,
        rawTextSnippet: structuredQuestions
          .slice(0, 8)
          .map((q, idx) => `Q${idx + 1} (${q.marks}M): ${q.text}`)
          .join('\n'),
      };
    }

    const cached = cache[paper.id];
    if (cached && cached.updatedAt === paper.submittedAt) {
      return cached.evidence;
    }

    const hasFileAttachment = Boolean(
      paper.filePath || paper.fileUrl || paper.imagePaths?.length || paper.imageUrls?.length
    );

    if (shouldExtractFile && hasFileAttachment) {
      try {
        const filesToSend: Array<{ mimeType: string; base64Data: string }> = [];
        let accessFailureReason = '';

        if (paper.isImageBased && (paper.imagePaths?.length || paper.imageUrls?.length)) {
          const paths = (paper.imagePaths && paper.imagePaths.length > 0
            ? paper.imagePaths
            : paper.imageUrls || []
          ).slice(0, 4);

          const downloaded = await Promise.all(
            paths.map((imgRef) => supabaseStorage.downloadStorageBlob(imgRef, COMMUNITY_BUCKET))
          );
          for (const dl of downloaded) {
            if (dl.blob && dl.blob.size <= 6 * 1024 * 1024) {
              const base64Data = await blobToBase64(dl.blob);
              filesToSend.push({
                mimeType: dl.contentType || 'image/jpeg',
                base64Data,
              });
            } else if (dl.error) {
              accessFailureReason = dl.error.message;
            }
          }
        } else {
          const ref = paper.filePath || paper.fileUrl;
          if (ref) {
            const dl = await supabaseStorage.downloadStorageBlob(ref, COMMUNITY_BUCKET);
            if (dl.blob) {
              if (dl.blob.size > 14 * 1024 * 1024) {
                accessFailureReason = 'PDF file exceeds 14 MB automated reader limit.';
              } else {
                const base64Data = await blobToBase64(dl.blob);
                filesToSend.push({
                  mimeType: dl.contentType || 'application/pdf',
                  base64Data,
                });
              }
            } else if (dl.error) {
              accessFailureReason = dl.error.message;
            }
          }
        }

        if (filesToSend.length === 0) {
          return {
            paperId: paper.id,
            title: paper.title,
            examBoard: paper.examBoard,
            grade: paper.grade,
            subject: paper.subject,
            year: paper.year,
            totalMarks: paper.totalMarks || 0,
            sourceKind: 'inaccessible',
            extractionNote: accessFailureReason || 'File could not be accessed from storage; metadata only used.',
            questions: [],
            topicsDetected: [paper.chapter, ...(paper.tags || [])].filter(Boolean) as string[],
            rawTextSnippet: paper.description || '',
          };
        }

        const resp = await fetch('/api/predictor/extract-pyq', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paperTitle: paper.title,
            subject: paper.subject,
            examBoard: paper.examBoard,
            grade: paper.grade,
            year: paper.year,
            files: filesToSend,
          }),
        });

        if (!resp.ok) {
          const errJson = await resp.json().catch(() => ({}));
          return {
            paperId: paper.id,
            title: paper.title,
            examBoard: paper.examBoard,
            grade: paper.grade,
            subject: paper.subject,
            year: paper.year,
            totalMarks: paper.totalMarks || 0,
            sourceKind: 'metadata_only',
            extractionNote: errJson.error || 'Document OCR unavailable; metadata included.',
            questions: [],
            topicsDetected: [paper.chapter, ...(paper.tags || [])].filter(Boolean) as string[],
            rawTextSnippet: paper.description || '',
          };
        }

        const extracted = await resp.json();
        const questions: ExtractedPyqQuestion[] = Array.isArray(extracted.questions)
          ? extracted.questions.map((q: any) => ({
              text: String(q.text || '').trim(),
              marks: Math.max(1, Number(q.marks) || 1),
              type: normalizeQuestionType(q.type, q.text),
              chapter: String(q.chapter || paper.chapter || 'General').trim(),
              topics: Array.isArray(q.topics) ? q.topics.map(String) : [],
            }))
          : [];

        const evidence: ExtractedPyqEvidence = {
          paperId: paper.id,
          title: paper.title,
          examBoard: paper.examBoard,
          grade: paper.grade,
          subject: paper.subject,
          year: paper.year,
          totalMarks: paper.totalMarks || 0,
          sourceKind:
            extracted.accessible && questions.length > 0
              ? paper.isImageBased
                ? 'image_extracted'
                : 'pdf_extracted'
              : 'metadata_only',
          extractionNote: extracted.extractionNote,
          questions,
          topicsDetected: Array.from(
            new Set([
              ...(Array.isArray(extracted.topicsDetected) ? extracted.topicsDetected : []),
              ...(paper.chapter ? [paper.chapter] : []),
              ...(paper.tags || []),
            ].filter(Boolean))
          ),
          rawTextSnippet: extracted.rawTextSnippet || paper.description || '',
        };

        cache[paper.id] = {
          updatedAt: paper.submittedAt,
          evidence,
        };
        saveExtractionCache(cache);
        return evidence;
      } catch (err) {
        return {
          paperId: paper.id,
          title: paper.title,
          examBoard: paper.examBoard,
          grade: paper.grade,
          subject: paper.subject,
          year: paper.year,
          totalMarks: paper.totalMarks || 0,
          sourceKind: 'inaccessible',
          extractionNote: err instanceof Error ? err.message : 'File extraction failed.',
          questions: [],
          topicsDetected: [paper.chapter, ...(paper.tags || [])].filter(Boolean) as string[],
          rawTextSnippet: paper.description || '',
        };
      }
    }

    return {
      paperId: paper.id,
      title: paper.title,
      examBoard: paper.examBoard,
      grade: paper.grade,
      subject: paper.subject,
      year: paper.year,
      totalMarks: paper.totalMarks || 0,
      sourceKind: 'metadata_only',
      extractionNote: hasFileAttachment
        ? 'Included via paper metadata & tags (file attachment not deep-scanned in this pass).'
        : 'Metadata & description analyzed.',
      questions: [],
      topicsDetected: [paper.chapter, ...(paper.tags || [])].filter(Boolean) as string[],
      rawTextSnippet: paper.description || '',
    };
  };

  // Assign extraction slots upfront so we can process in fast parallel batches of 3
  const tasks: Array<{ paper: Paper; shouldExtract: boolean }> = sorted.map((paper) => {
    const hasStructured = extractStructuredQuestionsFromPaper(paper).length > 0;
    const isCached = Boolean(cache[paper.id] && cache[paper.id].updatedAt === paper.submittedAt);
    const hasAttachment = Boolean(
      paper.filePath || paper.fileUrl || paper.imagePaths?.length || paper.imageUrls?.length
    );
    let shouldExtract = false;
    if (!hasStructured && !isCached && options.extractAttachedFiles && hasAttachment && fileExtractionsRemaining > 0) {
      shouldExtract = true;
      fileExtractionsRemaining -= 1;
    }
    return { paper, shouldExtract };
  });

  const extractionCount = tasks.filter((t) => t.shouldExtract).length;
  if (extractionCount > 0) {
    options.onProgress?.(`Analyzing ${extractionCount} attached PYQ paper(s) in parallel...`);
  }

  for (let i = 0; i < tasks.length; i += 3) {
    const batch = tasks.slice(i, i + 3);
    const batchResults = await Promise.all(
      batch.map((t) => extractSinglePaper(t.paper, t.shouldExtract))
    );
    results.push(...batchResults);
  }

  return results;
}

export function computeHistoricalAnalytics(
  evidences: ExtractedPyqEvidence[],
  uploadedMaterials: UploadedStudyMaterial[] = []
): HistoricalPyqAnalytics {
  const totalLibraryPapersForFilter = evidences.length;
  const structuredPapersCount = evidences.filter((e) => e.sourceKind === 'structured').length;
  const extractedFilesCount = evidences.filter(
    (e) => e.sourceKind === 'pdf_extracted' || e.sourceKind === 'image_extracted'
  ).length;
  const metadataOnlyCount = evidences.filter((e) => e.sourceKind === 'metadata_only').length;
  const inaccessibleCount = evidences.filter((e) => e.sourceKind === 'inaccessible').length;

  const totalQuestionsAnalyzed = evidences.reduce((sum, e) => sum + e.questions.length, 0);
  const yearsCovered = Array.from(new Set(evidences.map((e) => e.year).filter((y) => y > 0))).sort(
    (a, b) => a - b
  );

  // Year trends
  const yearMap = new Map<number, YearTrendPoint>();
  for (const item of evidences) {
    if (!item.year) continue;
    const existing = yearMap.get(item.year) || {
      year: item.year,
      paperCount: 0,
      totalQuestionsAnalyzed: 0,
      avgMarks: 0,
      mcqCount: 0,
      subjectiveCount: 0,
      numericalCount: 0,
      caseStudyCount: 0,
    };

    const prevWeight = existing.paperCount;
    existing.paperCount += 1;
    existing.avgMarks = Math.round(
      (existing.avgMarks * prevWeight + (item.totalMarks || 0)) / existing.paperCount
    );
    existing.totalQuestionsAnalyzed += item.questions.length;

    for (const q of item.questions) {
      if (q.type === 'MCQ') existing.mcqCount += 1;
      else if (q.type === 'Numerical / Application') existing.numericalCount += 1;
      else if (q.type === 'Conceptual / Case-Based') existing.caseStudyCount += 1;
      else existing.subjectiveCount += 1;
    }

    yearMap.set(item.year, existing);
  }
  const yearTrends = Array.from(yearMap.values()).sort((a, b) => a.year - b.year);

  // Chapter historical stats (from real extracted/structured questions OR paper chapter metadata)
  const chapterAcc = new Map<
    string,
    {
      qCount: number;
      papers: Set<string>;
      years: Set<number>;
      marks: number;
      types: Map<string, number>;
    }
  >();

  for (const item of evidences) {
    if (item.questions.length > 0) {
      for (const q of item.questions) {
        const ch = (q.chapter || 'General').trim();
        const entry = chapterAcc.get(ch) || {
          qCount: 0,
          papers: new Set<string>(),
          years: new Set<number>(),
          marks: 0,
          types: new Map<string, number>(),
        };
        entry.qCount += 1;
        entry.papers.add(item.paperId);
        if (item.year) entry.years.add(item.year);
        entry.marks += q.marks || 1;
        entry.types.set(q.type, (entry.types.get(q.type) || 0) + 1);
        chapterAcc.set(ch, entry);
      }
    } else if (item.topicsDetected.length > 0) {
      for (const topic of item.topicsDetected.slice(0, 3)) {
        const ch = topic.trim();
        const entry = chapterAcc.get(ch) || {
          qCount: 0,
          papers: new Set<string>(),
          years: new Set<number>(),
          marks: 0,
          types: new Map<string, number>(),
        };
        entry.papers.add(item.paperId);
        if (item.year) entry.years.add(item.year);
        chapterAcc.set(ch, entry);
      }
    }
  }

  const chapterStats: ChapterHistoricalStat[] = Array.from(chapterAcc.entries())
    .map(([chapter, data]) => {
      const sortedTypes = Array.from(data.types.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([t]) => t);

      const denom = totalQuestionsAnalyzed > 0 ? totalQuestionsAnalyzed : Math.max(1, totalLibraryPapersForFilter);
      const numerator = totalQuestionsAnalyzed > 0 ? data.qCount : data.papers.size;

      return {
        chapter,
        historicalQuestionCount: data.qCount,
        papersAppearedCount: data.papers.size,
        frequencyPercent: Math.round((numerator / denom) * 100),
        yearsAppeared: Array.from(data.years).sort((a, b) => b - a),
        historicalMarksTotal: data.marks,
        dominantQuestionTypes: sortedTypes,
      };
    })
    .sort((a, b) => b.historicalQuestionCount - a.historicalQuestionCount || b.papersAppearedCount - a.papersAppearedCount);

  // Question type distribution
  const typeCounts = new Map<string, number>();
  for (const item of evidences) {
    for (const q of item.questions) {
      typeCounts.set(q.type, (typeCounts.get(q.type) || 0) + 1);
    }
  }
  const questionTypeDistribution: QuestionTypeStat[] = Array.from(typeCounts.entries())
    .map(([type, count]) => ({
      type,
      count,
      percentage: totalQuestionsAnalyzed > 0 ? Math.round((count / totalQuestionsAnalyzed) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  // Repeated concepts from topicsDetected across multiple papers
  const conceptMap = new Map<string, { years: Set<number>; papers: Set<string> }>();
  for (const item of evidences) {
    const uniquePaperTopics = new Set(
      [
        ...item.topicsDetected,
        ...item.questions.flatMap((q) => q.topics),
      ]
        .map((t) => t.trim())
        .filter((t) => t.length >= 3)
    );
    for (const topic of uniquePaperTopics) {
      const prev = conceptMap.get(topic) || { years: new Set<number>(), papers: new Set<string>() };
      if (item.year) prev.years.add(item.year);
      prev.papers.add(item.title);
      conceptMap.set(topic, prev);
    }
  }

  const repeatedConceptSignals = Array.from(conceptMap.entries())
    .filter(([, data]) => data.papers.size >= 1)
    .map(([concept, data]) => ({
      concept,
      occurrences: data.papers.size,
      years: Array.from(data.years).sort((a, b) => b - a),
      supportingPaperTitles: Array.from(data.papers).slice(0, 5),
    }))
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, 12);

  // Older vs newer comparison computed strictly from factual yearTrends
  let olderVsNewerSummary = 'Not enough multi-year papers to compare older vs. recent patterns.';
  if (yearTrends.length >= 2) {
    const mid = Math.floor(yearTrends.length / 2);
    const older = yearTrends.slice(0, mid);
    const newer = yearTrends.slice(mid);
    const olderRange = `${older[0].year}${older.length > 1 ? `–${older[older.length - 1].year}` : ''}`;
    const newerRange = `${newer[0].year}${newer.length > 1 ? `–${newer[newer.length - 1].year}` : ''}`;
    const olderMcq = older.reduce((s, y) => s + y.mcqCount, 0);
    const newerMcq = newer.reduce((s, y) => s + y.mcqCount, 0);
    const olderCase = older.reduce((s, y) => s + y.caseStudyCount, 0);
    const newerCase = newer.reduce((s, y) => s + y.caseStudyCount, 0);
    olderVsNewerSummary = `Across ${yearTrends.length} distinct exam years (${olderRange} vs. ${newerRange}): observed ${olderMcq} → ${newerMcq} objective/MCQ items and ${olderCase} → ${newerCase} conceptual/case-based items in analyzed questions.`;
  }

  const includedMaterialsCount = uploadedMaterials.filter((m) => m.included && m.extractionStatus === 'extracted').length;
  const insufficientData = totalLibraryPapersForFilter === 0 && includedMaterialsCount === 0;
  let insufficientDataReason: string | undefined;
  if (insufficientData) {
    insufficientDataReason =
      'No matching Community PYQs were found in STUDIFY for this exact filter and no personal study materials were uploaded. Predictions below rely on board syllabus blueprints unless you upload notes/PYQs or broaden filters.';
  } else if (totalQuestionsAnalyzed === 0) {
    insufficientDataReason =
      'Matching PYQs currently have metadata only (no readable question text extracted). Upload a syllabus/sample paper or select PDFs with extractable text for deeper question-level analytics.';
  }

  return {
    totalLibraryPapersForFilter,
    structuredPapersCount,
    extractedFilesCount,
    metadataOnlyCount,
    inaccessibleCount,
    totalQuestionsAnalyzed,
    yearsCovered,
    insufficientData,
    insufficientDataReason,
    olderVsNewerSummary,
    yearTrends,
    chapterStats,
    questionTypeDistribution,
    repeatedConceptSignals,
  };
}

export function computeLibraryOverviewStats(papers: Paper[]) {
  const active = papers.filter((p) => !p.isRemoved && (p.status === 'active' || p.status === 'approved' || !p.status));
  const bySubjectMap = new Map<string, { subject: string; count: number; years: Set<number>; boards: Set<string> }>();
  const byBoardMap = new Map<string, number>();

  for (const p of active) {
    const subj = p.subject || 'General';
    const prev = bySubjectMap.get(subj) || {
      subject: subj,
      count: 0,
      years: new Set<number>(),
      boards: new Set<string>(),
    };
    prev.count += 1;
    if (p.year) prev.years.add(p.year);
    if (p.examBoard) prev.boards.add(p.examBoard);
    bySubjectMap.set(subj, prev);

    const b = p.examBoard || 'Other';
    byBoardMap.set(b, (byBoardMap.get(b) || 0) + 1);
  }

  const subjects = Array.from(bySubjectMap.values())
    .map((s) => ({
      subject: s.subject,
      paperCount: s.count,
      yearCount: s.years.size,
      boards: Array.from(s.boards),
    }))
    .sort((a, b) => b.paperCount - a.paperCount);

  const boards = Array.from(byBoardMap.entries())
    .map(([board, count]) => ({ board, count }))
    .sort((a, b) => b.count - a.count);

  const years = Array.from(new Set(active.map((p) => p.year).filter(Boolean))).sort((a, b) => b - a);

  return {
    totalPapers: active.length,
    totalSubjects: subjects.length,
    totalBoards: boards.length,
    latestYear: years[0] || null,
    oldestYear: years[years.length - 1] || null,
    subjects,
    boards,
  };
}
