import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import mammoth from 'mammoth';

export const PREDICTOR_MODEL = 'gemini-4-hydrogen';

const MAX_TEXT_CHARS = 18000;
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
]);

export function getGeminiConfigStatus(): { aiConfigured: boolean; model: string } {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  const isConfigured =
    Boolean(key) &&
    key !== 'MY_GEMINI_API_KEY' &&
    key !== 'YOUR_GEMINI_API_KEY' &&
    !key.startsWith('placeholder');
  return {
    aiConfigured: isConfigured,
    model: PREDICTOR_MODEL,
  };
}

function createAiClient(): GoogleGenAI {
  const status = getGeminiConfigStatus();
  if (!status.aiConfigured) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to your environment variables to enable AI exam predictions.'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = 'MISSING_GEMINI_API_KEY';
    throw err;
  }

  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function safeParseJson<T>(raw: string | undefined): T {
  if (!raw || !raw.trim()) {
    throw new Error('The AI service returned an empty response.');
  }
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

function truncateText(value: string, limit = MAX_TEXT_CHARS): string {
  const trimmed = (value || '').trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit)}\n\n[Truncated after ${limit} characters]`;
}

function normalizeMimeType(mimeType: string, fileName: string): string {
  const lowerMime = (mimeType || '').toLowerCase().trim();
  const lowerName = (fileName || '').toLowerCase().trim();
  if (lowerMime === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_UPLOAD_MIMES.has(lowerMime)) return lowerMime;
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.md')) return 'text/markdown';
  if (lowerName.endsWith('.txt')) return 'text/plain';
  return lowerMime;
}

export async function extractMaterialContent(input: {
  fileName: string;
  mimeType: string;
  base64Data: string;
  materialType?: string;
}): Promise<{
  text: string;
  summary: string;
  topicsDetected: string[];
  questionCountEstimate: number;
  warning?: string;
}> {
  const mime = normalizeMimeType(input.mimeType, input.fileName);
  if (!ALLOWED_UPLOAD_MIMES.has(mime)) {
    const err = new Error(
      `Unsupported file format (${mime || input.fileName}). Supported formats: PDF, DOCX, PNG, JPG, WEBP, TXT, MD.`
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const buffer = Buffer.from(input.base64Data, 'base64');
  if (!buffer.length) {
    const err = new Error('Uploaded file appears to be empty.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  // 1. Plain text / Markdown extraction directly on server
  if (mime === 'text/plain' || mime === 'text/markdown') {
    const rawText = truncateText(buffer.toString('utf8'));
    if (!rawText) {
      throw Object.assign(new Error('No readable text found in uploaded text file.'), { statusCode: 400 });
    }
    return {
      text: rawText,
      summary: rawText.slice(0, 260) + (rawText.length > 260 ? '...' : ''),
      topicsDetected: inferBasicTopicsFromText(rawText),
      questionCountEstimate: estimateQuestionCount(rawText),
    };
  }

  // 2. DOCX extraction via mammoth on server
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const result = await mammoth.extractRawText({ buffer });
    const rawText = truncateText(result.value || '');
    if (!rawText) {
      throw Object.assign(new Error('Could not extract readable text from this DOCX file.'), { statusCode: 400 });
    }
    return {
      text: rawText,
      summary: rawText.slice(0, 260) + (rawText.length > 260 ? '...' : ''),
      topicsDetected: inferBasicTopicsFromText(rawText),
      questionCountEstimate: estimateQuestionCount(rawText),
    };
  }

  // 3. PDF or Image multimodal extraction via Gemini
  const ai = createAiClient();
  const response = await ai.models.generateContent({
    model: PREDICTOR_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mime,
            data: input.base64Data,
          },
        },
        {
          text: `Read this educational document (${input.fileName}, type: ${input.materialType || 'study_material'}).
