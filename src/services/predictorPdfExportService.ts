import { jsPDF } from 'jspdf';
import { PredictedPaper } from '../types/predictor';

export function exportPredictedPaperToPdf(paper: PredictedPaper, includeAnswerKey = true): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const maxWidth = pageWidth - marginX * 2;
  let cursorY = 18;

  const ensureSpace = (neededMm: number) => {
    if (cursorY + neededMm > pageHeight - 18) {
      doc.addPage();
      cursorY = 18;
    }
  };

  const addWrappedLines = (
    text: string,
    x: number,
    fontSize: number,
    style: 'normal' | 'bold' | 'italic' = 'normal',
    lineHeight = 5.2
  ) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(fontSize);
    const lines = doc.splitTextToSize(text, maxWidth - (x - marginX)) as string[];
    for (const line of lines) {
      ensureSpace(lineHeight + 2);
      doc.text(line, x, cursorY);
      cursorY += lineHeight;
    }
  };

  // Practice Prediction Notice Header
  doc.setFillColor(232, 240, 254);
  doc.rect(marginX, cursorY - 5, maxWidth, 9, 'F');
  doc.setTextColor(11, 87, 208);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('STUDIFY AI PRACTICE PREDICTION — FOR EXAM PRACTICE ONLY (NOT AN OFFICIAL PYQ)', marginX + 3, cursorY + 0.5);
  cursorY += 10;

  // Title & Paper Metadata
  doc.setTextColor(25, 25, 25);
  addWrappedLines(paper.title, marginX, 14, 'bold', 6.5);
  cursorY += 1;

  doc.setTextColor(70, 70, 70);
  addWrappedLines(
    `${paper.config.examBoard} · ${paper.config.grade} · ${paper.config.subject} · ${paper.config.examType} (${paper.config.academicYear})`,
    marginX,
    10,
    'normal',
    5
  );
  addWrappedLines(
    `Maximum Marks: ${paper.totalMarks}    |    Time Allowed: ${paper.durationMinutes} Minutes`,
    marginX,
    10,
    'bold',
    5.5
  );
  cursorY += 2;

  // Divider
  doc.setDrawColor(200, 205, 210);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // General Instructions
  if (paper.generalInstructions && paper.generalInstructions.length > 0) {
    doc.setTextColor(25, 25, 25);
    addWrappedLines('General Instructions:', marginX, 10.5, 'bold', 5.5);
    doc.setTextColor(60, 60, 60);
    paper.generalInstructions.forEach((inst, idx) => {
      addWrappedLines(`${idx + 1}. ${inst}`, marginX + 2, 9.5, 'normal', 4.8);
    });
    cursorY += 4;
  }

  // Sections & Questions
  for (const section of paper.sections) {
    ensureSpace(14);
    doc.setFillColor(244, 246, 248);
    doc.rect(marginX, cursorY - 4, maxWidth, 7.5, 'F');
    doc.setTextColor(25, 25, 25);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(`${section.name} (${section.totalSectionMarks} Marks)`, marginX + 2.5, cursorY + 1);
    cursorY += 6;

    if (section.instructions) {
      doc.setTextColor(85, 85, 85);
      addWrappedLines(section.instructions, marginX, 9, 'italic', 4.6);
      cursorY += 1.5;
    }

    for (const q of section.questions) {
      ensureSpace(14);
      doc.setTextColor(20, 20, 20);
      addWrappedLines(`Q${q.questionNumber}. ${q.questionText}  [${q.marks} Mark${q.marks > 1 ? 's' : ''}]`, marginX, 10, 'bold', 5);

      if (q.options && q.options.length > 0) {
        doc.setTextColor(55, 55, 55);
        for (const opt of q.options) {
          addWrappedLines(opt, marginX + 5, 9.5, 'normal', 4.6);
        }
      }

      if (q.internalChoiceText) {
        doc.setTextColor(80, 80, 80);
        addWrappedLines(`OR: ${q.internalChoiceText}`, marginX + 3, 9.5, 'italic', 4.8);
      }
      cursorY += 2.5;
    }
    cursorY += 3;
  }

  // Separate Answer Key & Solutions Page
  if (includeAnswerKey && paper.answerKey && paper.answerKey.length > 0) {
    doc.addPage();
    cursorY = 18;
    doc.setTextColor(11, 87, 208);
    addWrappedLines(`Answer Key & Detailed Solutions — ${paper.title}`, marginX, 13, 'bold', 6);
    doc.setTextColor(90, 90, 90);
    addWrappedLines(paper.disclaimer, marginX, 8.5, 'italic', 4.5);
    cursorY += 4;

    for (const ans of paper.answerKey) {
      ensureSpace(16);
      doc.setTextColor(24, 128, 56);
      const header = ans.correctOption
        ? `Q${ans.questionNumber} [${ans.marks}M] — Correct Option: ${ans.correctOption}`
        : `Q${ans.questionNumber} [${ans.marks}M]`;
      addWrappedLines(header, marginX, 10, 'bold', 5);

      doc.setTextColor(35, 35, 35);
      addWrappedLines(ans.modelAnswer, marginX + 2, 9.5, 'normal', 4.8);

      if (ans.markingSchemePoints && ans.markingSchemePoints.length > 0) {
        doc.setTextColor(80, 80, 80);
        for (const pt of ans.markingSchemePoints) {
          addWrappedLines(`• ${pt}`, marginX + 4, 8.8, 'normal', 4.4);
        }
      }
      cursorY += 3;
    }
  }

  // Page footer on all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(125, 125, 125);
    doc.text(
      `Studify AI Exam Predictor · Practice Paper · Page ${i} of ${totalPages}`,
      marginX,
      pageHeight - 8
    );
  }

  const safeSlug = `${paper.config.subject}-${paper.config.examBoard}-predicted`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  doc.save(`${safeSlug}.pdf`);
}

