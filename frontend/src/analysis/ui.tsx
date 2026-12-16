import React, { useEffect, useRef, useState } from 'react';
import { analysisApi } from './api';
import { Analysis, Coverage, QuoteCheck, SourceRef as Source } from './types';
import logoApp from '../assets/docanalyser.svg';

/* ---------- Icônes (traits 24×24) ---------- */

type IconProps = { size?: number; strokeWidth?: number; className?: string; style?: React.CSSProperties };

const icon =
  (paths: React.ReactNode, defaults: { strokeWidth?: number } = {}) =>
  ({ size = 18, strokeWidth, className, style }: IconProps) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth ?? defaults.strokeWidth ?? 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {paths}
    </svg>
  );

export const Icons = {
  logo: icon(<path d="M4 5h11M4 10h16M4 15h9M4 20h13" />),
  upload: icon(
    <>
      <path d="M12 16V4M7 9l5-5 5 5" />
      <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
    </>,
    { strokeWidth: 1.8 },
  ),
  check: icon(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  close: icon(<path d="M6 6l12 12M18 6L6 18" />),
  arrow: icon(<path d="M5 12h14M13 6l6 6-6 6" />),
  copy: icon(
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
    </>,
  ),
  download: icon(<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />),
  chevron: icon(<path d="M6 9l6 6 6-6" />),
  file: icon(
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
    </>,
  ),
  nuance: icon(
    <>
      <path d="M7 7h10M7 17h10" />
      <path d="M14 4l3 3-3 3M10 14l-3 3 3 3" />
    </>,
    { strokeWidth: 1.8 },
  ),
  modeGlobal: icon(
    <>
      <path d="M12 3l9 5-9 5-9-5 9-5z" />
      <path d="M3 13l9 5 9-5" />
    </>,
    { strokeWidth: 1.8 },
  ),
  modeTranscript: icon(
    <>
      <path d="M4 6h16v10H9l-5 4V6z" />
      <path d="M8 10h8M8 13h5" />
    </>,
    { strokeWidth: 1.8 },
  ),
  modeNotes: icon(
    <>
      <rect x="3" y="3" width="9" height="9" rx="1.5" />
      <rect x="12" y="12" width="9" height="9" rx="1.5" />
      <path d="M15 3h6v6M3 15v6h6" />
    </>,
    { strokeWidth: 1.8 },
  ),
  modeCompare: icon(
    <>
      <rect x="3" y="4" width="7" height="16" rx="1.5" />
      <rect x="14" y="4" width="7" height="16" rx="1.5" />
      <path d="M10 9h4M10 15h4" />
    </>,
    { strokeWidth: 1.8 },
  ),
  modeCustom: icon(
    <>
      <path d="M4 20l4-1 10.5-10.5a2.1 2.1 0 0 0-3-3L5 16l-1 4z" />
      <path d="M14 7l3 3" />
    </>,
    { strokeWidth: 1.8 },
  ),
  modeFlow: icon(
    <>
      <circle cx="5" cy="6" r="2.2" />
      <circle cx="19" cy="18" r="2.2" />
      <path d="M7.2 6H15a3.5 3.5 0 0 1 0 7H9a3.5 3.5 0 0 0 0 7h7.8" />
    </>,
    { strokeWidth: 1.8 },
  ),
};

/* ---------- Fichiers ---------- */

const EXT_COLORS: Record<string, [string, string]> = {
  pdf: ['var(--nn-danger-soft)', 'var(--nn-danger-text)'],
  docx: ['var(--ad-cat1-soft)', 'var(--ad-cat1-ink)'],
  doc: ['var(--ad-cat1-soft)', 'var(--ad-cat1-ink)'],
  csv: ['var(--nn-success-soft)', 'var(--nn-success-text)'],
  xlsx: ['var(--nn-success-soft)', 'var(--nn-success-text)'],
  xls: ['var(--nn-success-soft)', 'var(--nn-success-text)'],
  pptx: ['var(--ad-cat2-soft)', 'var(--ad-cat2-ink)'],
  ppt: ['var(--ad-cat2-soft)', 'var(--ad-cat2-ink)'],
  vtt: ['var(--ad-cat4-soft)', 'var(--ad-cat4-ink)'],
  srt: ['var(--ad-cat4-soft)', 'var(--ad-cat4-ink)'],
  html: ['var(--ad-cat3-soft)', 'var(--ad-cat3-ink)'],
  htm: ['var(--ad-cat3-soft)', 'var(--ad-cat3-ink)'],
  mapline: ['var(--ad-cat5-soft)', 'var(--ad-cat5-ink)'],
  missionmap: ['var(--ad-cat5-soft)', 'var(--ad-cat5-ink)'],
};

export const extColors = (ext: string): [string, string] => EXT_COLORS[ext.toLowerCase()] ?? ['var(--nn-surface-3)', 'var(--nn-ink-muted)'];

export const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : 'txt');