Extract all readable text, syllabus headings, topics, and question items faithfully.
Do NOT invent content that is not visible in the document.
Return JSON matching the schema.`,
        },
      ],
    },
    config: {
      systemInstruction:
        'You are an accurate academic OCR and curriculum extractor. Extract only what is visibly present in the provided PDF or image.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          extractedText: { type: Type.STRING },
          summary: { type: Type.STRING },
          topicsDetected: { type: Type.ARRAY, items: { type: Type.STRING } },
          questionCountEstimate: { type: Type.INTEGER },
          warning: { type: Type.STRING },
        },
        required: ['extractedText', 'summary', 'topicsDetected', 'questionCountEstimate'],
      },
    },
  });

  const parsed = safeParseJson<{
    extractedText: string;
    summary: string;
    topicsDetected: string[];
    questionCountEstimate: number;
    warning?: string;
  }>(response.text);

  return {
    text: truncateText(parsed.extractedText || ''),
    summary: parsed.summary || '',
    topicsDetected: Array.isArray(parsed.topicsDetected) ? parsed.topicsDetected.slice(0, 20) : [],
    questionCountEstimate: Math.max(0, Number(parsed.questionCountEstimate) || 0),
    warning: parsed.warning || undefined,
  };
}

export async function extractPyqFileQuestions(input: {
  paperTitle: string;
  subject: string;
  examBoard: string;
  grade: string;
  year: number;
  files: Array<{ mimeType: string; base64Data: string }>;
}): Promise<{
  accessible: boolean;
  extractionNote?: string;
  questions: Array<{
    text: string;
    marks: number;
    type: string;
    chapter: string;
    topics: string[];
  }>;
  topicsDetected: string[];
  rawTextSnippet: string;
}> {
  if (!input.files || input.files.length === 0) {
    return {
      accessible: false,
      extractionNote: 'No attached PDF or image pages were available for extraction.',
      questions: [],
      topicsDetected: [],
      rawTextSnippet: '',
    };
  }

  const ai = createAiClient();
  const parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> = [];

  for (const file of input.files.slice(0, 6)) {
    const mime = normalizeMimeType(file.mimeType, 'page.pdf');
    if (
      mime === 'application/pdf' ||
      mime === 'image/png' ||
      mime === 'image/jpeg' ||
      mime === 'image/webp'
    ) {
      parts.push({
        inlineData: {
          mimeType: mime,
          data: file.base64Data,
        },
      });
    }
  }

  if (parts.length === 0) {
    return {
      accessible: false,
      extractionNote: 'Unsupported attachment MIME format for automated PYQ reading.',
      questions: [],
      topicsDetected: [],
      rawTextSnippet: '',
    };
  }

  parts.push({
    text: `Inspect this Previous Year Question Paper:
Title: ${input.paperTitle}
Board: ${input.examBoard} | Class/Level: ${input.grade} | Subject: ${input.subject} | Year: ${input.year}

Extract the real questions printed on these pages along with each question's marks, question type (one of: "MCQ", "Very Short Answer", "Short Answer", "Long Answer", "Numerical / Application", "Conceptual / Case-Based"), chapter name, and key topics.
Also provide a concise snippet of readable text and a list of syllabus topics observed.
Only extract questions actually visible in the files.`,
  });

  const response = await ai.models.generateContent({
    model: PREDICTOR_MODEL,
    contents: { parts },
    config: {
      systemInstruction:
        'Extract actual questions from real exam paper files strictly as observed. Never fabricate questions.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          accessible: { type: Type.BOOLEAN },
          extractionNote: { type: Type.STRING },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                text: { type: Type.STRING },
                marks: { type: Type.INTEGER },
                type: { type: Type.STRING },
                chapter: { type: Type.STRING },
                topics: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['text', 'marks', 'type', 'chapter', 'topics'],
            },
          },
          topicsDetected: { type: Type.ARRAY, items: { type: Type.STRING } },
          rawTextSnippet: { type: Type.STRING },
        },
        required: ['accessible', 'questions', 'topicsDetected', 'rawTextSnippet'],
      },
    },
  });

  const parsed = safeParseJson<{
    accessible: boolean;
    extractionNote?: string;
    questions: Array<{
      text: string;
      marks: number;
      type: string;
      chapter: string;
      topics: string[];
    }>;
    topicsDetected: string[];
    rawTextSnippet: string;
  }>(response.text);

  return {
    accessible: Boolean(parsed.accessible),
    extractionNote: parsed.extractionNote,
    questions: Array.isArray(parsed.questions) ? parsed.questions.slice(0, 60) : [],
    topicsDetected: Array.isArray(parsed.topicsDetected) ? parsed.topicsDetected.slice(0, 25) : [],
    rawTextSnippet: truncateText(parsed.rawTextSnippet || '', 2500),
  };
}

export async function generateExamPredictions(input: {
  config: Record<string, unknown>;
  historicalAnalytics: Record<string, unknown>;
  pyqEvidence: Array<Record<string, unknown>>;
  uploadedMaterials: Array<Record<string, unknown>>;
}) {
  const ai = createAiClient();

  const compactPyqs = input.pyqEvidence.slice(0, 24).map((item) => ({
    title: item.title,
    year: item.year,
    examBoard: item.examBoard,
    grade: item.grade,
    totalMarks: item.totalMarks,
    sourceKind: item.sourceKind,
    topicsDetected: item.topicsDetected,
    questions: Array.isArray(item.questions) ? item.questions.slice(0, 25) : [],
    rawTextSnippet: typeof item.rawTextSnippet === 'string' ? item.rawTextSnippet.slice(0, 1200) : '',
  }));

  const compactMaterials = input.uploadedMaterials.slice(0, 8).map((mat) => ({
    fileName: mat.fileName,
    materialType: mat.materialType,
    topicsDetected: mat.topicsDetected,
    extractedText: typeof mat.extractedText === 'string' ? mat.extractedText.slice(0, 3500) : '',
  }));

  const prompt = `Analyze the student's target exam configuration, factual historical PYQ statistics, extracted PYQ evidence, and any personal study materials uploaded by the student.

