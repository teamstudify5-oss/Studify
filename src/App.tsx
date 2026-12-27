import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { Navbar } from './components/Navbar';
import { AuthModal } from './components/AuthModal';
import { LoginRequiredModal } from './components/LoginRequiredModal';
import { LandingPage } from './pages/LandingPage';
import { AboutPage } from './pages/AboutPage';
import { BrowsePage } from './pages/BrowsePage';
import { PaperDetailsPage } from './pages/PaperDetailsPage';
import { ProfilePage } from './pages/ProfilePage';
import { UploadPage } from './pages/UploadPage';
import { AdminPage } from './pages/AdminPage';
import { SubmissionsPage } from './pages/SubmissionsPage';
import { AuthPage } from './pages/AuthPage';
import { Paper, FilterState } from './types';
import { storageService } from './services/storage';
import { ProtectedRoute } from './components/ProtectedRoute';
import { supabase } from './supabaseClient.js';
import { WorkspacePage } from './pages/WorkspacePage';
import { CommandCenter } from './components/workspace/CommandCenter';
import { QuickCaptureModal } from './components/workspace/QuickCaptureModal';
import { WorkspaceOnboardingModal } from './components/workspace/WorkspaceOnboardingModal';
import { CreateProjectModal, PostCreateAction } from './components/workspace/CreateProjectModal';
import { workspaceService } from './services/workspaceService';
import { StudyProject } from './types/workspace';
import { downloadPaperAsset } from './services/paperDownloadService';
import { DownloadLimitModal } from './components/DownloadLimitModal';
import { downloadQuotaService, DownloadQuota } from './services/downloadQuotaService';
import { PaperRequestBoard } from './components/PaperRequestBoard';
import { FulfillRequestTarget } from './types/requests';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { SupportCenterPage } from './pages/SupportCenterPage';
import { inspectRecoveryUrlState } from './utils/authRedirects';
import { communityPyqService } from './services/communityPyqService';
import {
  OpenWorkspaceProjectDetail,
  STUDIFY_OPEN_WORKSPACE_EVENT,
  WorkspaceProjectTab,
  scrollToTopSmooth,
} from './utils/navigation';

