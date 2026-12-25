import React, { useState, useEffect, useRef } from 'react';
import { 
  Search, 
  BookOpen, 
  Folder, 
  FileText, 
  Sparkles, 
  Bookmark, 
  UploadCloud, 
  ArrowRight, 
  X, 
  Command, 
  StickyNote,
  Inbox
} from 'lucide-react';
import { Paper } from '../../types';
import { StudyProject, QuickCaptureItem } from '../../types/workspace';
import { workspaceService } from '../../services/workspaceService';
import { WorkspaceProjectTab } from '../../utils/navigation';

interface CommandCenterProps {
  isOpen: boolean;
  onClose: () => void;
  papers: Paper[];
  onNavigate: (tab: string) => void;
  onSelectPaper: (paper: Paper) => void;
  onOpenProject: (projectId: string, tab?: WorkspaceProjectTab) => void;
  onOpenQuickCapture: () => void;
}

export const CommandCenter: React.FC<CommandCenterProps> = ({
  isOpen,
  onClose,
  papers,
  onNavigate,
  onSelectPaper,
  onOpenProject,
  onOpenQuickCapture
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const projects: StudyProject[] = workspaceService.getProjects();
  const captures: QuickCaptureItem[] = workspaceService.getQuickCaptures();

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (isOpen) {
          onClose();
        } else {
          // Trigger open via parent
        }
      }
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const normalizedQuery = query.toLowerCase().trim();

  // Filtered results (only published papers appear in quick search)
  const matchingPapers = papers
    .filter(
      (p) =>
        (p.status === 'active' || p.status === 'approved') &&
        (p.title.toLowerCase().includes(normalizedQuery) ||
          p.subject.toLowerCase().includes(normalizedQuery) ||
          p.examBoard.toLowerCase().includes(normalizedQuery) ||
          String(p.year).includes(normalizedQuery))
    )
    .slice(0, 4);

  const matchingProjects = projects
    .filter(
      (proj) =>
        proj.title.toLowerCase().includes(normalizedQuery) ||
        (proj.subject && proj.subject.toLowerCase().includes(normalizedQuery)) ||
        (proj.description && proj.description.toLowerCase().includes(normalizedQuery))
    )
    .slice(0, 3);

  const matchingCaptures = captures
    .filter(
      (c) =>
        c.content.toLowerCase().includes(normalizedQuery) ||
        (c.title && c.title.toLowerCase().includes(normalizedQuery)) ||
        c.tags.some((t) => t.toLowerCase().includes(normalizedQuery))
    )
    .slice(0, 2);

  // Quick navigation shortcuts
  const navigationActions = [
    { id: 'nav-workspace', title: 'Open Study Workspace & Projects', subtitle: 'Projects, notes & study tasks', icon: Folder, action: () => { onNavigate('workspace'); onClose(); } },
    { id: 'nav-quick-capture', title: 'Add Quick Note or Formula', subtitle: 'Save to your project scratchpad', icon: StickyNote, action: () => { onClose(); onOpenQuickCapture(); } },
    { id: 'nav-browse', title: 'Explore All Past Question Papers', subtitle: 'Search CBSE, ICSE, JEE, NEET', icon: Search, action: () => { onNavigate('browse'); onClose(); } },
    { id: 'nav-requests', title: 'Community Paper Request Board', subtitle: 'Request missing papers or fulfill open asks', icon: Inbox, action: () => { onNavigate('requests'); onClose(); } },
    { id: 'nav-bookmarks', title: 'View Saved Bookmarks', subtitle: 'Your starred papers', icon: Bookmark, action: () => { onNavigate('profile-bookmarks'); onClose(); } },
  ].filter((a) => !normalizedQuery || a.title.toLowerCase().includes(normalizedQuery) || a.subtitle.toLowerCase().includes(normalizedQuery));

  return (
    <div 
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 px-4 bg-[var(--modal-backdrop)] animate-in fade-in"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command search palette"
        className="w-full max-w-2xl bg-[var(--modal-bg)] border border-[var(--border-divider)] rounded-2xl shadow-[var(--shadow-popover)] overflow-hidden flex flex-col text-[var(--text-primary)] animate-in fade-in zoom-in-95"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div className="p-3.5 sm:p-4 border-b border-[var(--border-divider)] flex items-center gap-3 bg-[var(--surface-elevated)]">
          <Search className="w-5 h-5 text-[var(--color-blue)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a paper name, subject, study project, or quick command..."
            className="w-full bg-transparent text-sm sm:text-base text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="btn-outline p-1 rounded-md cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono bg-[var(--surface-main)] text-[var(--text-secondary)] px-2 py-1 rounded-md border border-[var(--border-divider)]">
            <Command className="w-3 h-3" /> K
          </span>
        </div>

        {/* Content Body */}
        <div className="max-h-[60vh] overflow-y-auto p-3 sm:p-4 space-y-4 divide-y divide-[var(--border-divider)]">
          {/* Projects Results */}
          {matchingProjects.length > 0 && (
            <div className="space-y-1.5 pt-2 first:pt-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-blue)] font-semibold px-2">
                Study Workspace Projects
              </div>
              {matchingProjects.map((proj) => (
                <button
                  key={proj.id}
                  onClick={() => {
                    onOpenProject(proj.id);
                    onClose();
                  }}
                  className="w-full text-left p-2.5 rounded-xl hover:bg-[var(--surface-elevated)] flex items-center justify-between group transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/25 text-[var(--color-blue)] flex items-center justify-center shrink-0">
                      <Folder className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {proj.title}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {proj.subject ? `${proj.subject} · ` : ''}{proj.paperIds.filter((id) => papers.some((p) => p.id === id)).length} attached papers · {proj.tasks.filter((t) => t.completed).length}/{proj.tasks.length} tasks
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] group-hover:translate-x-0.5 transition-all shrink-0" />
                </button>
              ))}
            </div>
          )}

          {/* Past Papers Results */}
          {matchingPapers.length > 0 && (
            <div className="space-y-1.5 pt-3">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-blue)] font-semibold px-2">
                Previous Year Papers (Studify Library)
              </div>
              {matchingPapers.map((paper) => (
                <button
                  key={paper.id}
                  onClick={() => {
                    onSelectPaper(paper);
                    onClose();
                  }}
                  className="w-full text-left p-2.5 rounded-xl hover:bg-[var(--surface-elevated)] flex items-center justify-between group transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[var(--accent-blue-bg)] border border-[var(--color-blue)]/25 text-[var(--color-blue)] flex items-center justify-center shrink-0">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {paper.title}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {paper.examBoard} · {paper.grade} · {paper.year} · {paper.totalMarks} Marks
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] text-[var(--color-blue)] font-medium group-hover:underline shrink-0">
                    View Paper →
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Quick Notes */}
          {matchingCaptures.length > 0 && (
            <div className="space-y-1.5 pt-3">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-secondary)] font-semibold px-2">
                Notes &amp; Scratchpad
              </div>
              {matchingCaptures.map((item) => (
                <div
                  key={item.id}
                  onClick={() => {
                    if (item.projectId) {
                      onOpenProject(item.projectId, 'notes');
                    } else {
                      onNavigate('workspace');
                    }
                    onClose();
                  }}
                  className="p-2.5 rounded-xl bg-[var(--surface-elevated)] hover:bg-[var(--surface-secondary)] cursor-pointer text-xs space-y-1 transition-colors"
                >
                  <div className="font-semibold text-[var(--text-primary)] flex items-center justify-between">
                    <span className="text-[var(--color-blue)]">{item.title || 'Quick Note'}</span>
                    <span className="text-[10px] text-[var(--text-secondary)]">{item.type}</span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] line-clamp-1">{item.content}</p>
                </div>
              ))}
            </div>
          )}

          {/* Navigation & Commands */}
          <div className="space-y-1.5 pt-3">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] font-semibold px-2">
              Instant Actions &amp; Navigation
            </div>
            {navigationActions.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={item.action}
                  className="w-full text-left p-2.5 rounded-xl hover:bg-[var(--surface-elevated)] flex items-center justify-between group transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-divider)] text-[var(--text-secondary)] group-hover:text-[var(--color-blue)] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] group-hover:translate-x-0.5 transition-all shrink-0" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer tip */}
        <div className="p-3 border-t border-[var(--border-divider)] bg-[var(--surface-elevated)] flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
          <span>Navigate with arrows, press <kbd className="font-mono bg-[var(--surface-main)] border border-[var(--border-divider)] px-1.5 py-0.5 rounded text-[var(--text-primary)] text-[10px]">ESC</kbd> to close</span>
          <span className="text-[var(--text-muted)] font-medium">Quick Search</span>
        </div>
      </div>
    </div>
  );
};