Target Exam Config:
${JSON.stringify(input.config, null, 2)}

Factual Historical PYQ Statistics (computed directly from database papers):
${JSON.stringify(input.historicalAnalytics, null, 2)}

PYQ Evidence Items (${compactPyqs.length} papers):
${JSON.stringify(compactPyqs, null, 2)}

Student Uploaded Materials (${compactMaterials.length} items):
${JSON.stringify(compactMaterials, null, 2)}

Instructions:
1. Ground every prediction in the actual PYQ evidence, syllabus chapters, and uploaded materials provided above.
2. If historical PYQ evidence is sparse or missing for a chapter, explicitly state in rationale/coverage note that it is an evidence-weighted syllabus estimate rather than claiming repeated past appearances that did not exist in the dataset.
3. For supportingPaperRefs and yearsAppeared, cite ONLY actual paper titles and years present in the PYQ Evidence Items above (or "User Material: <filename>"). If none exist, leave yearsAppeared empty and state "Syllabus & exam pattern basis" in rationale.
4. Generate balanced, realistic predicted questions across these categories:
   - MCQ
   - Very Short Answer
   - Short Answer
   - Long Answer
   - Numerical / Application
   - Conceptual / Case-Based
   Classify every predicted question's difficulty strictly as "Easy", "Medium", or "Hard", and provide concrete smartRecommendations telling the student what to revise first.
5. Always maintain an honest academic framing: these are high-probability practice predictions, never guaranteed exam questions.`;

  const response = await ai.models.generateContent({
    model: PREDICTOR_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a senior academic exam analyst for STUDIFY. Produce rigorous, evidence-grounded exam predictions in valid JSON matching the exact schema. Never fabricate past paper citations.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING },
          evidenceCoverageNote: { type: Type.STRING },
          disclaimer: { type: Type.STRING },
          patternComparisonInsight: { type: Type.STRING },
          highPriorityChapters: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                chapter: { type: Type.STRING },
                historicalQuestionCount: { type: Type.INTEGER },
                historicalFrequencyLabel: { type: Type.STRING },
                estimatedImportancePercent: { type: Type.INTEGER },
                estimatedMarksShare: { type: Type.INTEGER },
                revisionPriority: { type: Type.STRING },
                keySubtopics: { type: Type.ARRAY, items: { type: Type.STRING } },
                patternShiftNote: { type: Type.STRING },
                confidence: { type: Type.STRING },
                supportingPaperRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'chapter',
                'historicalQuestionCount',
                'historicalFrequencyLabel',
                'estimatedImportancePercent',
                'estimatedMarksShare',
                'revisionPriority',
                'keySubtopics',
                'patternShiftNote',
                'confidence',
                'supportingPaperRefs',
              ],
            },
          },
          importantTopics: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                topic: { type: Type.STRING },
                chapter: { type: Type.STRING },
                priority: { type: Type.STRING },
                confidence: { type: Type.STRING },
                estimatedMarks: { type: Type.INTEGER },
                rationale: { type: Type.STRING },
                supportingPaperRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
                yearsAppeared: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                expectedFormats: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'id',
                'topic',
                'chapter',
                'priority',
                'confidence',
                'estimatedMarks',
                'rationale',
                'supportingPaperRefs',
                'yearsAppeared',
                'expectedFormats',
              ],
            },
          },
          frequentlyRepeatedQuestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                questionTheme: { type: Type.STRING },
                chapter: { type: Type.STRING },
                occurrences: { type: Type.INTEGER },
                yearsAppeared: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                supportingPaperRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
                expectedVariation: { type: Type.STRING },
                priority: { type: Type.STRING },
              },
              required: [
                'questionTheme',
                'chapter',
                'occurrences',
                'yearsAppeared',
                'supportingPaperRefs',
                'expectedVariation',
                'priority',
              ],
            },
          },
          expectedFormatsSummary: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                format: { type: Type.STRING },
                estimatedCount: { type: Type.INTEGER },
                estimatedMarks: { type: Type.INTEGER },
                trendNote: { type: Type.STRING },
              },
              required: ['format', 'estimatedCount', 'estimatedMarks', 'trendNote'],
            },
          },
          predictedQuestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                category: { type: Type.STRING },
                questionText: { type: Type.STRING },
                chapter: { type: Type.STRING },
                topic: { type: Type.STRING },
                marks: { type: Type.INTEGER },
                difficulty: { type: Type.STRING },
                priority: { type: Type.STRING },
                confidence: { type: Type.STRING },
                rationale: { type: Type.STRING },
                supportingPaperRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
                yearsAppeared: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                hintOrKeyPoints: { type: Type.STRING },
              },
              required: [
                'id',
                'category',
                'questionText',
                'chapter',
                'topic',
                'marks',
                'difficulty',
                'priority',
                'confidence',
                'rationale',
                'supportingPaperRefs',
                'yearsAppeared',
                'hintOrKeyPoints',
              ],
            },
          },
          difficultyBreakdown: {
            type: Type.OBJECT,
            properties: {
              Easy: { type: Type.INTEGER },
              Medium: { type: Type.INTEGER },
              Hard: { type: Type.INTEGER },
            },
            required: ['Easy', 'Medium', 'Hard'],
          },
          smartRecommendations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                chapter: { type: Type.STRING },
                reason: { type: Type.STRING },
                urgency: { type: Type.STRING },
                actionType: { type: Type.STRING },
              },
              required: ['title', 'chapter', 'reason', 'urgency', 'actionType'],
            },
          },
          aiEstimatedMarksDistribution: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                chapter: { type: Type.STRING },
                estimatedMarks: { type: Type.INTEGER },
                basis: { type: Type.STRING },
              },
              required: ['chapter', 'estimatedMarks', 'basis'],
            },
          },
        },
        required: [
          'executiveSummary',
          'evidenceCoverageNote',
          'disclaimer',
          'patternComparisonInsight',
          'difficultyBreakdown',
          'smartRecommendations',
          'highPriorityChapters',
          'importantTopics',
          'frequentlyRepeatedQuestions',
          'expectedFormatsSummary',
          'predictedQuestions',
          'aiEstimatedMarksDistribution',
        ],
      },
    },
  });

  return safeParseJson<Record<string, unknown>>(response.text);
}

export async function generatePredictedQuestionPaper(input: {
  config: {
    examBoard: string;
    grade: string;
    subject: string;
    academicYear: number;
    examType: string;
    totalMarks: number;
    durationMinutes: number;
    selectedChapters: string[];
    additionalInfo?: string;
  };
  predictionSummary?: Record<string, unknown>;
  paperVariantSeed?: number;
}) {
  const ai = createAiClient();
  const targetTotalMarks = Math.max(10, Math.min(300, Number(input.config.totalMarks) || 80));

  const prompt = `Create a complete, authentic-format AI Practice Question Paper + Answer Key following the exam configuration and topic predictions below.

