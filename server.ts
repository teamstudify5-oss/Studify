import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  answerExamAssistantQuestion,
  extractMaterialContent,
  extractPyqFileQuestions,
  generateExamPredictions,
  generateMockTestQuestions,
  generatePredictedQuestionPaper,
  generateStudyPlanFromPrediction,
  getGeminiConfigStatus,
  gradeMockTestSubmission,
} from './server/geminiPredictor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Bounded JSON body limit to support PDF/DOCX/image uploads safely
app.use(express.json({ limit: '25mb' }));

function sendApiError(res: Response, err: unknown, fallbackMessage: string) {
  const e = err as Error & { statusCode?: number; code?: string };
  const status = typeof e?.statusCode === 'number' ? e.statusCode : 500;
  const message = e?.message || fallbackMessage;
  res.status(status).json({
    error: message,
    code: e?.code || (status === 400 ? 'BAD_REQUEST' : 'PREDICTOR_ERROR'),
  });
}

// Health & server AI availability status (never exposes secret keys)
app.get('/api/predictor/health', (_req: Request, res: Response) => {
  const status = getGeminiConfigStatus();
  res.json(status);
});

// Extract text/topics from student-uploaded PDF, DOCX, image, TXT, MD
app.post('/api/predictor/extract-material', async (req: Request, res: Response) => {
  try {
    const { fileName, mimeType, base64Data, materialType } = req.body || {};
    if (typeof fileName !== 'string' || typeof base64Data !== 'string' || !base64Data.trim()) {
      res.status(400).json({ error: 'fileName and base64Data are required.' });
      return;
    }

    // Enforce ~18MB decoded upper bound
    if (base64Data.length > 25_000_000) {
      res.status(400).json({ error: 'File exceeds the 18 MB maximum size limit.' });
      return;
    }

    const result = await extractMaterialContent({
      fileName: fileName.slice(0, 180),
      mimeType: typeof mimeType === 'string' ? mimeType : '',
      base64Data,
      materialType: typeof materialType === 'string' ? materialType : 'study_material',
    });

    res.json(result);
  } catch (err) {
    sendApiError(res, err, 'Failed to extract content from uploaded material.');
  }
});

// Extract actual questions from an existing STUDIFY PDF or image-based PYQ
app.post('/api/predictor/extract-pyq', async (req: Request, res: Response) => {
  try {
    const { paperTitle, subject, examBoard, grade, year, files } = req.body || {};
    if (typeof paperTitle !== 'string' || !Array.isArray(files)) {
      res.status(400).json({ error: 'paperTitle and files array are required.' });
      return;
    }

    const result = await extractPyqFileQuestions({
      paperTitle: paperTitle.slice(0, 200),
      subject: typeof subject === 'string' ? subject : 'General',
      examBoard: typeof examBoard === 'string' ? examBoard : 'CBSE',
      grade: typeof grade === 'string' ? grade : 'Class 12',
      year: Number(year) || new Date().getFullYear(),
      files: files.slice(0, 6),
    });

    res.json(result);
  } catch (err) {
    sendApiError(res, err, 'Failed to analyze attached PYQ document.');
  }
});

// Run full AI Exam Prediction grounded in factual PYQ analytics + extracted PYQs + materials
app.post('/api/predictor/analyze-and-predict', async (req: Request, res: Response) => {
  try {
    const { config, historicalAnalytics, pyqEvidence, uploadedMaterials } = req.body || {};
    if (!config || typeof config !== 'object' || !config.subject) {
      res.status(400).json({ error: 'Valid exam prediction configuration with subject is required.' });
      return;
    }

    const predictions = await generateExamPredictions({
      config,
      historicalAnalytics: historicalAnalytics || {},
      pyqEvidence: Array.isArray(pyqEvidence) ? pyqEvidence : [],
      uploadedMaterials: Array.isArray(uploadedMaterials) ? uploadedMaterials : [],
    });

    res.json({ predictions });
  } catch (err) {
    sendApiError(res, err, 'Failed to generate AI exam predictions.');
  }
});

