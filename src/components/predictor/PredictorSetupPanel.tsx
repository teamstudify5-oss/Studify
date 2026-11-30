import React, { useRef, useState } from 'react';
import {
  Sparkles,
  Upload,
  FileText,
  Trash2,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  Calendar,
  Layers,
  Loader2,
  SlidersHorizontal,
} from 'lucide-react';
import { Paper } from '../../types';
import { EXAM_BOARDS, GRADE_LEVELS, POPULAR_SUBJECTS, YEARS } from '../../data/samplePapers';
import {
  ExamPredictionConfig,
  MaterialCategory,
  UploadedStudyMaterial,
} from '../../types/predictor';
import { filterMatchingLibraryPapers } from '../../services/pyqAnalysisService';

interface PredictorSetupPanelProps {
  config: ExamPredictionConfig;
  onChangeConfig: (next: ExamPredictionConfig) => void;
  papers: Paper[];
  materials: UploadedStudyMaterial[];
  onUploadMaterial: (file: File, category: MaterialCategory) => Promise<void>;
  onToggleMaterialIncluded: (id: string) => void;
  onDeleteMaterial: (material: UploadedStudyMaterial) => void;
  deepScanAttachedFiles: boolean;
  onToggleDeepScan: (val: boolean) => void;
  isGenerating: boolean;
  progressText: string | null;
  aiConfigured: boolean;
  onRunPrediction: () => void;
}

const MATERIAL_TYPES: Array<{ value: MaterialCategory; label: string }> = [
  { value: 'syllabus', label: 'Official Syllabus / Blueprint' },
  { value: 'personal_pyq', label: 'Personal PYQ' },
  { value: 'school_paper', label: 'School / Pre-Board Paper' },
  { value: 'sample_paper', label: 'Sample Paper' },
  { value: 'chapter_notes', label: 'Chapter Notes' },
  { value: 'study_material', label: 'Study Material' },
];

const EXAM_TYPES = [
  'Board / Final Examination',
  'Pre-Board / Full Mock',
  'Half-Yearly / Mid-Term',
  'Unit Test / Chapter Test',
  'Competitive Entrance',
];