export const formatSize = (bytes: number) =>
  bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1).replace('.', ',')} Mo`
    : `${Math.max(1, Math.round(bytes / 1024))} Ko`;

/** « Entretiens_utilisateurs_vague2.pdf » → « Entretiens utilisateurs vague2 » */
export const shortDocName = (name: string) => {
  const stem = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return stem.length > 28 ? `${stem.slice(0, 26)}…` : stem;
};

export const FileBadge: React.FC<{ ext: string; size?: 'lg' | 'sm' }> = ({ ext, size = 'lg' }) => {
  const [bg, fg] = extColors(ext);
  const label = ext.toUpperCase().slice(0, 4);
  return size === 'lg' ? (
    <span
      className="flex h-11 w-[38px] shrink-0 items-end justify-center rounded-md pb-1.5 text-[10px] font-bold tracking-[0.04em]"
      style={{ background: bg, color: fg }}
    >
      {label}
    </span>
  ) : (
    <span
      className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[5px] text-[9px] font-bold"
      style={{ background: bg, color: fg }}
    >
      {label.slice(0, 3)}
    </span>
  );
};

/* ---------- Thèmes : couleurs ---------- */

export const THEME_COLORS = [
  { soft: 'var(--ad-cat1-soft)', ink: 'var(--ad-cat1-ink)' },
  { soft: 'var(--ad-cat2-soft)', ink: 'var(--ad-cat2-ink)' },
  { soft: 'var(--ad-cat3-soft)', ink: 'var(--ad-cat3-ink)' },
  { soft: 'var(--ad-cat4-soft)', ink: 'var(--ad-cat4-ink)' },
  { soft: 'var(--ad-cat5-soft)', ink: 'var(--ad-cat5-ink)' },
  { soft: 'var(--ad-cat6-soft)', ink: 'var(--ad-cat6-ink)' },
];

export const themeColor = (index: number) => THEME_COLORS[index % THEME_COLORS.length];

/** Rend le texte en mettant en italique les passages entourés d'*astérisques*. */
export const Emphasis: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split(/(\*[^*]+\*)/g).map((part, i) =>
      part.startsWith('*') && part.endsWith('*') && part.length > 2 ? <em key={i}>{part.slice(1, -1)}</em> : part,
    )}
  </>
);

/* ---------- En-tête ---------- */

export type View = 'new' | 'analysis' | 'history' | 'settings';

/** En-tête commun de la suite (design system Night Navy 1.1.0, classes nn-appbar). */
export const AppHeader: React.FC<{
  active?: View;
  onNavigate?: (view: View) => void;
  analysisAvailable?: boolean;
  right?: React.ReactNode;
  wide?: boolean;
}> = ({ active, onNavigate, analysisAvailable, right }) => (
  <header className="nn-appbar sticky top-0 z-30">
    {onNavigate ? (
      <a href="#/" className="nn-appbar-brand" onClick={(e) => { e.preventDefault(); onNavigate('new'); }}>
        <img className="nn-appbar-icon" src={logoApp} alt="" />
        DocAnalyser
      </a>
    ) : (
      <span className="nn-appbar-brand">
        <img className="nn-appbar-icon" src={logoApp} alt="" />
        DocAnalyser
      </span>
    )}
    <nav aria-label="Navigation principale" className="nn-appbar-nav">
      {onNavigate &&
        (
          [
            ['new', 'Nouvelle analyse', true],
            ['analysis', 'Analyse', analysisAvailable],
            ['history', 'Historique', true],
          ] as const
        ).map(([id, label, enabled]) => (
          <button
            key={id}
            type="button"
            disabled={!enabled}
            aria-current={active === id ? 'page' : undefined}
            onClick={() => onNavigate(id)}
            className={`nn-appbar-tab ${active === id ? 'is-active' : ''}`}
          >
            {label}
          </button>
        ))}
    </nav>
    <div className="nn-appbar-tools">
      {right && <span className="hidden text-sm text-ink-muted md:inline">{right}</span>}
      <ThemeToggle />
      {onNavigate && (
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          aria-label="Réglages"
          title="Réglages"
          aria-current={active === 'settings' ? 'page' : undefined}
          className={`nn-icon-btn ${active === 'settings' ? 'bg-accent-soft text-accent-ink' : ''}`}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
      )}
    </div>
  </header>
);

type Theme = 'light' | 'dark';

declare global {
  interface Window {
    /** Posé par night-navy/theme-toggle (importé dans main.tsx). */
    NightNavy?: { current: () => Theme; set: (theme: Theme | null) => void; toggle: () => void };
  }
}

/** Bascule clair / sombre du design system Night Navy ; sans choix, le thème suit le système. */
export const ThemeToggle: React.FC = () => {
  const [theme, setTheme] = React.useState<Theme>(() => window.NightNavy?.current() ?? 'light');
  React.useEffect(() => {
    const sync = () => setTheme(window.NightNavy?.current() ?? 'light');
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    document.documentElement.addEventListener('nn-themechange', sync);
    media?.addEventListener('change', sync);
    return () => {
      document.documentElement.removeEventListener('nn-themechange', sync);
      media?.removeEventListener('change', sync);
    };
  }, []);
  const label = theme === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre';
  return (
    <button
      type="button"
      onClick={() => window.NightNavy?.toggle()}
      aria-label={label}
      title={label}
      className="nn-icon-btn"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {theme === 'dark' ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </>
        ) : (
          <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />
        )}
      </svg>
    </button>
  );
};

/* ---------- Bandeau de rapport ---------- */

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Page web : la même vue que la synthèse à l'écran (sommaire, sections, mise en page), produite dans le navigateur.
 * Texte exporté modifié à la main : la page reprend ce texte (rendu simple du serveur), comme Word et PDF.
 */
const downloadHtml = (analysis: Analysis, annex: boolean, fallback: string) => (e: React.MouseEvent) => {
  if (analysis.markdown_edited || !analysis.result) return;
  e.preventDefault();
  import('./htmlExport')
    .then((m) => m.downloadReportHtml(analysis, annex))
    .catch(() => window.location.assign(fallback));
};

const Spinner: React.FC = () => (
  <svg className="ad-spin shrink-0" width={18} height={18} viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r="26" fill="none" stroke="var(--nn-line)" strokeWidth={8} />
    <path d="M32 6a26 26 0 0 1 26 26" fill="none" stroke="var(--nn-primary)" strokeWidth={8} strokeLinecap="round" />
  </svg>
);

type SlidesProgress = { phase: 'running'; done: number; total: number } | { phase: 'failed'; error: string } | null;

/**
 * PowerPoint : le modèle condense d'abord chaque thème en puces et notes de l'orateur (une fois par synthèse,
 * quelques minutes avec un modèle installé sur ce poste), puis la présentation se télécharge d'elle-même.
 */
const useSlides = (analysisId: string) => {
  const [progress, setProgress] = useState<SlidesProgress>(null);
  const timer = useRef<number>();
  const url = () => analysisApi.exportUrl(analysisId, 'pptx'); // à la demande : menu fermé, rien à calculer

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const fail = (error: string) => setProgress({ phase: 'failed', error });
  const follow = (a: Analysis) => {
    const s = a.slides;
    if (s?.ready) {
      setProgress(null);
      window.location.assign(url());
    } else if (s?.status === 'running') {
      setProgress({ phase: 'running', done: s.done, total: s.total });
      timer.current = window.setTimeout(
        () => analysisApi.getAnalysis(analysisId).then(follow).catch((e: Error) => fail(e.message)),
        1500,
      );
    } else {
      fail(s?.error || 'La préparation de la présentation a échoué.');
    }
  };
  const start = () => {
    window.clearTimeout(timer.current);
    setProgress({ phase: 'running', done: 0, total: 0 });
    analysisApi.prepareSlides(analysisId).then(follow).catch((e: Error) => fail(e.message));
  };
  const stop = () => {
    window.clearTimeout(timer.current);
    setProgress(null);
  };
  return { progress, start, stop, url };
};

const SlidesStatus: React.FC<{ slides: ReturnType<typeof useSlides> }> = ({ slides }) => {
  const { progress, stop, url } = slides;
  if (!progress) return null;
  const plain = (
    <a href={url()} onClick={stop} className="font-semibold text-accent-ink underline-offset-2 hover:underline">
      Télécharger sans condensation
    </a>
  );
  return (
    <div
      role={progress.phase === 'failed' ? 'alert' : 'status'}
      className="absolute right-0 top-[calc(100%+6px)] z-10 flex w-[340px] flex-col gap-2 rounded-xl border border-line bg-surface p-3.5 text-sm text-ink-body shadow-lg"
    >
      {progress.phase === 'running' ? (
        <>
          <span className="flex items-start gap-2.5">
            <Spinner />
            <span>
              Préparation de la présentation : le modèle résume chaque thème en quelques puces et rédige les notes de
              l'orateur{progress.total ? ` (${progress.done}/${progress.total})` : ''}. Elle se téléchargera ensuite.
            </span>
          </span>
          <span className="flex flex-wrap gap-x-4 gap-y-1 pl-[28px] text-[13px]">
            {plain}
            <button type="button" onClick={stop} className="text-ink-muted underline-offset-2 hover:underline">
              Masquer
            </button>
          </span>
        </>
      ) : (
        <>
          <span className="text-danger-text">La présentation n'a pas pu être condensée : {progress.error}</span>
          <span className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
            {plain}
            <button type="button" onClick={stop} className="text-ink-muted underline-offset-2 hover:underline">
              Fermer
            </button>
          </span>
        </>
      )}
    </div>
  );
};

const ExportMenu: React.FC<{ analysis: Analysis; hasAnnex?: boolean }> = ({ analysis, hasAnnex = false }) => {
  const analysisId = analysis.id;
  const [open, setOpen] = useState(false);
  const slides = useSlides(analysisId);
  // Synthèse courte d'un gros document : l'annexe détaillée (tous les éléments extraits) est facultative.
  const [annex, setAnnex] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          if (slides.progress?.phase === 'failed') slides.stop();
        }}
        className="inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-line-strong bg-surface px-4 font-semibold text-ink hover:bg-bg"
      >
        <Icons.download size={17} />
        Exporter
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+6px)] z-10 flex min-w-[180px] flex-col rounded-xl border border-line bg-surface p-1.5 shadow-lg"
        >
          {(
            [
              ['docx', 'Word (.docx)'],
              ['pdf', 'PDF (.pdf)'],
              ['html', 'Page web (.html)'],
              ['pptx', 'PowerPoint (.pptx)'],
              ['md', 'Markdown (.md)'],
            ] as const
          ).map(([fmt, label]) => (
            <a
              key={fmt}
              role="menuitem"
              href={analysisApi.exportUrl(analysisId, fmt, !hasAnnex || annex)}
              onClick={(e) => {
                if (fmt === 'html') downloadHtml(analysis, !hasAnnex || annex, analysisApi.exportUrl(analysisId, fmt, !hasAnnex || annex))(e);
                if (fmt === 'pptx') {
                  e.preventDefault();
                  slides.start();
                }
                setOpen(false);
              }}
              className="rounded-lg px-3 py-2 text-sm text-ink no-underline hover:bg-bg"
            >
              {label}
            </a>
          ))}
          {hasAnnex && (
            <label className="mt-1 flex cursor-pointer items-center gap-2 border-t border-line px-3 pb-1 pt-2.5 text-[13px] text-ink-body">
              <input type="checkbox" checked={annex} onChange={(e) => setAnnex(e.target.checked)} />
              Avec l'annexe détaillée
            </label>
          )}
        </div>
      )}
      {!open && <SlidesStatus slides={slides} />}
    </div>
  );
};

/** Renvoi vers un passage d'origine : bouton dans l'application, simple étiquette dans la page web exportée. */
export const SourceRef: React.FC<{
  exported?: boolean;
  onClick: () => void;
  title?: string;
  className: string;
  children: React.ReactNode;
}> = ({ exported, onClick, title, className, children }) =>
  exported ? (
    <span className={className}>{children}</span>
  ) : (
    <button type="button" onClick={onClick} title={title} className={className}>
      {children}
    </button>
  );

export type ReportTab = 'report' | 'questions' | 'text';

/** Onglets de l'écran de résultat : la synthèse, et les questions posées sur les documents. */
export interface ReportTabs {
  active: ReportTab;
  onChange: (tab: ReportTab) => void;
  questions: number;
}

export const ReportBanner: React.FC<{
  analysis: Analysis;
  onNewAnalysis: () => void;
  showCopy?: boolean;
  chips: string[];
  tabs?: ReportTabs;
  /** Page web exportée : titre, date et repères seulement, sans boutons ni onglets. */
  exported?: boolean;
}> = ({ analysis, onNewAnalysis, showCopy, chips, tabs, exported = false }) => {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(analysis.markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* presse-papiers indisponible (contexte non sécurisé) */
    }
  };

  return (
    <div className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-4 px-8 pb-[22px] pt-7">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-1.5">
            <span className="text-[13px] text-ink-muted">
              {exported ? (
                `DocAnalyser · ${formatDate(analysis.created_at)}`
              ) : (
                <>
                  <a href="#/historique" className="text-ink-muted underline-offset-2 hover:text-accent-ink hover:underline">
                    Historique
                  </a>{' '}
                  / {formatDate(analysis.created_at)}
                </>
              )}
            </span>
            <h1 className="m-0 text-[32px] font-bold leading-[1.15] tracking-[-0.02em]">{analysis.title}</h1>
          </div>
          {!exported && <div className="flex flex-wrap gap-2">
            {showCopy && (
              <button
                type="button"
                onClick={copy}
                className="inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-line-strong bg-surface px-4 font-semibold text-ink hover:bg-bg"
              >
                {copied ? <Icons.check size={17} /> : <Icons.copy size={17} />}
                {copied ? 'Copié' : 'Copier'}
              </button>
            )}
            <ExportMenu
              analysis={analysis}
              hasAnnex={analysis.result?.kind === 'themes' && analysis.result.themes.some((t) => t.details?.length)}
            />
            <button
              type="button"
              onClick={onNewAnalysis}
              className="inline-flex min-h-11 items-center gap-2 rounded-[10px] border-none bg-primary px-4 font-semibold text-white hover:bg-primary-hover"
            >
              Nouvelle analyse
            </button>
          </div>}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex flex-wrap gap-2">
            {chips.map((c, i) => (
              <span
                key={c}
                className={`rounded-full px-3 py-[5px] text-[13px] ${
                  i === 0 ? 'bg-accent-soft font-semibold text-accent-ink' : 'bg-surface-3 text-ink-muted'
                }`}
              >
                {c}
              </span>
            ))}
          </div>
          {analysis.archived && !exported && (
            <span className="text-[13px] text-ink-muted">
              Analyse archivée : ses documents d’origine ont été supprimés. La synthèse et les exports restent ; les
              questions, les sources et l’approfondissement ne sont plus possibles.
            </span>
          )}
        </div>
        {tabs && !exported && (
          <div role="tablist" aria-label="Affichage" className="-mb-[22px] flex gap-1">
            {(
              [
                ['report', analysis.mode === 'flow' ? 'Parcours' : 'Synthèse'],
                ...(analysis.archived && tabs.questions === 0 ? [] : ([['questions', 'Questions']] as const)),
                ['text', analysis.markdown_edited ? 'Texte exporté (modifié)' : 'Texte exporté'],
              ] as const
            ).map(([key, label]) => {
              const active = tabs.active === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => tabs.onChange(key)}
                  className={`inline-flex min-h-11 items-center gap-2 border-x-0 border-b-[3px] border-t-0 bg-transparent px-4 font-semibold ${
                    active ? 'border-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink'
                  }`}
                >
                  {label}
                  {key === 'questions' && tabs.questions > 0 && (
                    <span className="rounded-full bg-surface-3 px-2 text-xs font-semibold text-ink-muted">{tabs.questions}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export const Disclaimer: React.FC = () => (
  <p className="m-0 text-center text-[13px] text-ink-muted">
    Synthèse générée par un modèle de langage : vérifiez les points importants dans les sources citées.
  </p>
);

export const docCountLabel = (n: number) => `${n} document${n > 1 ? 's' : ''}`;

export const modelLabel = (a: Analysis) => (a.model_fallback ? `${a.model_name} (repli)` : a.model_name);

/** Signale un verbatim qui ne figure pas mot pour mot dans les documents. */
export const QuoteNotice: React.FC<{ check: QuoteCheck }> = ({ check }) =>
  check === 'close' ? (
    <span className="text-xs font-semibold text-warning-text">
      Citation légèrement reformulée par rapport au document
    </span>
  ) : check === 'absent' ? (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-md bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger-text">
      Citation introuvable dans les documents : à vérifier
    </span>
  ) : null;

/** Chiffres ou noms propres d'un texte rédigé que DocAnalyser ne retrouve pas dans les documents. */
export const FactNotice: React.FC<{ facts?: string[] }> = ({ facts }) =>
  facts && facts.length > 0 ? (
    <span
      className="inline-flex w-fit flex-wrap items-center gap-1.5 rounded-md bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning-text"
      title="Ces chiffres ou noms ne figurent pas dans les documents : le modèle les a peut-être ajoutés, ou calculés."
    >
      À vérifier, introuvable{facts.length > 1 ? 's' : ''} dans les documents : {facts.join(', ')}
    </span>
  ) : null;

/** Chiffres ou noms présents dans les documents, mais pas dans le passage que cite le point. */
export const OffSourceNotice: React.FC<{ facts?: string[] }> = ({ facts }) =>
  facts && facts.length > 0 ? (
    <span
      className="inline-flex w-fit flex-wrap items-center gap-1.5 rounded-md bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning-text"
      title="Ces chiffres ou noms figurent ailleurs dans les documents : vérifiez qu'ils se rapportent bien à ce point."
    >
      À vérifier, absent{facts.length > 1 ? 's' : ''} du passage cité : {facts.join(', ')}
    </span>
  ) : null;

/** Point qui ne s'appuie que sur du texte lu dans une image par le modèle de vision. */
export const VisionNotice: React.FC<{ sources: Source[] }> = ({ sources }) => {
  const found = sources.filter((s) => s.found !== false);
  return found.length > 0 && found.every((s) => s.vision) ? (
    <span className="text-xs font-semibold text-warning-text">
      D'après une image lue par le modèle de vision : lecture à vérifier
    </span>
  ) : null;
};

/** Oublis probables : fin d'un long document que la synthèse ne cite jamais. */
export const GapsNote: React.FC<{ gaps?: string[] }> = ({ gaps }) =>
  gaps && gaps.length > 0 ? (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {gaps.map((g) => (
        <li key={g} className="text-xs leading-normal text-warning-text">
          {g}
        </li>
      ))}
    </ul>
  ) : null;

/** Indique qu'un corpus volumineux a été analysé par lots, et ce qu'il en reste hors thèmes. */
export const CoverageNote: React.FC<{ coverage?: Coverage | null }> = ({ coverage }) =>
  coverage ? (
    <p className="m-0 text-xs leading-normal text-ink-muted">
      Corpus volumineux analysé en {coverage.batches} lots : {coverage.items} éléments extraits puis rédigés depuis les
      passages d'origine.
      {coverage.unassigned > 0 &&
        (coverage.off_topic
          ? ` ${coverage.unassigned} éléments sans rapport avec la consigne ont été écartés.`
          : ` ${coverage.unassigned} éléments sans thème dédié sont regroupés dans « Autres points ».`)}
      {coverage.recovered > 0 &&
        ` ${coverage.recovered} éléments que la rédaction n'avait pas repris ont été rajoutés tels qu'extraits.`}
      {coverage.short &&
        ' Synthèse courte : chaque thème garde ses points essentiels, tous les éléments extraits restent consultables dans « Détail » et dans l’annexe de l’export.'}
    </p>
  ) : null;
