import React, { useState, useEffect, useRef } from 'react';
import {
  BookOpen,
  Search,
  UploadCloud,
  Bookmark,
  User,
  ShieldAlert,
  LogOut,
  Sparkles,
  Menu,
  X,
  ChevronRight,
  Folder,
  Moon,
  Sun,
  Star,
  Inbox,
  MessageSquare,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

interface NavbarProps {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  onRequireLogin: () => void;
  onOpenCommandCenter?: () => void;
  onOpenQuickCapture?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  setCurrentTab,
  onRequireLogin,
  onOpenCommandCenter,
}) => {
  const { currentUser, isOwner, isAuthenticated, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [isLeftMenuOpen, setIsLeftMenuOpen] = useState(false);

  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const closeMenuRef = useRef<HTMLButtonElement>(null);

  // Keep keyboard focus inside the open drawer and restore it to the trigger on close.
  useEffect(() => {
    if (!isLeftMenuOpen) return;

    const drawer = drawerRef.current;
    if (!drawer) return;

    const getFocusableElements = () =>
      Array.from(
        drawer.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter(
        (element) =>
          !element.hasAttribute('disabled') &&
          element.getAttribute('aria-hidden') !== 'true' &&
          element.getClientRects().length > 0
      );

    const focusableElements = getFocusableElements();
    (focusableElements[0] ?? drawer).focus({ preventScroll: true });

    const handleTabKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;

      const elements = getFocusableElements();
      if (elements.length === 0) {
        event.preventDefault();
        drawer.focus({ preventScroll: true });
        return;
      }

      const firstElement = elements[0];
      const lastElement = elements[elements.length - 1];
      const activeElement = document.activeElement;

      if (!drawer.contains(activeElement) || !elements.includes(activeElement as HTMLElement)) {
        event.preventDefault();
        (event.shiftKey ? lastElement : firstElement).focus();
      } else if (event.shiftKey && activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleTabKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleTabKeyDown, true);
      menuTriggerRef.current?.focus({ preventScroll: true });
    };
  }, [isLeftMenuOpen]);

  // Close left menu or profile dropdown on Escape key press
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isLeftMenuOpen) setIsLeftMenuOpen(false);
        if (profileDropdownOpen) setProfileDropdownOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLeftMenuOpen, profileDropdownOpen]);

  // Lock body scroll when left drawer is open
  useEffect(() => {
    if (isLeftMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isLeftMenuOpen]);

  const handleNavClick = (tab: string) => {
    setCurrentTab(tab);
    setIsLeftMenuOpen(false);
    setProfileDropdownOpen(false);
  };

  const handleUploadClick = () => {
    setIsLeftMenuOpen(false);
    if (!isAuthenticated) {
      onRequireLogin();
    } else {
      setCurrentTab('upload');
    }
  };

  const handleBookmarksClick = () => {
    setIsLeftMenuOpen(false);
    if (!isAuthenticated) {
      onRequireLogin();
    } else {
      setCurrentTab('profile-bookmarks');
    }
  };

  const handleRateAppClick = () => {
    setIsLeftMenuOpen(false);
    const scrollAndOpen = () => {
      const el = document.getElementById('app-performance-feedback');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      window.dispatchEvent(new CustomEvent('open-studify-feedback'));
    };

    if (currentTab !== 'home') {
      setCurrentTab('home');
      setTimeout(scrollAndOpen, 150);
    } else {
      scrollAndOpen();
    }
  };

  return (
    <>
      {/* Full-Width Google Workspace–Style Top Header Bar */}
      <header className="w-full bg-[var(--surface-main)] border-b border-[var(--border-divider)] shadow-[var(--shadow-card)] transition-colors">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Menu Toggle + Brand Wordmark */}
          <div className="flex items-center gap-2 sm:gap-3.5 min-w-0">
            <button
              ref={menuTriggerRef}
              type="button"
              onClick={() => setIsLeftMenuOpen(true)}
              aria-expanded={isLeftMenuOpen}
              aria-controls="studify-navigation-drawer"
              className="min-h-[40px] min-w-[40px] px-2.5 sm:px-3 py-1.5 rounded-xl btn-outline flex items-center justify-center gap-2 cursor-pointer group shrink-0"
              aria-label="Open Navigation Menu"
              title="Open Navigation Menu"
            >
              <Menu className="w-4 h-4 text-[var(--text-primary)] transition-transform group-hover:scale-105" />
              <span className="text-xs font-semibold hidden sm:inline">Menu</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrentTab('home')}
              className="flex items-center text-left group shrink-0 cursor-pointer py-1"
            >
              <span className="text-base sm:text-lg font-bold tracking-tight text-[var(--text-primary)] group-hover:text-[var(--color-blue)] transition-colors">
                Studify
              </span>
            </button>
          </div>

          {/* Center Quick Tools: Search & Workspace */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {onOpenCommandCenter && (
              <>
                <button
                  type="button"
                  onClick={onOpenCommandCenter}
                  className="md:hidden h-10 min-w-10 p-2 rounded-xl btn-outline flex items-center justify-center cursor-pointer"
                  title="Quick Search (Cmd+K)"
                  aria-label="Quick Search"
                >
                  <Search className="w-4 h-4 text-[var(--text-secondary)]" />
                </button>
                <button
                  type="button"
                  onClick={onOpenCommandCenter}
                  className="hidden md:flex items-center gap-2 px-3 h-10 rounded-xl btn-outline text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  title="Quick Search (Cmd+K)"
                >
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span>Search</span>
                  <kbd className="text-[10px] bg-[var(--surface-elevated)] px-1.5 py-0.5 rounded text-[var(--text-muted)] font-mono border border-[var(--border-divider)]">
                    ⌘K
                  </kbd>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => handleNavClick('workspace')}
              className={`hidden sm:flex items-center gap-1.5 px-3 h-10 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                currentTab === 'workspace'
                  ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/30'
                  : 'btn-outline'
              }`}
            >
              <Folder className="w-3.5 h-3.5 text-current" />
              <span>Workspace</span>
            </button>
          </div>

          {/* Right Actions: Home Rating, Theme Toggle + User Identity */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {currentTab === 'home' && (
              <button
                type="button"
                onClick={handleRateAppClick}
                className="h-10 min-w-10 p-2 rounded-xl btn-outline flex items-center justify-center cursor-pointer group"
                title="Rate Studify"
                aria-label="Rate Studify"
              >
                <Star className="w-4 h-4 fill-[var(--solid-yellow)] text-[var(--solid-yellow)] group-hover:scale-110 transition-transform" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="h-10 min-w-10 p-2 rounded-xl btn-outline flex items-center justify-center cursor-pointer"
              title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
              aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-[var(--color-yellow)] transition-transform hover:rotate-45" />
              ) : (
                <Moon className="w-4 h-4 text-[var(--text-secondary)] transition-transform hover:-rotate-12" />
              )}
            </button>

            {isAuthenticated ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
                  className="flex items-center gap-2 px-2 sm:px-3 h-10 rounded-xl btn-outline text-xs font-medium cursor-pointer"
                >
                  <div className="w-6 h-6 rounded-lg bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/25 flex items-center justify-center font-bold text-[10px] shrink-0">
                    {currentUser?.avatarInitials}
                  </div>
                  <span className="max-w-[70px] sm:max-w-[100px] truncate hidden sm:inline">
                    {currentUser?.name.split(' ')[0]}
                  </span>
                </button>

                {profileDropdownOpen && (
                  <div
                    className="absolute right-0 mt-2 w-56 bg-[var(--surface-main)] border border-[var(--border-divider)] rounded-2xl p-2 z-50 text-xs shadow-[var(--shadow-popover)] animate-in fade-in"
                    onMouseLeave={() => setProfileDropdownOpen(false)}
                  >
                    <div className="px-3 py-2 border-b border-[var(--border-subtle)] mb-1.5">
                      <div className="font-semibold text-[var(--text-primary)] truncate">{currentUser?.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">{currentUser?.email}</div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setCurrentTab('profile');
                        setProfileDropdownOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] flex items-center gap-2 cursor-pointer mb-1 transition-colors"
                    >
                      <User className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>My Profile & Library</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCurrentTab('profile-bookmarks');
                        setProfileDropdownOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] flex items-center gap-2 cursor-pointer mb-1 transition-colors"
                    >
                      <Bookmark className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>Bookmarked Papers</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCurrentTab('support');
                        setProfileDropdownOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] flex items-center gap-2 cursor-pointer mb-1 transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>Team Support</span>
                    </button>

                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentTab('admin');
                          setProfileDropdownOpen(false);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--accent-green-bg)] text-[var(--color-green)] font-medium flex items-center gap-2 cursor-pointer mb-1 transition-colors"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Moderation Panel</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        logout();
                        setProfileDropdownOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--accent-red-bg)] text-[var(--color-red)] font-medium flex items-center gap-2 mt-1 border-t border-[var(--border-subtle)] pt-2 cursor-pointer transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setCurrentTab('login')}
                className="px-3.5 sm:px-4 h-10 btn-primary text-xs font-semibold rounded-xl shadow-xs shrink-0 cursor-pointer"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* ========================================================================= */}
      {/* LEFT SIDE MENU DRAWER & BACKDROP OVERLAY */}
      {/* ========================================================================= */}
      <div
        className={`fixed inset-0 bg-[var(--modal-backdrop)] z-50 transition-opacity duration-300 ${
          isLeftMenuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        onClick={() => setIsLeftMenuOpen(false)}
        aria-hidden="true"
      />

      <aside
        ref={drawerRef}
        id="studify-navigation-drawer"
        role="dialog"
        aria-modal="true"
        aria-hidden={!isLeftMenuOpen}
        inert={!isLeftMenuOpen}
        tabIndex={-1}
        className={`fixed top-0 left-0 bottom-0 w-80 max-w-[85vw] bg-[var(--surface-main)] border-r border-[var(--border-divider)] z-50 flex flex-col shadow-[var(--shadow-popover)] transition-transform duration-300 ease-in-out ${
          isLeftMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Navigation Menu"
      >
        {/* Drawer Header */}
        <div className="p-4 sm:p-5 border-b border-[var(--border-divider)] flex items-center justify-between gap-3">
          <span className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
            Studify
          </span>

          <button
            ref={closeMenuRef}
            type="button"
            onClick={() => setIsLeftMenuOpen(false)}
            className="w-8 h-8 rounded-xl btn-outline flex items-center justify-center cursor-pointer"
            aria-label="Close menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Items in Left Side Menu */}
        <div className="flex-1 overflow-y-auto p-4 space-y-1.5 scrollbar-thin">
          <div className="px-3 py-1.5 text-[10px] font-mono tracking-wider uppercase text-[var(--text-muted)] font-semibold">
            Student Workspace
          </div>

          {/* Study Workspace */}
          <button
            type="button"
            onClick={() => handleNavClick('workspace')}
            className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
              currentTab === 'workspace'
                ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] border border-transparent'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg transition-colors ${
                  currentTab === 'workspace'
                    ? 'bg-[var(--surface-main)] text-[var(--color-blue)]'
                    : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                }`}
              >
                <Folder className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-[var(--text-primary)]">Study Workspace</span>
                <span className="text-[11px] text-[var(--text-muted)]">Projects, tasks &amp; study notes</span>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 transition-transform group-hover:translate-x-0.5 ${
                currentTab === 'workspace' ? 'text-[var(--color-blue)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>

          <div className="pt-2 px-3 py-1 text-[10px] font-mono tracking-wider uppercase text-[var(--text-muted)] font-semibold">
            Public Library
          </div>

          {/* Home */}
          <button
            type="button"
            onClick={() => handleNavClick('home')}
            className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
              currentTab === 'home'
                ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] border border-transparent'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg transition-colors ${
                  currentTab === 'home'
                    ? 'bg-[var(--surface-main)] text-[var(--color-blue)]'
                    : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                }`}
              >
                <BookOpen className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-[var(--text-primary)]">Home</span>
                <span className="text-[11px] text-[var(--text-muted)]">Explore highlights & library overview</span>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 transition-transform group-hover:translate-x-0.5 ${
                currentTab === 'home' ? 'text-[var(--color-blue)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>

          {/* Explore PYQs */}
          <button
            type="button"
            onClick={() => handleNavClick('browse')}
            className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
              currentTab === 'browse'
                ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] border border-transparent'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg transition-colors ${
                  currentTab === 'browse'
                    ? 'bg-[var(--surface-main)] text-[var(--color-blue)]'
                    : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                }`}
              >
                <Search className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-[var(--text-primary)]">Explore PYQs</span>
                <span className="text-[11px] text-[var(--text-muted)]">Browse previous year papers & questions</span>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 transition-transform group-hover:translate-x-0.5 ${
                currentTab === 'browse' ? 'text-[var(--color-blue)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>

          {/* Paper Requests */}
          <button
            type="button"
            onClick={() => handleNavClick('requests')}
            className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
              currentTab === 'requests'
                ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] border border-transparent'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg transition-colors ${
                  currentTab === 'requests'
                    ? 'bg-[var(--surface-main)] text-[var(--color-blue)]'
                    : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                }`}
              >
                <Inbox className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-[var(--text-primary)]">Paper Requests</span>
                <span className="text-[11px] text-[var(--text-muted)]">Request missing papers & fulfill asks</span>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 transition-transform group-hover:translate-x-0.5 ${
                currentTab === 'requests' ? 'text-[var(--color-blue)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>

          {/* About */}
          <button
            type="button"
            onClick={() => handleNavClick('about')}
            className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
              currentTab === 'about'
                ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] border border-transparent'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg transition-colors ${
                  currentTab === 'about'
                    ? 'bg-[var(--surface-main)] text-[var(--color-blue)]'
                    : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                }`}
              >
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-[var(--text-primary)]">About</span>
                <span className="text-[11px] text-[var(--text-muted)]">Our educational mission & story</span>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 transition-transform group-hover:translate-x-0.5 ${
                currentTab === 'about' ? 'text-[var(--color-blue)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>

          {/* Upload */}
          <button
            type="button"
            onClick={handleUploadClick}
            className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
              currentTab === 'upload'
                ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] border border-transparent'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg transition-colors ${
                  currentTab === 'upload'
                    ? 'bg-[var(--surface-main)] text-[var(--color-blue)]'
                    : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                }`}
              >
                <UploadCloud className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-[var(--text-primary)]">Upload Paper</span>
                <span className="text-[11px] text-[var(--text-muted)]">Contribute new study materials</span>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 transition-transform group-hover:translate-x-0.5 ${
                currentTab === 'upload' ? 'text-[var(--color-blue)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>

          {/* Bookmarks */}
          <button
            type="button"
            onClick={handleBookmarksClick}
            className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
              currentTab === 'profile-bookmarks'
                ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] border border-transparent'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg transition-colors ${
                  currentTab === 'profile-bookmarks'
                    ? 'bg-[var(--surface-main)] text-[var(--color-blue)]'
                    : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                }`}
              >
                <Bookmark className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-[var(--text-primary)]">Bookmarks</span>
                <span className="text-[11px] text-[var(--text-muted)]">Your saved exam questions</span>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 transition-transform group-hover:translate-x-0.5 ${
                currentTab === 'profile-bookmarks' ? 'text-[var(--color-blue)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>

          {/* Team Support */}
          <button
            type="button"
            onClick={() => handleNavClick('support')}
            className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
              currentTab === 'support'
                ? 'bg-[var(--accent-blue-bg)] text-[var(--color-blue)] font-semibold border border-[var(--color-blue)]/25'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] border border-transparent'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-lg transition-colors ${
                  currentTab === 'support'
                    ? 'bg-[var(--surface-main)] text-[var(--color-blue)]'
                    : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                }`}
              >
                <MessageSquare className="w-4 h-4" />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-[var(--text-primary)]">Team Support</span>
                <span className="text-[11px] text-[var(--text-muted)]">Private 1-to-1 chat with Studify Team</span>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 transition-transform group-hover:translate-x-0.5 ${
                currentTab === 'support' ? 'text-[var(--color-blue)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>

          {/* Admin / Review Papers */}
          {isOwner && (
            <button
              type="button"
              onClick={() => handleNavClick('admin')}
              className={`w-full text-left px-3.5 py-3 rounded-xl transition-all flex items-center justify-between group cursor-pointer ${
                currentTab === 'admin'
                  ? 'bg-[var(--accent-green-bg)] text-[var(--color-green)] font-semibold border border-[var(--color-green)]/30'
                  : 'text-[var(--color-green)] hover:bg-[var(--accent-green-bg)] border border-transparent'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-[var(--accent-green-bg)] text-[var(--color-green)]">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div className="flex flex-col">
                  <span className="text-sm font-medium">Moderation Panel</span>
                  <span className="text-[11px] text-[var(--color-green)]/80">Reports & submission review</span>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--color-green)]/70 group-hover:translate-x-0.5 transition-transform" />
            </button>
          )}
        </div>

        {/* Drawer Footer / User Section */}
        <div className="p-4 border-t border-[var(--border-divider)] bg-[var(--surface-elevated)] space-y-3">
          {isAuthenticated && currentUser ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => handleNavClick('profile')}
                className="w-full flex items-center gap-3 p-2 rounded-xl bg-[var(--surface-main)] hover:bg-[var(--surface-secondary)] transition-all text-left cursor-pointer group border border-[var(--border-divider)]"
              >
                <div className="w-9 h-9 rounded-xl bg-[var(--accent-blue-bg)] text-[var(--color-blue)] border border-[var(--color-blue)]/25 flex items-center justify-center font-bold text-xs shrink-0">
                  {currentUser.avatarInitials}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {currentUser.name}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    {currentUser.email}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] group-hover:translate-x-0.5 transition-all" />
              </button>

              <button
                type="button"
                onClick={() => {
                  logout();
                  setIsLeftMenuOpen(false);
                }}
                className="w-full py-2 px-3 rounded-xl bg-[var(--accent-red-bg)] hover:opacity-90 text-[var(--color-red)] border border-[var(--color-red)]/25 text-xs font-medium flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => handleNavClick('login')}
                className="w-full py-2.5 btn-primary text-xs font-bold rounded-xl shadow-xs text-center cursor-pointer"
              >
                Sign In to Studify
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('signup')}
                className="w-full py-2 btn-outline text-xs font-medium rounded-xl text-center cursor-pointer"
              >
                Create Free Account
              </button>
            </div>
          )}

          <div className="text-[10px] text-[var(--text-muted)] text-center font-medium">
            Free Public Student Archive
          </div>
        </div>
      </aside>
    </>
  );
};