function MainApp() {
  const { isAuthenticated, currentUser, authReady, isPasswordRecovery, openAuthModal } = useAuth();
  const [forgotPasswordPrefillEmail, setForgotPasswordPrefillEmail] = useState<string>('');
  const [openTeamInbox, setOpenTeamInbox] = useState(false);
  const [currentTab, setCurrentTab] = useState<string>('home');

  useEffect(() => {
    if (currentTab !== 'admin' && currentTab !== 'support') setOpenTeamInbox(false);
  }, [currentTab]);
  const currentTabRef = useRef<string>('home');
  const [selectedPaper, setSelectedPaper] = useState<Paper | null>(null);
  const [browseFilters, setBrowseFilters] = useState<Partial<FilterState> & { search?: string }>({});
  const [papers, setPapers] = useState<Paper[]>([]);
  const [isLoadingPapers, setIsLoadingPapers] = useState<boolean>(true);
  const [papersError, setPapersError] = useState<string | null>(null);
  const papersLoadSeqRef = useRef<number>(0);
  const isFetchingPapersRef = useRef<boolean>(false);
  const lastSyncedAuthUserIdRef = useRef<string | null | undefined>(undefined);
  const [savedPaperIds, setSavedPaperIds] = useState<string[]>([]);
  const [isLoginRequiredOpen, setIsLoginRequiredOpen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastVariant, setToastVariant] = useState<'info' | 'error'>('info');
  const activeDownloadsRef = useRef<Set<string>>(new Set());
  const [downloadingPaperIds, setDownloadingPaperIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    currentTabRef.current = currentTab;
  }, [currentTab]);

  // Student Workspace & Command Center State
  const [isCommandCenterOpen, setIsCommandCenterOpen] = useState<boolean>(false);
  const [isQuickCaptureOpen, setIsQuickCaptureOpen] = useState<boolean>(false);
  const [isWorkspaceOnboardingOpen, setIsWorkspaceOnboardingOpen] = useState<boolean>(false);
  const [isGlobalCreateProjectOpen, setIsGlobalCreateProjectOpen] = useState<boolean>(false);
  const [globalCaptureDefaultProjectId, setGlobalCaptureDefaultProjectId] = useState<string | undefined>(undefined);
  const [selectedWorkspaceProjectId, setSelectedWorkspaceProjectId] = useState<string | undefined>(undefined);
  const [selectedWorkspaceProjectTab, setSelectedWorkspaceProjectTab] = useState<WorkspaceProjectTab>('tasks');
  const [workspaceNavNonce, setWorkspaceNavNonce] = useState<number>(0);
  const [autoOpenProjectNoteComposer, setAutoOpenProjectNoteComposer] = useState<boolean>(false);
  const [fulfillRequestTarget, setFulfillRequestTarget] = useState<FulfillRequestTarget | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Feature 2: PDF Download Quota State
  const [isDownloadLimitModalOpen, setIsDownloadLimitModalOpen] = useState<boolean>(false);
  const [downloadQuota, setDownloadQuota] = useState<DownloadQuota | null>(null);

  useEffect(() => {
    downloadQuotaService.getQuota().then(setDownloadQuota);
  }, []);

  useEffect(() => {
    if (isAuthenticated && currentUser?.id) {
      downloadQuotaService.mergeAnonymousQuotaIntoUser(currentUser.id).then(setDownloadQuota);
    } else {
      downloadQuotaService.getQuota().then(setDownloadQuota);
    }
  }, [isAuthenticated, currentUser?.id]);

  const showToast = useCallback((msg: string, variant: 'info' | 'error' = 'info') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastVariant(variant);
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, variant === 'error' ? 4200 : 3000);
  }, []);

  const openWorkspaceProject = useCallback(
    ({
      projectId,
      tab = 'tasks',
      autoOpenNoteComposer = false,
      toastMessage: msg,
      toastVariant: variant = 'info',
    }: OpenWorkspaceProjectDetail) => {
      if (projectId) {
        setSelectedWorkspaceProjectId(projectId);
        workspaceService.recordSessionState({ activeProjectId: projectId, lastActiveTab: 'workspace' });
      } else {
        workspaceService.recordSessionState({ lastActiveTab: 'workspace' });
      }
      setSelectedWorkspaceProjectTab(tab);
      setAutoOpenProjectNoteComposer(Boolean(autoOpenNoteComposer));
      setWorkspaceNavNonce((n) => n + 1);
      setCurrentTab('workspace');
      scrollToTopSmooth();
      if (msg) {
        showToast(msg, variant);
      }
    },
    [showToast]
  );

  const loadPublicPapers = useCallback(async () => {
    const seq = ++papersLoadSeqRef.current;
    isFetchingPapersRef.current = true;
    setIsLoadingPapers(true);
    setPapersError(null);

    try {
      const papersRes = await storageService.fetchPapersFromSupabaseWithStatus();
      if (seq !== papersLoadSeqRef.current) return;

      if (papersRes.synced) {
        setPapers(papersRes.papers);
        setPapersError(null);

        const validIds = new Set(papersRes.papers.map((p) => p.id));

        // Refresh selectedPaper from authoritative feed, but keep it intact when viewing
        // paper-details so PaperDetailsPage can render the official removal notice if unpublished.
        setSelectedPaper((prev) => {
          if (!prev) return null;
          if (!validIds.has(prev.id)) {
            return currentTabRef.current === 'paper-details' ? prev : null;
          }
          return papersRes.papers.find((p) => p.id === prev.id) || prev;
        });
      } else {
        // Never silently display stale local papers when Supabase sync fails
        setPapers([]);
        const errMsg = papersRes.error?.message || 'Could not load Community PYQs from Supabase.';
        setPapersError(errMsg);
        console.error('Failed to load Community PYQs from Supabase:', errMsg);
        showToast(errMsg, 'error');
      }
    } catch (err: any) {
      if (seq !== papersLoadSeqRef.current) return;
      const errMsg = err instanceof Error ? err.message : 'Could not load Community PYQs from Supabase.';
      setPapers([]);
      setPapersError(errMsg);
      console.error('Failed to load Community PYQs from Supabase:', errMsg);
      showToast(errMsg, 'error');
    } finally {
      if (seq === papersLoadSeqRef.current) {
        isFetchingPapersRef.current = false;
        setIsLoadingPapers(false);
      }
    }
  }, [showToast]);

  // Start initial public PYQ fetch immediately on mount without waiting for auth hydration.
  useEffect(() => {
    void loadPublicPapers();
  }, [loadPublicPapers]);

  // Hydrate user-scoped bookmarks and workspace references once auth hydration settles,
  // refreshing public papers only on genuine post-boot account switches.
  useEffect(() => {
    if (!authReady) return;
    let active = true;

    const nextUserId = isAuthenticated && currentUser?.id ? currentUser.id : null;
    const prevUserId = lastSyncedAuthUserIdRef.current;
    lastSyncedAuthUserIdRef.current = nextUserId;

    const shouldRefreshPapers =
      (prevUserId !== undefined && prevUserId !== nextUserId) ||
      (nextUserId !== null && !isFetchingPapersRef.current && storageService.getPapers().length === 0);

    if (shouldRefreshPapers) {
      void loadPublicPapers();
    }

    const syncUserBookmarksAndWorkspace = async () => {
      if (!nextUserId) {
        workspaceService.setStorageScope('guest');
        workspaceService.clearLocalWorkspaceCache();
        setSavedPaperIds([]);
        return;
      }

      workspaceService.setStorageScope('user');
      const savedRes = await storageService.fetchSavedPaperIdsFromSupabaseWithStatus();
      if (!active) return;
      setSavedPaperIds(savedRes.synced ? savedRes.ids : []);

      await workspaceService.syncGuestItemsToSupabaseIfAny();
      const wsRes = await workspaceService.fetchFromSupabase();
      if (active && wsRes.synced) {
        window.dispatchEvent(new CustomEvent('studify:workspace-updated'));
      }
    };

    void syncUserBookmarksAndWorkspace();

    return () => {
      active = false;
    };
  }, [authReady, isAuthenticated, currentUser?.id, loadPublicPapers]);

  useEffect(() => {
    const handleCachesCleared = () => {
      storageService.clearInMemoryState();
      setPapers([]);
      setSavedPaperIds([]);
      setSelectedPaper(null);
      downloadQuotaService.getQuota().then(setDownloadQuota);
      void loadPublicPapers();
    };
    window.addEventListener('studify:caches-cleared', handleCachesCleared);

    // Keyboard shortcut for Command Center (Cmd+K / Ctrl+K)
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandCenterOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    // Check URL path on startup and protect private pages
    const path = window.location.pathname.replace(/^\//, '').toLowerCase();
    const recoveryUrlState = inspectRecoveryUrlState(
      window.location.pathname,
      window.location.search,
      window.location.hash
    );
    const privateRoutes = ['profile', 'profile-bookmarks', 'upload', 'admin', 'submissions'];

    if (recoveryUrlState.isResetRoute || recoveryUrlState.hasRecoveryToken) {
      setCurrentTab('reset-password');
    } else if (path === 'forgot-password') {
      try {
        const emailParam = new URLSearchParams(window.location.search).get('email') || '';
        if (emailParam) setForgotPasswordPrefillEmail(emailParam);
      } catch {
        // ignore
      }
      setCurrentTab('forgot-password');
    } else if (path === 'support') {
      setCurrentTab('support');
    } else if (path === 'workspace') {
      setCurrentTab('workspace');
    } else if (path === 'requests') {
      setCurrentTab('requests');
    } else if (path === 'login') {
      setCurrentTab('login');
    } else if (path === 'signup') {
      setCurrentTab('signup');
    } else if (privateRoutes.includes(path)) {
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (!session) {
          setCurrentTab('login');
          if (window.location.pathname !== '/login') {
            window.history.pushState(null, '', '/login');
          }
        } else {
          setCurrentTab(path);
        }
      });
    }

    const handleOpenForgotPassword = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      setForgotPasswordPrefillEmail(typeof detail?.email === 'string' ? detail.email : '');
      setCurrentTab('forgot-password');
      try {
        window.history.pushState(null, '', '/forgot-password');
      } catch {
        // ignore
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('studify:open-forgot-password', handleOpenForgotPassword);

    const handleOpenWorkspaceEvent = (e: Event) => {
      const detail = (e as CustomEvent<OpenWorkspaceProjectDetail>)?.detail;
      if (detail) {
        openWorkspaceProject(detail);
      }
    };
    window.addEventListener(STUDIFY_OPEN_WORKSPACE_EVENT, handleOpenWorkspaceEvent);

    const handlePopState = () => {
      const currentPath = window.location.pathname.replace(/^\//, '').toLowerCase();
      if (currentPath === 'reset-password') {
        setCurrentTab('reset-password');
      } else if (currentPath === 'forgot-password') {
        setCurrentTab('forgot-password');
      } else if (currentPath === 'support') {
        setCurrentTab('support');
      } else if (currentPath === 'login') {
        setCurrentTab('login');
      } else if (currentPath === 'signup') {
        setCurrentTab('signup');
      } else if (privateRoutes.includes(currentPath)) {
        supabase.auth.getSession().then(({ data: { session } }) => {
          if (!session) {
            setCurrentTab('login');
            if (window.location.pathname !== '/login') {
              window.history.pushState(null, '', '/login');
            }
          } else {
            setCurrentTab(currentPath);
          }
        });
      } else if (currentPath === '' || currentPath === 'home') {
        setCurrentTab('home');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('studify:caches-cleared', handleCachesCleared);
      window.removeEventListener('studify:open-forgot-password', handleOpenForgotPassword);
      window.removeEventListener(STUDIFY_OPEN_WORKSPACE_EVENT, handleOpenWorkspaceEvent);
    };
  }, [loadPublicPapers, openWorkspaceProject]);

  // Keep user anchored on in-app password reset form while PASSWORD_RECOVERY is active;
  // only redirect login/signup -> home when NOT in password recovery mode.
  useEffect(() => {
    if (isPasswordRecovery) {
      if (currentTab !== 'reset-password' && currentTab !== 'forgot-password') {
        setCurrentTab('reset-password');
      }
      return;
    }

    if (isAuthenticated && (currentTab === 'login' || currentTab === 'signup')) {
      setCurrentTab('home');
    }
  }, [isAuthenticated, isPasswordRecovery, currentTab]);

  const handleGlobalQuickCaptureRequest = () => {
    const projects = workspaceService.getProjects();
    if (projects.length === 0) {
      setIsWorkspaceOnboardingOpen(true);
      return;
    }
    setGlobalCaptureDefaultProjectId(selectedWorkspaceProjectId || projects[0].id);
    setIsQuickCaptureOpen(true);
  };

  const handleGlobalProjectCreated = (created: StudyProject, nextAction: PostCreateAction) => {
    setIsGlobalCreateProjectOpen(false);
    setSelectedWorkspaceProjectId(created.id);
    workspaceService.recordSessionState({ activeProjectId: created.id });

    if (nextAction === 'capture') {
      setGlobalCaptureDefaultProjectId(created.id);
      setIsQuickCaptureOpen(true);
      return;
    }

    if (nextAction === 'notes') {
      openWorkspaceProject({
        projectId: created.id,
        tab: 'notes',
        autoOpenNoteComposer: true,
        toastMessage: `Created "${created.title}" — ready for notes`,
      });
      return;
    }

    openWorkspaceProject({
      projectId: created.id,
      tab: 'tasks',
      autoOpenNoteComposer: false,
      toastMessage: `Created "${created.title}"`,
    });
  };

  const handleSelectPaper = (paper: Paper) => {
    setSelectedPaper(paper);
    setCurrentTab('paper-details');
    scrollToTopSmooth();
  };

  const handleNavigateToBrowse = (filters?: Partial<FilterState> & { search?: string }) => {
    if (filters) {
      setBrowseFilters(filters);
    } else {
      setBrowseFilters({});
    }
    setCurrentTab('browse');
    scrollToTopSmooth();
  };

  const handleBookmarkPaper = (paper: Paper, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isAuthenticated) {
      setIsLoginRequiredOpen(true);
      return;
    }

    const wasAdded = storageService.toggleSavePaper(paper.id);
    setSavedPaperIds(storageService.getSavedPaperIds());
    showToast(wasAdded ? 'Saved to bookmarks' : 'Removed from bookmarks');
  };

  const handleDownloadPaper = async (paper: Paper, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();

    if (activeDownloadsRef.current.has(paper.id)) {
      return;
    }

    // Enforce download quota before starting download
    const quotaCheck = await downloadQuotaService.canDownload();
    setDownloadQuota(quotaCheck.quota);

    if (!quotaCheck.allowed) {
      setIsDownloadLimitModalOpen(true);
      return;
    }

    activeDownloadsRef.current.add(paper.id);
    setDownloadingPaperIds(new Set(activeDownloadsRef.current));
    try {
      const result = await downloadPaperAsset(paper);

      // Record download & quota ONLY after asset download actually succeeds
      storageService.recordDownload(paper.id);
      setPapers(storageService.getPapers());

      const recordResult = await downloadQuotaService.recordSuccessfulDownload(paper.id, paper.title);
      setDownloadQuota(recordResult.quota);

      const remainingNotice =
        recordResult.quota.remainingDownloads > 0
          ? `(${recordResult.quota.remainingDownloads} free downloads left)`
          : '(10/10 downloads used)';

      const prefix =
        result.kind === 'zip'
          ? 'Downloaded ZIP bundle'
          : 'Download started';

      showToast(`${prefix} ${remainingNotice}`);
    } catch (err: any) {
      const message = err instanceof Error ? err.message : 'Could not download this paper. Please try again.';
      showToast(message, 'error');
    } finally {
      activeDownloadsRef.current.delete(paper.id);
      setDownloadingPaperIds(new Set(activeDownloadsRef.current));
    }
  };

  const handlePaperSubmitted = (_newPaper: Paper) => {
    setPapers(storageService.getPapers());
    storageService.fetchPapersFromSupabaseWithStatus().then((res) => {
      if (res.synced) {
        setPapers(res.papers);
      }
    });
  };

  const handlePaperUpdated = (updated: Paper) => {
    if (updated.status === 'removed' || updated.isRemoved) {
      storageService.removePaperFromLocalCache(updated.id);
      setPapers(storageService.getPapers().filter((p) => p.id !== updated.id));
      if (selectedPaper?.id === updated.id) {
        setSelectedPaper(updated);
      }
      showToast('Paper unpublished reversibly');
      return;
    }

    storageService.savePaper(updated);
    setPapers(storageService.getPapers());
    if (selectedPaper?.id === updated.id) {
      setSelectedPaper(updated);
    }
    storageService.fetchPapersFromSupabaseWithStatus().then((res) => {
      if (res.synced) {
        setPapers(res.papers);
      }
    });
    showToast(updated.status === 'approved' || updated.status === 'active' ? 'Paper published to library' : 'Paper updated');
  };

  const handlePaperDeleted = (id: string) => {
    storageService.removePaperFromLocalCache(id);
    workspaceService.removePaperReferenceEverywhere(id);
    setPapers(storageService.getPapers());
    setSavedPaperIds(storageService.getSavedPaperIds());
    if (selectedPaper?.id === id) {
      setSelectedPaper(null);
      if (currentTab === 'paper-details') {
        setCurrentTab('browse');
      }
    }
    Promise.all([
      storageService.fetchPapersFromSupabaseWithStatus(),
      storageService.fetchSavedPaperIdsFromSupabaseWithStatus(),
    ]).then(([papersRes, savedRes]) => {
      if (papersRes.synced) {
        setPapers(papersRes.papers);
      }
      if (savedRes.synced) {
        setSavedPaperIds(savedRes.ids);
      }
    });
    showToast('Paper deleted');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] transition-colors duration-200 relative overflow-x-hidden">
      {/* Full-Width Sticky Top Navigation */}
      <div className="sticky top-0 z-40">
        <Navbar
          currentTab={currentTab}
          setCurrentTab={(tab) => {
            const privateRoutes = ['profile', 'profile-bookmarks', 'upload', 'admin', 'submissions'];
            if (privateRoutes.includes(tab)) {
              supabase.auth.getSession().then(({ data: { session } }) => {
                if (!session) {
                  setCurrentTab('login');
                  if (window.location.pathname !== '/login') {
                    window.history.pushState(null, '', '/login');
                  }
                  return;
                }
                setCurrentTab(tab);
                workspaceService.recordSessionState({ lastActiveTab: tab });
                window.scrollTo({ top: 0, behavior: 'smooth' });
              });
              return;
            }
            setCurrentTab(tab);
            workspaceService.recordSessionState({ lastActiveTab: tab });
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onRequireLogin={() => setIsLoginRequiredOpen(true)}
          onOpenCommandCenter={() => setIsCommandCenterOpen(true)}
        />
      </div>

      {/* Main Workspace Area */}
      <main className="flex-1 relative z-10 pb-12">
        <div
          key={currentTab === 'paper-details' ? `paper-details-${selectedPaper?.id || 'none'}` : currentTab}
          className="studify-page-enter"
        >
        {currentTab === 'home' && (
          <LandingPage
            samplePapers={papers}
            isLoadingPapers={isLoadingPapers}
            papersError={papersError}
            onRetryLoadPapers={loadPublicPapers}
            onNavigateToSearch={(filters) => handleNavigateToBrowse(filters)}
            onSelectPaper={handleSelectPaper}
          />
        )}

        {currentTab === 'about' && (
          <AboutPage
            onExploreMaterials={() => {
              setCurrentTab('browse');
              scrollToTopSmooth();
            }}
            onNavigateToHome={() => {
              setCurrentTab('home');
              scrollToTopSmooth();
            }}
          />
        )}

        {currentTab === 'browse' && (
          <BrowsePage
            papers={papers}
            initialFilters={browseFilters}
            onSelectPaper={handleSelectPaper}
            onDownloadPaper={handleDownloadPaper}
            onBookmarkPaper={handleBookmarkPaper}
            onAddedToProject={(projName, projId, paperTitle) => {
              openWorkspaceProject({
                projectId: projId,
                tab: 'papers',
                toastMessage: `Added "${paperTitle}" to ${projName}`,
              });
            }}
            onPaperUpdated={handlePaperUpdated}
            onPaperDeleted={handlePaperDeleted}
            savedPaperIds={savedPaperIds}
            downloadingPaperIds={downloadingPaperIds}
            isLoadingPapers={isLoadingPapers}
            papersError={papersError}
            onRetryLoadPapers={loadPublicPapers}
          />
        )}

        {currentTab === 'paper-details' && selectedPaper && (
          <PaperDetailsPage
            paper={selectedPaper}
            allPapers={papers}
            onBack={() => setCurrentTab('browse')}
            onSelectPaper={handleSelectPaper}
            onDownloadPaper={handleDownloadPaper}
            onBookmarkPaper={handleBookmarkPaper}
            onOpenWorkspaceProject={openWorkspaceProject}
            isBookmarked={savedPaperIds.includes(selectedPaper.id)}
            onRequireLogin={() => setIsLoginRequiredOpen(true)}
            onPaperUpdated={handlePaperUpdated}
            onPaperDeleted={handlePaperDeleted}
            downloadingPaperIds={downloadingPaperIds}
          />
        )}

        {(currentTab === 'profile' || currentTab === 'profile-bookmarks') && (
          <ProtectedRoute onRedirectToLogin={() => setCurrentTab('login')}>
            <ProfilePage
              papers={papers}
              initialSection={currentTab === 'profile-bookmarks' ? 'bookmarks' : 'overview'}
              onSelectPaper={handleSelectPaper}
              onNavigateToBrowse={() => {
                setCurrentTab('browse');
                scrollToTopSmooth();
              }}
              onNavigateToUpload={() => {
                setCurrentTab('upload');
                scrollToTopSmooth();
              }}
              onDownloadPaper={handleDownloadPaper}
              onBookmarkPaper={handleBookmarkPaper}
              savedPaperIds={savedPaperIds}
              onPaperUpdated={handlePaperUpdated}
              onPaperDeleted={handlePaperDeleted}
              onRedirectToLogin={() => setCurrentTab('login')}
              downloadingPaperIds={downloadingPaperIds}
            />
          </ProtectedRoute>
        )}

        {currentTab === 'requests' && (
          <PaperRequestBoard
            onRequireLogin={() => setIsLoginRequiredOpen(true)}
            onFulfillRequest={(target) => {
              setFulfillRequestTarget(target);
              setCurrentTab('upload');
              scrollToTopSmooth();
            }}
            onSelectFulfilledPaper={async (paperId) => {
              const found = papers.find((p) => p.id === paperId) || storageService.getPaperById(paperId);
              if (found) {
                handleSelectPaper(found);
                return;
              }
              const livePaper = await communityPyqService.getCommunityPyqById(paperId);
              if (livePaper) {
                storageService.savePaper(livePaper);
                setPapers(storageService.getPapers());
                handleSelectPaper(livePaper);
              } else {
                setCurrentTab('browse');
                scrollToTopSmooth();
              }
            }}
          />
        )}

        {currentTab === 'upload' && (
          <ProtectedRoute onRedirectToLogin={() => setCurrentTab('login')}>
            <UploadPage
              onPaperSubmitted={handlePaperSubmitted}
              onSelectPaper={handleSelectPaper}
              onNavigateToSubmissions={() => {
                setFulfillRequestTarget(null);
                setCurrentTab('profile');
                scrollToTopSmooth();
              }}
              onNavigateToBrowse={() => {
                setFulfillRequestTarget(null);
                setCurrentTab('browse');
                scrollToTopSmooth();
              }}
              onRedirectToLogin={() => setCurrentTab('login')}
              fulfillRequest={fulfillRequestTarget}
              onClearFulfillRequest={() => setFulfillRequestTarget(null)}
            />
          </ProtectedRoute>
        )}

        {currentTab === 'admin' && (
          <ProtectedRoute onRedirectToLogin={() => setCurrentTab('login')}>
            <AdminPage
              openTeamInbox={openTeamInbox}
              papers={papers}
              onPaperUpdated={handlePaperUpdated}
              onPaperDeleted={handlePaperDeleted}
              onSelectPaper={handleSelectPaper}
              onRedirectToLogin={() => setCurrentTab('login')}
            />
          </ProtectedRoute>
        )}

        {currentTab === 'submissions' && (
          <ProtectedRoute onRedirectToLogin={() => setCurrentTab('login')}>
            <SubmissionsPage
              papers={papers}
              onSelectPaper={handleSelectPaper}
              onNavigateToUpload={() => {
                setCurrentTab('upload');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onPaperDeleted={handlePaperDeleted}
              onPaperUpdated={handlePaperUpdated}
              onRedirectToLogin={() => setCurrentTab('login')}
            />
          </ProtectedRoute>
        )}

        {(currentTab === 'login' || currentTab === 'signup') && (
          <AuthPage
            initialMode={currentTab === 'signup' ? 'signup' : 'login'}
            initialEmail={forgotPasswordPrefillEmail}
            onSwitchMode={(mode) => {
              setCurrentTab(mode);
              try {
                const url = new URL(window.location.href);
                url.pathname = `/${mode}`;
                window.history.pushState(null, '', url.toString());
              } catch {
                // ignore
              }
            }}
            onForgotPassword={(prefilledEmail) => {
              setForgotPasswordPrefillEmail(prefilledEmail);
              setCurrentTab('forgot-password');
              try {
                window.history.pushState(null, '', '/forgot-password');
              } catch {
                // ignore
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onNavigateToHome={() => {
              setCurrentTab('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onNavigateToBrowse={() => {
              setCurrentTab('browse');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {(currentTab === 'forgot-password' || currentTab === 'reset-password') && (
          <ForgotPasswordPage
            mode={currentTab === 'reset-password' ? 'reset' : 'forgot'}
            initialEmail={forgotPasswordPrefillEmail}
            onNavigateToLogin={(prefilledEmail) => {
              if (typeof prefilledEmail === 'string') {
                setForgotPasswordPrefillEmail(prefilledEmail);
              }
              setCurrentTab('login');
              try {
                window.history.pushState(null, '', '/login');
              } catch {
                // ignore
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onNavigateToHome={() => {
              setCurrentTab('home');
              try {
                window.history.pushState(null, '', '/');
              } catch {
                // ignore
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onSwitchToForgot={() => {
              setCurrentTab('forgot-password');
              try {
                window.history.pushState(null, '', '/forgot-password');
              } catch {
                // ignore
              }
            }}
          />
        )}

        {currentTab === 'support' && (
          <SupportCenterPage
            onOpenTeamInbox={() => {
              setOpenTeamInbox(true);
              setCurrentTab('admin');
              scrollToTopSmooth();
            }}
            onRequireLogin={() => openAuthModal('login')}
            onRequireSignup={() => openAuthModal('signup')}
          />
        )}

        {currentTab === 'workspace' && (
          <WorkspacePage
            papers={papers}
            onSelectPaper={handleSelectPaper}
            onDownloadPaper={handleDownloadPaper}
            onNavigateToBrowse={() => {
              setCurrentTab('browse');
              scrollToTopSmooth();
            }}
            initialProjectId={selectedWorkspaceProjectId}
            initialProjectTab={selectedWorkspaceProjectTab}
            navigationNonce={workspaceNavNonce}
            autoOpenNoteComposer={autoOpenProjectNoteComposer}
            onNotify={showToast}
          />
        )}
        </div>
      </main>

      {/* Solid Footer */}
      <footer className="relative z-10 border-t border-[var(--border-divider)] py-8 px-4 text-xs text-[var(--text-secondary)] text-center bg-[var(--surface-main)]">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2 font-bold text-[var(--text-primary)]">
            <span className="text-[var(--color-blue)]">Studify</span>
            <span className="text-[var(--border-divider)]">·</span>
            <span className="text-[11px] text-[var(--text-secondary)] font-normal">Personal Study Workspace & PYQ Library</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-[var(--text-secondary)]">
            <button onClick={() => { setCurrentTab('home'); scrollToTopSmooth(); }} className="hover:text-[var(--color-blue)] transition-colors cursor-pointer">Home</button>
            <button onClick={() => { setCurrentTab('workspace'); scrollToTopSmooth(); }} className="hover:text-[var(--color-blue)] font-semibold transition-colors cursor-pointer">Study Workspace</button>
            <button onClick={() => { setCurrentTab('browse'); scrollToTopSmooth(); }} className="hover:text-[var(--color-blue)] transition-colors cursor-pointer">Explore PYQs</button>
            <button onClick={() => { setCurrentTab('requests'); scrollToTopSmooth(); }} className="hover:text-[var(--color-blue)] transition-colors cursor-pointer">Paper Requests</button>
            <button onClick={() => { setCurrentTab('support'); scrollToTopSmooth(); }} className="hover:text-[var(--color-blue)] transition-colors cursor-pointer">Team Support</button>
            <button onClick={() => { setCurrentTab('about'); scrollToTopSmooth(); }} className="hover:text-[var(--color-blue)] transition-colors cursor-pointer">About</button>
            <button onClick={() => { setCurrentTab('upload'); scrollToTopSmooth(); }} className="hover:text-[var(--color-blue)] transition-colors cursor-pointer">Upload</button>
            <button onClick={() => { setCurrentTab('login'); scrollToTopSmooth(); }} className="hover:text-[var(--color-blue)] transition-colors cursor-pointer">Sign In</button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">Free Public Student Archive</p>
        </div>
      </footer>

      {/* Universal Quick Search Modal (Cmd+K / Ctrl+K) */}
      <CommandCenter
        isOpen={isCommandCenterOpen}
        onClose={() => setIsCommandCenterOpen(false)}
        papers={papers}
        onNavigate={(tab) => {
          setCurrentTab(tab);
          scrollToTopSmooth();
        }}
        onSelectPaper={handleSelectPaper}
        onOpenProject={(projectId, tab = 'tasks') => {
          openWorkspaceProject({ projectId, tab, autoOpenNoteComposer: false });
        }}
        onOpenQuickCapture={handleGlobalQuickCaptureRequest}
      />

      {/* Global Project Workspace Onboarding Gate */}
      <WorkspaceOnboardingModal
        isOpen={isWorkspaceOnboardingOpen}
        onClose={() => setIsWorkspaceOnboardingOpen(false)}
        onContinue={() => {
          setIsWorkspaceOnboardingOpen(false);
          setIsGlobalCreateProjectOpen(true);
        }}
      />

      {/* Global Create Project Modal */}
      <CreateProjectModal
        isOpen={isGlobalCreateProjectOpen}
        onClose={() => setIsGlobalCreateProjectOpen(false)}
        onCreated={handleGlobalProjectCreated}
        fromQuickCaptureGate={true}
      />

      {/* Global Quick Note Modal */}
      <QuickCaptureModal
        isOpen={isQuickCaptureOpen}
        onClose={() => setIsQuickCaptureOpen(false)}
        defaultProjectId={globalCaptureDefaultProjectId}
        onSaved={(title, projectId) => {
          if (projectId) {
            openWorkspaceProject({
              projectId,
              tab: 'notes',
              toastMessage: `Saved "${title}" to project notes`,
            });
          } else {
            showToast(`Saved note: ${title}`);
          }
        }}
        onOpenProjectNotes={(projectId) => {
          openWorkspaceProject({
            projectId,
            tab: 'notes',
            autoOpenNoteComposer: true,
          });
        }}
        onRequestCreateProject={() => setIsGlobalCreateProjectOpen(true)}
      />

      {/* Sign-in Modal */}
      <AuthModal />

      {/* "Make Studify Yours" Login Required Dialog */}
      <LoginRequiredModal
        isOpen={isLoginRequiredOpen}
        onClose={() => setIsLoginRequiredOpen(false)}
        onSignIn={() => openAuthModal('login')}
        onCreateAccount={() => openAuthModal('signup')}
      />

      {/* Feature 2: PDF Download Quota Exhausted & Contribution Unlock Modal */}
      <DownloadLimitModal
        isOpen={isDownloadLimitModalOpen}
        onClose={() => setIsDownloadLimitModalOpen(false)}
        quota={downloadQuota}
        isAuthenticated={isAuthenticated}
        onNavigateToUpload={() => {
          setIsDownloadLimitModalOpen(false);
          setCurrentTab('upload');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onRequireLogin={() => {
          setIsDownloadLimitModalOpen(false);
          setIsLoginRequiredOpen(true);
        }}
      />

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed bottom-6 right-6 z-50 bg-[var(--surface-main)] text-[var(--text-primary)] border text-xs px-3.5 py-2.5 rounded-xl shadow-[var(--shadow-popover)] animate-in fade-in slide-in-from-bottom-2 flex items-center gap-2.5 ${
            toastVariant === 'error'
              ? 'border-[var(--color-red)]'
              : 'border-[var(--border-divider)]'
          }`}
        >
          <div
            className={`w-2 h-2 rounded-full shrink-0 ${
              toastVariant === 'error'
                ? 'bg-[var(--solid-red)]'
                : toastMessage.toLowerCase().includes('download') || toastMessage.toLowerCase().includes('published')
                  ? 'bg-[var(--solid-green)]'
                  : 'bg-[var(--solid-blue)]'
            }`}
          />
          <span className="font-medium">{toastMessage}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <MainApp />
      </AuthProvider>
    </ThemeProvider>
  );
}