// Generate a complete Predicted Practice Question Paper + Answer Key
app.post('/api/predictor/generate-paper', async (req: Request, res: Response) => {
  try {
    const { config, predictionSummary, paperVariantSeed } = req.body || {};
    if (!config || typeof config !== 'object' || !config.subject) {
      res.status(400).json({ error: 'Exam configuration with subject is required.' });
      return;
    }

    const paper = await generatePredictedQuestionPaper({
      config,
      predictionSummary,
      paperVariantSeed: Number(paperVariantSeed) || 1,
    });

    res.json({ paper });
  } catch (err) {
    sendApiError(res, err, 'Failed to generate predicted question paper.');
  }
});

// Generate personalized daily revision & mock test study plan
app.post('/api/predictor/generate-study-plan', async (req: Request, res: Response) => {
  try {
    const { subject, examBoard, grade, targetExamDate, highPriorityChapters, importantTopics } =
      req.body || {};
    if (typeof subject !== 'string' || !subject.trim()) {
      res.status(400).json({ error: 'Subject is required to create a study plan.' });
      return;
    }

    const plan = await generateStudyPlanFromPrediction({
      subject: subject.trim(),
      examBoard: typeof examBoard === 'string' ? examBoard : 'CBSE',
      grade: typeof grade === 'string' ? grade : 'Class 12',
      targetExamDate: typeof targetExamDate === 'string' ? targetExamDate : '',
      highPriorityChapters: Array.isArray(highPriorityChapters) ? highPriorityChapters : [],
      importantTopics: Array.isArray(importantTopics) ? importantTopics : [],
    });

    res.json({ plan });
  } catch (err) {
    sendApiError(res, err, 'Failed to generate AI study plan.');
  }
});

// Generate custom Mock Test questions
app.post('/api/predictor/generate-mock', async (req: Request, res: Response) => {
  try {
    const { subject, examBoard, grade, chapters, difficulty, totalMarks, durationMinutes, predictionContext } =
      req.body || {};
    if (typeof subject !== 'string' || !subject.trim()) {
      res.status(400).json({ error: 'Subject is required for mock test generation.' });
      return;
    }

    const mock = await generateMockTestQuestions({
      subject: subject.trim(),
      examBoard: typeof examBoard === 'string' ? examBoard : 'CBSE',
      grade: typeof grade === 'string' ? grade : 'Class 12',
      chapters: Array.isArray(chapters) ? chapters : [],
      difficulty: typeof difficulty === 'string' ? difficulty : 'Balanced',
      totalMarks: Number(totalMarks) || 30,
      durationMinutes: Number(durationMinutes) || 45,
      predictionContext,
    });

    res.json(mock);
  } catch (err) {
    sendApiError(res, err, 'Failed to generate mock test.');
  }
});

// Grade submitted Mock Test attempt
app.post('/api/predictor/grade-mock', async (req: Request, res: Response) => {
  try {
    const { subject, questions, answers } = req.body || {};
    if (!Array.isArray(questions) || questions.length === 0) {
      res.status(400).json({ error: 'Questions array is required to grade mock test.' });
      return;
    }

    const evaluation = await gradeMockTestSubmission({
      subject: typeof subject === 'string' ? subject : 'General',
      questions,
      answers: answers && typeof answers === 'object' ? answers : {},
    });

    res.json({ evaluation });
  } catch (err) {
    sendApiError(res, err, 'Failed to evaluate mock test submission.');
  }
});

// Interactive AI Exam Assistant grounded in active prediction & uploaded materials
app.post('/api/predictor/assistant', async (req: Request, res: Response) => {
  try {
    const { question, history, predictionContext, uploadedMaterials, librarySummary, recentMockSummary } =
      req.body || {};
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'A question is required for the Exam Assistant.' });
      return;
    }

    const reply = await answerExamAssistantQuestion({
      question: question.trim().slice(0, 1500),
      history: Array.isArray(history) ? history : [],
      predictionContext,
      uploadedMaterials: Array.isArray(uploadedMaterials) ? uploadedMaterials : [],
      librarySummary,
      recentMockSummary: Array.isArray(recentMockSummary) ? recentMockSummary : [],
    });

    res.json(reply);
  } catch (err) {
    sendApiError(res, err, 'Exam Assistant could not generate a reply.');
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Studify server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Studify server:', err);
  process.exit(1);
});