Configuration:
- Exam Board: ${input.config.examBoard}
- Class / Level: ${input.config.grade}
- Subject: ${input.config.subject}
- Academic Year: ${input.config.academicYear}
- Exam Type: ${input.config.examType}
- EXACT Total Marks Required: ${targetTotalMarks}
- Duration (minutes): ${input.config.durationMinutes || 180}
- Focus Chapters: ${input.config.selectedChapters?.length ? input.config.selectedChapters.join(', ') : 'Full Syllabus'}
- Additional Instructions: ${input.config.additionalInfo || 'Standard board blueprint'}
- Paper Variant Seed: ${input.paperVariantSeed || 1} (vary questions across variants)

Prediction Signals to Prioritize:
${JSON.stringify(input.predictionSummary || {}, null, 2)}

CRITICAL REQUIREMENTS:
1. The sum of marks across ALL questions across ALL sections MUST equal EXACTLY ${targetTotalMarks}.
2. Include realistic sections (e.g., Section A: MCQ 1-mark each, Section B: Very Short Answer 2-mark, Section C: Short Answer 3-mark, Section D: Long Answer 5-mark, Section E: Case-Based / Application 4-mark) adapted to the board and total marks.
3. For every question, include a matching entry in "answerKey" with the same "questionNumber", "marks", "modelAnswer", and "markingSchemePoints".
4. Number questions sequentially from 1..N across the entire paper.
5. Clearly state in "disclaimer" that this is an AI Practice Prediction Paper, not an actual official exam paper.`;

  const response = await ai.models.generateContent({
    model: PREDICTOR_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'You are an experienced board examination paper setter. Generate well-structured exam papers whose question marks add up accurately to the requested totalMarks, paired with complete step-by-step solutions.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          generalInstructions: { type: Type.ARRAY, items: { type: Type.STRING } },
          disclaimer: { type: Type.STRING },
          sections: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                instructions: { type: Type.STRING },
                totalSectionMarks: { type: Type.INTEGER },
                questions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      questionNumber: { type: Type.INTEGER },
                      questionText: { type: Type.STRING },
                      type: { type: Type.STRING },
                      marks: { type: Type.INTEGER },
                      difficulty: { type: Type.STRING },
                      chapter: { type: Type.STRING },
                      topic: { type: Type.STRING },
                      options: { type: Type.ARRAY, items: { type: Type.STRING } },
                      internalChoiceText: { type: Type.STRING },
                    },
                    required: ['questionNumber', 'questionText', 'type', 'marks', 'difficulty', 'chapter', 'topic'],
                  },
                },
              },
              required: ['name', 'instructions', 'totalSectionMarks', 'questions'],
            },
          },
          answerKey: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                questionNumber: { type: Type.INTEGER },
                correctOption: { type: Type.STRING },
                modelAnswer: { type: Type.STRING },
                markingSchemePoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                marks: { type: Type.INTEGER },
              },
              required: ['questionNumber', 'modelAnswer', 'markingSchemePoints', 'marks'],
            },
          },
        },
        required: ['title', 'generalInstructions', 'disclaimer', 'sections', 'answerKey'],
      },
    },
  });

  const parsed = safeParseJson<{
    title: string;
    generalInstructions: string[];
    disclaimer: string;
    sections: Array<{
      name: string;
      instructions: string;
      totalSectionMarks: number;
      questions: Array<{
        questionNumber: number;
        questionText: string;
        type: string;
        marks: number;
        chapter: string;
        topic: string;
        options?: string[];
        internalChoiceText?: string;
      }>;
    }>;
    answerKey: Array<{
      questionNumber: number;
      correctOption?: string;
      modelAnswer: string;
      markingSchemePoints: string[];
      marks: number;
    }>;
  }>(response.text);

  // Reconcile marks & sequential numbering server-side so totalMarks is exact
  let runningQNum = 1;
  let computedTotal = 0;
  const answerMap = new Map<number, (typeof parsed.answerKey)[number]>();
  for (const ans of parsed.answerKey || []) {
    answerMap.set(Number(ans.questionNumber), ans);
  }

  const normalizedAnswers: typeof parsed.answerKey = [];
  for (const section of parsed.sections || []) {
    let sectionMarks = 0;
    for (const q of section.questions || []) {
      const origNum = Number(q.questionNumber);
      q.questionNumber = runningQNum;
      q.marks = Math.max(1, Number(q.marks) || 1);
      sectionMarks += q.marks;
      computedTotal += q.marks;

      const matchedAns = answerMap.get(origNum) || answerMap.get(runningQNum);
      normalizedAnswers.push({
        questionNumber: runningQNum,
        correctOption: matchedAns?.correctOption,
        modelAnswer: matchedAns?.modelAnswer || 'Refer to marking scheme points.',
        markingSchemePoints:
          Array.isArray(matchedAns?.markingSchemePoints) && matchedAns.markingSchemePoints.length > 0
            ? matchedAns.markingSchemePoints
            : ['Key concept explanation', 'Stepwise derivation/justification'],
        marks: q.marks,
      });

      runningQNum += 1;
    }
    section.totalSectionMarks = sectionMarks;
  }

  return {
    ...parsed,
    answerKey: normalizedAnswers,
    totalMarks: computedTotal,
    requestedTotalMarks: targetTotalMarks,
    durationMinutes: Number(input.config.durationMinutes) || 180,
  };
}

export async function generateStudyPlanFromPrediction(input: {
  subject: string;
  examBoard: string;
  grade: string;
  targetExamDate: string;
  highPriorityChapters: Array<Record<string, unknown>>;
  importantTopics: Array<Record<string, unknown>>;
}) {
  const ai = createAiClient();

  const todayIso = new Date().toISOString().slice(0, 10);
  const prompt = `Build a practical, personalized revision and practice schedule for a student preparing for:
