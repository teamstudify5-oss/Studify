import React, { useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { ExamStudyPlan, StudyPlanTask } from '../../types/predictor';

interface StudyPlannerViewProps {
  studyPlan: ExamStudyPlan | null;
  isGenerating: boolean;
  hasActivePrediction: boolean;
  onGeneratePlan: () => void;
  onToggleTask: (taskId: string) => void;
  onUpdateReminderTime: (taskId: string, time: string) => void;
}

export const StudyPlannerView: React.FC<StudyPlannerViewProps> = ({
  studyPlan,
  isGenerating,
  hasActivePrediction,
  onGeneratePlan,
  onToggleTask,
  onUpdateReminderTime,
}) => {
  const [typeFilter, setTypeFilter] = useState<'all' | StudyPlanTask['taskType']>('all');

  if (isGenerating) {
    return (
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-10 text-center shadow-[var(--shadow-card)] space-y-3">
        <Loader2 className="w-8 h-8 text-[var(--color-green)] animate-spin mx-auto" />
        <h3 className="text-sm font-bold text-[var(--text-primary)]">
          Building Your Personal AI Revision Schedule...
        </h3>
        <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
          Prioritizing high-weightage chapters, spaced mock tests, and pre-exam revision reminders up to your target date.
        </p>
      </div>
    );
  }

  if (!studyPlan) {
    return (
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-8 text-center shadow-[var(--shadow-card)] space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-[var(--accent-green-bg)] text-[var(--color-green)] flex items-center justify-center mx-auto">
          <Calendar className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h3 className="text-base font-bold text-[var(--text-primary)]">
            Personal AI Study Planner
          </h3>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Turn your exam predictions and target exam date into an actionable daily revision, practice, and mock test checklist with completion tracking.
          </p>
        </div>
        <button
          type="button"
          disabled={!hasActivePrediction}
          onClick={onGeneratePlan}
          className="btn-success px-5 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <Sparkles className="w-4 h-4" />
          <span>{hasActivePrediction ? 'Generate Study Plan' : 'Run a Prediction First'}</span>
        </button>
      </div>
    );
  }

  const totalTasks = studyPlan.tasks.length;
  const completedCount = studyPlan.tasks.filter((t) => t.completed).length;
  const progressPercent = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;

  const filteredTasks = studyPlan.tasks.filter(
    (t) => typeFilter === 'all' || t.taskType === typeFilter
  );

  // Compute days remaining if examDate is valid
  let daysRemainingLabel = 'Target Date Set';
  if (studyPlan.examDate) {
    const diffMs = new Date(studyPlan.examDate).getTime() - new Date().setHours(0, 0, 0, 0);
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    daysRemainingLabel = diffDays > 0 ? `${diffDays} days remaining` : diffDays === 0 ? 'Exam Today' : 'Exam Passed';
  }

  return (
    <div className="space-y-5">
      {/* Header & Progress Card */}
      <div className="bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--color-green)]">{studyPlan.subject}</span>
              {studyPlan.examDate && (
                <>
                  <span>·</span>
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-[var(--color-orange)]" />
                    <span>{studyPlan.examDate} ({daysRemainingLabel})</span>
                  </span>
                </>
              )}
            </div>
            <h2 className="text-lg font-bold text-[var(--text-primary)] mt-1">{studyPlan.title}</h2>
            {studyPlan.strategySummary && (
              <p className="text-xs text-[var(--text-secondary)] mt-1">{studyPlan.strategySummary}</p>
            )}
          </div>

          <button
            type="button"
            onClick={onGeneratePlan}
            className="btn-outline px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Regenerate Schedule</span>
          </button>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text-primary)]">Revision Progress</span>
            <span className="font-mono font-bold text-[var(--color-green)] tabular-nums">
              {completedCount} / {totalTasks} tasks ({progressPercent}%)
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-[var(--surface-elevated)] border border-[var(--border-divider)] overflow-hidden">
            <div
              className="h-full bg-[var(--solid-green)] transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Task Filter Tabs */}
        <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
          {[
            { id: 'all', label: 'All Tasks' },
            { id: 'revision', label: 'Chapter Revision' },
            { id: 'practice', label: 'PYQ Practice' },
            { id: 'mock_test', label: 'Mock Tests' },
            { id: 'review', label: 'Final Review' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id as typeof typeFilter)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                typeFilter === tab.id
                  ? 'btn-primary'
                  : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Daily Task Cards */}
      <div className="space-y-3">
        {filteredTasks.map((task) => {
          const typeBadgeColor =
            task.taskType === 'mock_test'
              ? 'bg-[var(--accent-purple-bg)] text-[var(--color-purple)]'
              : task.taskType === 'practice'
              ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)]'
              : task.taskType === 'review'
              ? 'bg-[var(--accent-orange-bg)] text-[var(--color-orange)]'
              : 'bg-[var(--accent-green-bg)] text-[var(--color-green)]';

          return (
            <div
              key={task.id}
              className={`bg-[var(--surface-main)] border rounded-2xl p-4 shadow-[var(--shadow-card)] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                task.completed ? 'border-[var(--color-green)]/40 opacity-85' : 'border-[var(--border-divider)]'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleTask(task.id)}
                  className="mt-0.5 cursor-pointer shrink-0 text-[var(--color-green)]"
                  aria-label={task.completed ? 'Mark task incomplete' : 'Mark task complete'}
                >
                  {task.completed ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : (
                    <Circle className="w-5 h-5 text-[var(--text-muted)] hover:text-[var(--color-blue)]" />
                  )}
                </button>

                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-mono font-semibold text-[var(--text-muted)]">
                      Day {task.dayNumber} · {task.dateLabel}
                    </span>
                    <span className={`px-2 py-0.5 rounded font-semibold capitalize ${typeBadgeColor}`}>
                      {task.taskType.replace('_', ' ')}
                    </span>
                    <span className="font-semibold text-[var(--text-secondary)]">{task.chapter}</span>
                  </div>

                  <div
                    className={`text-sm font-semibold ${
                      task.completed ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {task.taskTitle}
                  </div>

                  {task.notes && (
                    <p className="text-xs text-[var(--text-secondary)]">{task.notes}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0 pl-8 sm:pl-0 text-xs">
                <span className="flex items-center gap-1 text-[var(--text-muted)] font-mono tabular-nums">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{task.durationMinutes}m</span>
                </span>
                <label className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)] bg-[var(--surface-elevated)] border border-[var(--border-divider)] px-2 py-1 rounded-lg">
                  <Bell className="w-3 h-3 text-[var(--color-orange)]" />
                  <input
                    type="time"
                    value={task.reminderTime || '18:00'}
                    onChange={(e) => onUpdateReminderTime(task.id, e.target.value)}
                    className="bg-transparent text-[11px] font-mono text-[var(--text-primary)] focus:outline-none"
                    aria-label="Reminder time"
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