export function exportPredictionReportToPdf(prediction: import('../types/predictor').SavedExamPrediction): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const maxWidth = pageWidth - marginX * 2;
  let cursorY = 18;

  const ensureSpace = (neededMm: number) => {
    if (cursorY + neededMm > pageHeight - 18) {
      doc.addPage();
      cursorY = 18;
    }
  };

  const addText = (
    text: string,
    x: number,
    fontSize: number,
    style: 'normal' | 'bold' | 'italic' = 'normal',
    lineHeight = 5
  ) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(fontSize);
    const lines = doc.splitTextToSize(text, maxWidth - (x - marginX)) as string[];
    for (const line of lines) {
      ensureSpace(lineHeight + 2);
      doc.text(line, x, cursorY);
      cursorY += lineHeight;
    }
  };

  doc.setFillColor(232, 240, 254);
  doc.rect(marginX, cursorY - 5, maxWidth, 9, 'F');
  doc.setTextColor(11, 87, 208);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('STUDIFY AI EXAM PREDICTION REPORT — EVIDENCE-BASED REVISION GUIDE', marginX + 3, cursorY + 0.5);
  cursorY += 10;

  doc.setTextColor(25, 25, 25);
  addText(prediction.title, marginX, 14, 'bold', 6.5);
  doc.setTextColor(80, 80, 80);
  addText(
    `${prediction.config.examBoard} · ${prediction.config.grade} · ${prediction.config.subject} · ${prediction.config.totalMarks} Marks | PYQs Matched: ${prediction.analysis.totalLibraryPapersForFilter} | Questions Analyzed: ${prediction.analysis.totalQuestionsAnalyzed}`,
    marginX,
    9.5,
    'normal',
    5
  );
  cursorY += 3;

  doc.setTextColor(25, 25, 25);
  addText('Executive Summary & Pattern Shift', marginX, 11, 'bold', 5.5);
  doc.setTextColor(60, 60, 60);
  addText(prediction.predictions.executiveSummary, marginX, 9.5, 'normal', 4.8);
  if (prediction.predictions.patternComparisonInsight) {
    addText(prediction.predictions.patternComparisonInsight, marginX, 9.5, 'italic', 4.8);
  }
  cursorY += 3;

  if (prediction.predictions.smartRecommendations?.length) {
    doc.setTextColor(24, 128, 56);
    addText('Smart Revision Priorities (What to Revise First)', marginX, 11, 'bold', 5.5);
    doc.setTextColor(50, 50, 50);
    for (const rec of prediction.predictions.smartRecommendations) {
      addText(`• [${rec.urgency}] ${rec.title} (${rec.chapter}) — ${rec.reason}`, marginX + 2, 9.2, 'normal', 4.6);
    }
    cursorY += 3;
  }

  doc.setTextColor(11, 87, 208);
  addText('High-Priority Chapters', marginX, 11, 'bold', 5.5);
  doc.setTextColor(50, 50, 50);
  for (const ch of prediction.predictions.highPriorityChapters || []) {
    addText(
      `• ${ch.chapter} — Priority: ${ch.revisionPriority} | Est. Importance: ${ch.estimatedImportancePercent}% (~${ch.estimatedMarksShare}M) | Subtopics: ${ch.keySubtopics.slice(0, 4).join(', ')}`,
      marginX + 2,
      9.2,
      'normal',
      4.6
    );
  }
  cursorY += 3;

  doc.setTextColor(25, 25, 25);
  addText('Predicted Questions Summary', marginX, 11, 'bold', 5.5);
  for (const [idx, q] of (prediction.predictions.predictedQuestions || []).entries()) {
    ensureSpace(12);
    doc.setTextColor(25, 25, 25);
    addText(
      `${idx + 1}. [${q.category} · ${q.difficulty || 'Medium'} · ${q.marks}M] ${q.questionText}`,
      marginX,
      9.5,
      'bold',
      4.8
    );
    doc.setTextColor(80, 80, 80);
    addText(`Chapter: ${q.chapter} | Rationale: ${q.rationale}`, marginX + 3, 8.8, 'normal', 4.4);
    cursorY += 1.5;
  }

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(130, 130, 130);
    doc.text(
      `Studify AI Exam Predictor Report · Practice Guide Only · Page ${i} of ${totalPages}`,
      marginX,
      pageHeight - 8
    );
  }

  const safeSlug = `${prediction.config.subject}-${prediction.config.examBoard}-prediction-report`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  doc.save(`${safeSlug}.pdf`);
}