- Subject: ${input.subject} (${input.examBoard}, ${input.grade})
- Today's Date: ${todayIso}
- Target Exam Date: ${input.targetExamDate || 'In 14 days'}

High-Priority Chapters:
${JSON.stringify(input.highPriorityChapters.slice(0, 12), null, 2)}

Important Topics:
${JSON.stringify(input.importantTopics.slice(0, 14), null, 2)}

Create 8 to 16 actionable daily study tasks leading up to the exam date, mixing 'revision', 'practice', 'mock_test', and 'review' tasks, prioritizing High-priority chapters first and scheduling full mock tests and final formula/concept reviews near the exam date.`;

  const response = await ai.models.generateContent({
    model: PREDICTOR_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'Create realistic, motivating daily revision plans grounded in the target exam date and chapter priority data.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          strategySummary: { type: Type.STRING },
          tasks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                dayNumber: { type: Type.INTEGER },
                dateLabel: { type: Type.STRING },
                chapter: { type: Type.STRING },
                taskTitle: { type: Type.STRING },
                taskType: { type: Type.STRING },
                durationMinutes: { type: Type.INTEGER },
                priority: { type: Type.STRING },
                reminderTime: { type: Type.STRING },
                notes: { type: Type.STRING },
              },
              required: [
                'id',
                'dayNumber',
                'dateLabel',
                'chapter',
                'taskTitle',
                'taskType',
                'durationMinutes',
                'priority',
                'reminderTime',
                'notes',
              ],
            },
          },
        },
        required: ['title', 'strategySummary', 'tasks'],
      },
    },
  });

  return safeParseJson<{
    title: string;
    strategySummary: string;
    tasks: Array<{
      id: string;
      dayNumber: number;
      dateLabel: string;
      chapter: string;
      taskTitle: string;
      taskType: string;
      durationMinutes: number;
      priority: string;
      reminderTime: string;
      notes: string;
    }>;
  }>(response.text);
}

export async function generateMockTestQuestions(input: {
  subject: string;
  examBoard: string;
  grade: string;
  chapters: string[];
  difficulty: string;
  totalMarks: number;
  durationMinutes: number;
  predictionContext?: Record<string, unknown>;
}) {
  const ai = createAiClient();
  const targetMarks = Math.max(10, Math.min(120, Number(input.totalMarks) || 30));

  const prompt = `Generate an interactive timed mock examination with a balanced mix of auto-gradable MCQs and short/numerical/conceptual questions.

