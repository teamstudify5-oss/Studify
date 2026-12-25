import React, { useEffect } from 'react';
import { FolderPlus, ArrowRight, X } from 'lucide-react';

interface WorkspaceOnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onContinue: () => void;
}

export const WorkspaceOnboardingModal: React.FC<WorkspaceOnboardingModalProps> = ({
  isOpen,
  onClose,
  onContinue,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--modal-backdrop)] animate-in fade-in"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-onboarding-title"
        className="w-full max-w-md bg-[var(--modal-bg)] border border-[var(--border-divider)] rounded-2xl shadow-[var(--shadow-popover)] overflow-hidden text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 border-b border-[var(--border-divider)] flex items-start justify-between gap-3 bg-[var(--surface-elevated)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/30 text-[var(--color-blue)] flex items-center justify-center shrink-0">
              <FolderPlus className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 id="workspace-onboarding-title" className="text-base font-bold text-[var(--text-primary)] tracking-tight">
                Create a Project First
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Quick Notes are saved inside a Study Project
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn-outline p-1.5 rounded-lg cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3 text-xs text-[var(--text-secondary)] leading-relaxed">
          <p>
            Create a project for a subject, chapter, or upcoming exam so your past papers, study notes, and revision tasks stay organized in one place.
          </p>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[var(--border-divider)] bg-[var(--surface-elevated)] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="btn-outline px-3.5 py-2 text-xs rounded-lg cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onContinue}
            className="btn-primary px-4 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <span>Create Project</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