export const PredictorSetupPanel: React.FC<PredictorSetupPanelProps> = ({
  config,
  onChangeConfig,
  papers,
  materials,
  onUploadMaterial,
  onToggleMaterialIncluded,
  onDeleteMaterial,
  deepScanAttachedFiles,
  onToggleDeepScan,
  isGenerating,
  progressText,
  aiConfigured,
  onRunPrediction,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedMaterialType, setSelectedMaterialType] = useState<MaterialCategory>('syllabus');
  const [chapterInput, setChapterInput] = useState('');
  const [previewMaterialId, setPreviewMaterialId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const liveSubjects = Array.from(
    new Set([
      ...POPULAR_SUBJECTS,
      ...papers.map((p) => p.subject).filter(Boolean),
    ])
  ).sort((a, b) => a.localeCompare(b));

  const matchedPapers = filterMatchingLibraryPapers(papers, config);
  const structuredCount = matchedPapers.filter((p) =>
    p.sections?.some((s) => Array.isArray(s.questions) && s.questions.length > 0)
  ).length;
  const attachedFileCount = matchedPapers.length - structuredCount;

  // Suggest chapters from matched papers if available
  const suggestedChapters = Array.from(
    new Set(
      matchedPapers
        .flatMap((p) => [p.chapter, ...(p.tags || [])])
        .filter((v): v is string => Boolean(v && v.trim().length > 1))
    )
  ).slice(0, 12);

  const handleAddChapter = () => {
    const trimmed = chapterInput.trim();
    if (!trimmed) return;
    if (!config.selectedChapters.includes(trimmed)) {
      onChangeConfig({
        ...config,
        selectedChapters: [...config.selectedChapters, trimmed],
      });
    }
    setChapterInput('');
  };

  const handleToggleChapter = (chapter: string) => {
    const exists = config.selectedChapters.includes(chapter);
    onChangeConfig({
      ...config,
      selectedChapters: exists
        ? config.selectedChapters.filter((c) => c !== chapter)
        : [...config.selectedChapters, chapter],
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    if (file.size > 15 * 1024 * 1024) {
      setUploadError('File exceeds 15 MB limit. Please upload a smaller PDF, DOCX, or image.');
      return;
    }

    setIsUploading(true);
    try {
      await onUploadMaterial(file, selectedMaterialType);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to extract uploaded file.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left 7 Cols: Exam Configuration */}
      <div className="lg:col-span-7 space-y-5">
        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-5">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-divider)] pb-4">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[var(--color-blue)]" />
                <span>Smart Exam Configuration</span>
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Configure your target exam parameters so Studify analyzes matching historical PYQs and syllabus focus areas.
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-[var(--color-blue)] bg-[var(--accent-blue-bg)] px-2.5 py-1 rounded-lg shrink-0 tabular-nums">
              {matchedPapers.length} PYQs matched
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Exam Board */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Exam Board / Target Exam
              </label>
              <select
                value={config.examBoard}
                onChange={(e) => onChangeConfig({ ...config, examBoard: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              >
                {EXAM_BOARDS.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
                <option value="State Board">State Board</option>
                <option value="University / College">University / College</option>
              </select>
            </div>

            {/* Class / Level */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Class / Level
              </label>
              <select
                value={config.grade}
                onChange={(e) => onChangeConfig({ ...config, grade: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              >
                {GRADE_LEVELS.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
                <option value="Undergraduate">Undergraduate</option>
              </select>
            </div>

            {/* Subject */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Subject
              </label>
              <input
                type="text"
                list="predictor-subjects-list"
                value={config.subject}
                onChange={(e) => onChangeConfig({ ...config, subject: e.target.value })}
                placeholder="e.g. Physics, Mathematics, Chemistry"
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              />
              <datalist id="predictor-subjects-list">
                {liveSubjects.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            {/* Academic Year */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Target Academic Year
              </label>
              <select
                value={config.academicYear}
                onChange={(e) => onChangeConfig({ ...config, academicYear: Number(e.target.value) })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
                <option value={2027}>2027</option>
              </select>
            </div>

            {/* Examination Type */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Examination Type
              </label>
              <select
                value={config.examType}
                onChange={(e) => onChangeConfig({ ...config, examType: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              >
                {EXAM_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>

            {/* Target Exam Date */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[var(--color-orange)]" />
                <span>Target Exam Date</span>
              </label>
              <input
                type="date"
                value={config.targetExamDate}
                onChange={(e) => onChangeConfig({ ...config, targetExamDate: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              />
            </div>

            {/* Total Marks */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Total Marks
              </label>
              <input
                type="number"
                min={10}
                max={300}
                value={config.totalMarks}
                onChange={(e) =>
                  onChangeConfig({ ...config, totalMarks: Math.max(10, Number(e.target.value) || 80) })
                }
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] font-mono focus:outline-none focus:border-[var(--input-focus)]"
              />
            </div>

            {/* Duration */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Duration (Minutes)
              </label>
              <input
                type="number"
                min={15}
                max={360}
                value={config.durationMinutes}
                onChange={(e) =>
                  onChangeConfig({ ...config, durationMinutes: Math.max(15, Number(e.target.value) || 180) })
                }
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-sm text-[var(--text-primary)] font-mono focus:outline-none focus:border-[var(--input-focus)]"
              />
            </div>
          </div>

          {/* Chapters / Syllabus Selection */}
          <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
            <label className="block text-xs font-semibold text-[var(--text-secondary)]">
              Chapters / Syllabus Scope (optional — leave empty for full syllabus)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={chapterInput}
                onChange={(e) => setChapterInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddChapter();
                  }
                }}
                placeholder="Add chapter or unit name (press Enter)"
                className="flex-1 px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs sm:text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              />
              <button
                type="button"
                onClick={handleAddChapter}
                className="btn-charcoal px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
              >
                Add Chapter
              </button>
            </div>

            {config.selectedChapters.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {config.selectedChapters.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => handleToggleChapter(ch)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/25 text-xs font-medium cursor-pointer hover:opacity-80"
                    title="Click to remove"
                  >
                    <span>{ch}</span>
                    <span className="text-[10px]">×</span>
                  </button>
                ))}
              </div>
            )}

            {suggestedChapters.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] text-[var(--text-muted)]">
                  Detected from matching PYQs (click to include):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {suggestedChapters.map((ch) => {
                    const active = config.selectedChapters.includes(ch);
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => handleToggleChapter(ch)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-green-bg)] text-[var(--color-green)] border-[var(--color-green)]/30'
                            : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] border-[var(--border-divider)] hover:border-[var(--border-hover)]'
                        }`}
                      >
                        {active ? '✓ ' : '+ '}
                        {ch}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Syllabus Notes & Additional Info */}
          <div className="grid grid-cols-1 gap-3 pt-1">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Pasted Syllabus / Deleted Portions (optional)
              </label>
              <textarea
                rows={3}
                value={config.syllabusText}
                onChange={(e) => onChangeConfig({ ...config, syllabusText: e.target.value })}
                placeholder="Paste chapter list, weightage blueprint, or deleted syllabus notes..."
                className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)] resize-y"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Additional Instructions / Teacher Emphasis
              </label>
              <input
                type="text"
                value={config.additionalInfo}
                onChange={(e) => onChangeConfig({ ...config, additionalInfo: e.target.value })}
                placeholder="e.g. Focus more on numericals and assertion-reasoning competency questions"
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Right 5 Cols: PYQ Evidence Coverage + Upload Your Own Materials + Run CTA */}
      <div className="lg:col-span-5 space-y-5">
        {/* Upload Your Own Materials */}
        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Upload className="w-4 h-4 text-[var(--color-green)]" />
                <span>Upload Your Own Materials</span>
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Add syllabus PDFs, school papers, sample papers, or notes (PDF, DOCX, PNG/JPG/WEBP, TXT/MD).
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={selectedMaterialType}
              onChange={(e) => setSelectedMaterialType(e.target.value as MaterialCategory)}
              className="flex-1 px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--input-focus)]"
            >
              {MATERIAL_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>

            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/webp,text/plain,text/markdown"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="btn-success px-4 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Extracting...</span>
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload File</span>
                </>
              )}
            </button>
          </div>

          {uploadError && (
            <div className="p-2.5 rounded-xl bg-[var(--accent-red-bg)] border border-[var(--color-red)]/30 text-xs text-[var(--color-red)] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {materials.length === 0 ? (
            <div className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-dashed border-[var(--border-divider)] text-center text-xs text-[var(--text-muted)]">
              No personal materials uploaded yet. Uploaded documents are privately stored and extracted for your predictions.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {materials.map((mat) => (
                <div
                  key={mat.id}
                  className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-[var(--color-teal)] shrink-0" />
                        <span className="truncate">{mat.fileName}</span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 flex flex-wrap items-center gap-2">
                        <span>{MATERIAL_TYPES.find((t) => t.value === mat.materialType)?.label || mat.materialType}</span>
                        <span>·</span>
                        <span>{(mat.fileSizeBytes / 1024).toFixed(0)} KB</span>
                        {mat.topicsDetected.length > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-[var(--color-green)]">{mat.topicsDetected.length} topics detected</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewMaterialId((prev) => (prev === mat.id ? null : mat.id))
                        }
                        className="btn-outline p-1.5 rounded-lg cursor-pointer"
                        title="Preview extracted content"
                        aria-label="Preview extracted content"
                      >
                        {previewMaterialId === mat.id ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleMaterialIncluded(mat.id)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer ${
                          mat.included
                            ? 'bg-[var(--accent-green-bg)] text-[var(--color-green)] border-[var(--color-green)]/30'
                            : 'bg-[var(--surface-main)] text-[var(--text-muted)] border-[var(--border-divider)]'
                        }`}
                      >
                        {mat.included ? 'Included' : 'Excluded'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMaterial(mat)}
                        className="p-1.5 rounded-lg bg-[var(--accent-red-bg)] text-[var(--color-red)] border border-[var(--color-red)]/25 cursor-pointer hover:opacity-90"
                        title="Delete material"
                        aria-label="Delete material"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {previewMaterialId === mat.id && (
                    <div className="p-2.5 rounded-lg bg-[var(--surface-main)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] max-h-36 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                      {mat.extractedText || mat.summary || 'No text content available.'}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Matched PYQ Evidence Summary & Run Action */}
        <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Layers className="w-4 h-4 text-[var(--color-purple)]" />
              <span>Evidence Engine Scope</span>
            </h3>
            <span className="text-xs font-mono text-[var(--text-muted)]">
              {config.subject || 'Subject not set'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
              <div className="text-lg font-bold text-[var(--color-blue)] tabular-nums">
                {matchedPapers.length}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">Library PYQs</div>
            </div>
            <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
              <div className="text-lg font-bold text-[var(--color-green)] tabular-nums">
                {structuredCount}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">Structured</div>
            </div>
            <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)]">
              <div className="text-lg font-bold text-[var(--color-orange)] tabular-nums">
                {materials.filter((m) => m.included).length}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">User Files</div>
            </div>
          </div>

          {attachedFileCount > 0 && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] cursor-pointer text-xs">
              <input
                type="checkbox"
                checked={deepScanAttachedFiles}
                onChange={(e) => onToggleDeepScan(e.target.checked)}
                className="mt-0.5 accent-[var(--solid-blue)]"
              />
              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  Deep-read attached PDF & photo PYQs ({attachedFileCount} file{attachedFileCount > 1 ? 's' : ''})
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Reads up to 5 recent attached PDF/image papers via multimodal OCR so predictions reflect actual printed questions.
                </div>
              </div>
            </label>
          )}

          {!aiConfigured && (
            <div className="p-3 rounded-xl bg-[var(--accent-yellow-bg)] border border-[var(--color-yellow)]/35 text-xs text-[var(--color-yellow)] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                The server AI prediction engine is not configured yet. Historical PYQ statistics remain available while AI generation awaits server configuration.
              </span>
            </div>
          )}

          {matchedPapers.length === 0 && (
            <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-xs text-[var(--text-secondary)] flex items-start gap-2">
              <BookOpen className="w-4 h-4 text-[var(--color-teal)] shrink-0 mt-0.5" />
              <span>
                No Community PYQs currently match <strong>{config.examBoard} · {config.grade} · {config.subject}</strong>. Upload your own syllabus/PYQs above or generate an evidence-weighted syllabus prediction.
              </span>
            </div>
          )}

          {progressText && (
            <div className="p-3 rounded-xl bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/25 text-xs text-[var(--color-blue)] flex items-center gap-2 font-medium">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{progressText}</span>
            </div>
          )}

          <button
            type="button"
            disabled={isGenerating || !config.subject.trim()}
            onClick={onRunPrediction}
            className="w-full py-3 px-4 btn-primary rounded-xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-xs"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Analyzing PYQs & Generating Predictions...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Generate AI Exam Predictions</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-[var(--text-muted)] text-center flex items-center justify-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-green)] shrink-0" />
            <span>Practice predictions grounded in available historical PYQ evidence.</span>
          </p>
        </div>
      </div>
    </div>
  );
};