Config:
- Subject: ${input.subject}
- Board / Level: ${input.examBoard} · ${input.grade}
- Chapters: ${input.chapters.length > 0 ? input.chapters.join(', ') : 'All key chapters'}
- Difficulty: ${input.difficulty}
- Total Marks: ${targetMarks}
- Duration: ${input.durationMinutes} minutes

Prediction Context (optional):
${JSON.stringify(input.predictionContext || {}, null, 2)}

Requirements:
1. Ensure question marks add up to ${targetMarks}.
2. For MCQ questions, always include 4 distinct options in "options" and set "correctAnswer" to the exact option text or letter (e.g., "A) ...").
3. Include clear step-by-step "explanation" and "chapter" / "topic" tags on every question so weak-topic analytics work accurately.`;

  const response = await ai.models.generateContent({
    model: PREDICTOR_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'Generate accurate, syllabus-aligned mock tests with unambiguous MCQs, clear numericals/short questions, and detailed solutions.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                questionNumber: { type: Type.INTEGER },
                questionText: { type: Type.STRING },
                type: { type: Type.STRING },
                marks: { type: Type.INTEGER },
                chapter: { type: Type.STRING },
                topic: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctAnswer: { type: Type.STRING },
                explanation: { type: Type.STRING },
              },
              required: [
                'id',
                'questionNumber',
                'questionText',
                'type',
                'marks',
                'chapter',
                'topic',
                'correctAnswer',
                'explanation',
              ],
            },
          },
        },
        required: ['questions'],
      },
    },
  });

  const parsed = safeParseJson<{
    questions: Array<{
      id: string;
      questionNumber: number;
      questionText: string;
      type: string;
      marks: number;
      chapter: string;
      topic: string;
      options?: string[];
      correctAnswer: string;
      explanation: string;
    }>;
  }>(response.text);

  const questions = (parsed.questions || []).map((q, index) => ({
    ...q,
    id: q.id || `mock-q-${index + 1}`,
    questionNumber: index + 1,
    marks: Math.max(1, Number(q.marks) || 1),
  }));

  return {
    questions,
    totalMarks: questions.reduce((sum, q) => sum + q.marks, 0),
  };
}

export async function gradeMockTestSubmission(input: {
  subject: string;
  questions: Array<{
    id: string;
    questionNumber: number;
    questionText: string;
    type: string;
    marks: number;
    chapter: string;
    topic: string;
    options?: string[];
    correctAnswer: string;
    explanation: string;
  }>;
  answers: Record<string, string>;
}) {
  const questionEvaluations: Array<{
    questionId: string;
    questionNumber: number;
    awardedMarks: number;
    maxMarks: number;
    isCorrect: boolean;
    feedback: string;
  }> = [];

  const subjectivePending: Array<{
    id: string;
    questionNumber: number;
    questionText: string;
    marks: number;
    correctAnswer: string;
    studentAnswer: string;
  }> = [];

  for (const q of input.questions) {
    const rawAns = (input.answers[q.id] || '').trim();
    if (!rawAns) {
      questionEvaluations.push({
        questionId: q.id,
        questionNumber: q.questionNumber,
        awardedMarks: 0,
        maxMarks: q.marks,
        isCorrect: false,
        feedback: 'Not attempted.',
      });
      continue;
    }

    if (q.type === 'MCQ' || (Array.isArray(q.options) && q.options.length > 0)) {
      const normalizedStudent = rawAns.toLowerCase().trim();
      const normalizedCorrect = (q.correctAnswer || '').toLowerCase().trim();
      const studentLead = normalizedStudent.match(/^([a-d])[).:\s]/i)?.[1]?.toLowerCase();
      const correctLead = normalizedCorrect.match(/^([a-d])[).:\s]/i)?.[1]?.toLowerCase();
      const isMatch =
        normalizedStudent === normalizedCorrect ||
        (Boolean(studentLead) && Boolean(correctLead) && studentLead === correctLead) ||
        normalizedCorrect.includes(normalizedStudent) && normalizedStudent.length > 2;

      questionEvaluations.push({
        questionId: q.id,
        questionNumber: q.questionNumber,
        awardedMarks: isMatch ? q.marks : 0,
        maxMarks: q.marks,
        isCorrect: isMatch,
        feedback: isMatch ? 'Correct answer.' : `Expected: ${q.correctAnswer}`,
      });
    } else {
      subjectivePending.push({
        id: q.id,
        questionNumber: q.questionNumber,
        questionText: q.questionText,
        marks: q.marks,
        correctAnswer: q.correctAnswer,
        studentAnswer: rawAns,
      });
    }
  }

  // Grade subjective answers with Gemini when configured and needed
  if (subjectivePending.length > 0) {
    const status = getGeminiConfigStatus();
    if (status.aiConfigured) {
      try {
        const ai = createAiClient();
        const response = await ai.models.generateContent({
          model: PREDICTOR_MODEL,
          contents: `Evaluate these student responses for ${input.subject} fairly based on the reference answer and max marks:
