export type WorkspaceProjectTab = 'tasks' | 'papers' | 'notes' | 'revision' | 'resources';

export interface OpenWorkspaceProjectDetail {
  projectId?: string;
  tab?: WorkspaceProjectTab;
  autoOpenNoteComposer?: boolean;
  toastMessage?: string;
  toastVariant?: 'info' | 'error';
}

export const STUDIFY_OPEN_WORKSPACE_EVENT = 'studify:open-workspace';

export function scrollToTopSmooth(): void {
  if (typeof window === 'undefined') return;
  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({
    top: 0,
    behavior: prefersReducedMotion ? 'auto' : 'smooth',
  });
}

export function requestWorkspaceNavigation(detail: OpenWorkspaceProjectDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<OpenWorkspaceProjectDetail>(STUDIFY_OPEN_WORKSPACE_EVENT, {
      detail,
    })
  );
}