${JSON.stringify(subjectivePending, null, 2)}`,
          config: {
            systemInstruction:
              'Grade student exam answers strictly between 0 and maxMarks with constructive, concise examiner feedback.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                grades: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      questionId: { type: Type.STRING },
                      awardedMarks: { type: Type.NUMBER },
                      feedback: { type: Type.STRING },
                    },
                    required: ['questionId', 'awardedMarks', 'feedback'],
                  },
                },
              },
              required: ['grades'],
            },
          },
        });

        const parsed = safeParseJson<{
          grades: Array<{ questionId: string; awardedMarks: number; feedback: string }>;
        }>(response.text);

        const gradeMap = new Map((parsed.grades || []).map((g) => [g.questionId, g]));
        for (const item of subjectivePending) {
          const g = gradeMap.get(item.id);
          const awarded = g
            ? Math.max(0, Math.min(item.marks, Number(g.awardedMarks) || 0))
            : Math.round(item.marks * 0.5 * 10) / 10;
          questionEvaluations.push({
            questionId: item.id,
            questionNumber: item.questionNumber,
            awardedMarks: awarded,
            maxMarks: item.marks,
            isCorrect: awarded >= item.marks * 0.7,
            feedback: g?.feedback || 'Reviewed against model answer.',
          });
        }
      } catch {
        for (const item of subjectivePending) {
          questionEvaluations.push({
            questionId: item.id,
            questionNumber: item.questionNumber,
            awardedMarks: 0,
            maxMarks: item.marks,
            isCorrect: false,
            feedback: 'Self-check required against the model answer below.',
          });
        }
      }
    } else {
      for (const item of subjectivePending) {
        questionEvaluations.push({
          questionId: item.id,
          questionNumber: item.questionNumber,
          awardedMarks: 0,
          maxMarks: item.marks,
          isCorrect: false,
          feedback: 'Compare your written response against the model answer.',
        });
      }
    }
  }

  questionEvaluations.sort((a, b) => a.questionNumber - b.questionNumber);

  const maxScore = input.questions.reduce((sum, q) => sum + q.marks, 0);
  const totalScore = Math.round(
    questionEvaluations.reduce((sum, ev) => sum + ev.awardedMarks, 0) * 10
  ) / 10;
  const accuracyPercent = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

  let correctCount = 0;
  let partialCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;

  const chapterMap = new Map<string, { scored: number; max: number }>();
  const weakTopicScores = new Map<string, { scored: number; max: number }>();

  for (const q of input.questions) {
    const ev = questionEvaluations.find((e) => e.questionId === q.id);
    const ans = (input.answers[q.id] || '').trim();
    const awarded = ev?.awardedMarks || 0;

    if (!ans) {
      unansweredCount += 1;
    } else if (awarded >= q.marks) {
      correctCount += 1;
    } else if (awarded > 0) {
      partialCount += 1;
    } else {
      incorrectCount += 1;
    }

    const ch = q.chapter || 'General';
    const prevCh = chapterMap.get(ch) || { scored: 0, max: 0 };
    chapterMap.set(ch, { scored: prevCh.scored + awarded, max: prevCh.max + q.marks });

    const topic = q.topic || ch;
    const prevTopic = weakTopicScores.get(topic) || { scored: 0, max: 0 };
    weakTopicScores.set(topic, { scored: prevTopic.scored + awarded, max: prevTopic.max + q.marks });
  }

  const chapterBreakdown = Array.from(chapterMap.entries()).map(([chapter, data]) => {
    const pct = data.max > 0 ? Math.round((data.scored / data.max) * 100) : 0;
    const status: 'Strong' | 'Moderate' | 'Needs Focus' =
      pct >= 75 ? 'Strong' : pct >= 45 ? 'Moderate' : 'Needs Focus';
    return {
      chapter,
      scoredMarks: Math.round(data.scored * 10) / 10,
      maxMarks: data.max,
      accuracyPercent: pct,
      status,
    };
  });

  const weakTopics = Array.from(weakTopicScores.entries())
    .filter(([, data]) => data.max > 0 && data.scored / data.max < 0.6)
    .map(([topic]) => topic)
    .slice(0, 8);

  const recommendations: string[] = [];
  if (weakTopics.length > 0) {
    recommendations.push(`Revise concepts and solve 5-10 PYQs from: ${weakTopics.join(', ')}.`);
  }
  const weakChapters = chapterBreakdown.filter((c) => c.status === 'Needs Focus').map((c) => c.chapter);
  if (weakChapters.length > 0) {
    recommendations.push(`Prioritize ${weakChapters.join(', ')} in your next revision block.`);
  }
  if (unansweredCount > 0) {
    recommendations.push(`Improve pacing: ${unansweredCount} question(s) were left unanswered before submission.`);
  }
  if (recommendations.length === 0) {
    recommendations.push('Strong performance! Attempt a full-length timed predicted paper next.');
  }

  return {
    totalScore,
    maxScore,
    accuracyPercent,
    correctCount,
    partialCount,
    incorrectCount,
    unansweredCount,
    chapterBreakdown,
    weakTopics,
    recommendations,
    questionEvaluations,
  };
}

export async function answerExamAssistantQuestion(input: {
  question: string;
  history?: Array<{ role: string; content: string }>;
  predictionContext?: Record<string, unknown>;
  uploadedMaterials?: Array<{ fileName: string; summary?: string; topicsDetected?: string[]; extractedText?: string }>;
  librarySummary?: Record<string, unknown>;
  recentMockSummary?: Array<Record<string, unknown>>;
}) {
  const ai = createAiClient();

  const compactMaterials = (input.uploadedMaterials || []).slice(0, 6).map((m) => ({
    fileName: m.fileName,
    topicsDetected: m.topicsDetected || [],
    excerpt: typeof m.extractedText === 'string' ? m.extractedText.slice(0, 2200) : m.summary || '',
  }));

  const recentTurns = (input.history || []).slice(-6).map((h) => ({
    role: h.role === 'assistant' ? 'Assistant' : 'Student',
    content: String(h.content || '').slice(0, 800),
  }));

  const prompt = `You are the STUDIFY AI Exam Assistant helping a student prepare using their real PYQ analysis, predictions, uploaded study materials, and mock test performance.

Active Exam Prediction Context:
${JSON.stringify(input.predictionContext || {}, null, 2)}

Uploaded Student Materials (${compactMaterials.length}):
${JSON.stringify(compactMaterials, null, 2)}

Library & Recent Mock Performance Context:
${JSON.stringify({ librarySummary: input.librarySummary || {}, recentMocks: (input.recentMockSummary || []).slice(0, 4) }, null, 2)}

Recent Conversation:
${JSON.stringify(recentTurns, null, 2)}

Student Question:
"${input.question}"

Instructions:
1. Give a clear, concise, practical academic answer grounded strictly in the provided predictions, PYQ trends, uploaded materials, and mock performance.
2. Cite exact supporting items in "citations" (e.g., paper titles, uploaded filenames, or chapter names present in the context). Never invent fake PYQ titles or claim any predicted question is guaranteed to appear.
3. Provide 2-3 helpful short follow-up questions in "followUpSuggestions".`;

  const response = await ai.models.generateContent({
    model: PREDICTOR_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a knowledgeable, honest academic study assistant inside STUDIFY. Ground answers in the student dataset and cite sources cleanly.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          answer: { type: Type.STRING },
          citations: { type: Type.ARRAY, items: { type: Type.STRING } },
          followUpSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['answer', 'citations', 'followUpSuggestions'],
      },
    },
  });

  return safeParseJson<{
    answer: string;
    citations: string[];
    followUpSuggestions: string[];
  }>(response.text);
}

function inferBasicTopicsFromText(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 4 && l.length <= 75);
  const candidates: string[] = [];
  for (const line of lines) {
    if (/^(unit|chapter|topic|module|section)\b/i.test(line) || /^[0-9]+[.)]\s+[A-Za-z]/.test(line)) {
      const cleaned = line.replace(/^[0-9]+[.)]\s*/, '').trim();
      if (cleaned && !candidates.includes(cleaned)) {
        candidates.push(cleaned);
      }
    }
    if (candidates.length >= 12) break;
  }
  return candidates;
}

function estimateQuestionCount(text: string): number {
  const matches = text.match(/(?:^|\n)\s*(?:Q\.?\s*\d+|\d+[.)])/gi);
  return matches ? matches.length : 0;
}
