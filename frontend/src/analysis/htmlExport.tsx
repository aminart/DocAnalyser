/**
 * Export « Page web » : la synthèse telle qu'affichée à la fin de l'analyse (bandeau, sommaire, carte des thèmes,
 * sections, pistes d'action…), rendue par les mêmes composants que l'écran puis figée dans un seul fichier .html
 * avec la feuille de style de l'application. Rien n'est réécrit à part : l'aperçu et l'export ne peuvent pas diverger.
 * Chargé à la demande (bouton Exporter), pour ne pas alourdir l'application.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderFlowSvg } from './FlowDiagram';
import { JourneyReport } from './JourneyReport';
import { ThemesReport } from './ThemesReport';
import { Analysis } from './types';

/** Ajouts propres au fichier : défilement doux du sommaire, impression fidèle aux couleurs de l'écran. */
const EXPORT_CSS = `
html { scroll-behavior: smooth; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
@media print {
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  aside[aria-label="Sommaire"] { position: static !important; }
  section { break-inside: avoid-page; }
}
`;

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Règles CSS chargées dans l'application (Tailwind, Night Navy, couleurs des thèmes). */
export const appStyles = (): string => {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      parts.push(Array.from(sheet.cssRules, (r) => r.cssText).join('\n'));
    } catch {
      /* feuille d'une autre origine : illisible, ignorée */
    }
  }
  return parts.join('\n');
};

/** Page complète, autonome (aucun fichier externe), lisible hors de l'application. */
export const buildReportHtml = (analysis: Analysis, options: { annex?: boolean; css?: string; flowSvg?: string | null } = {}) => {
  const { annex = true, css = '', flowSvg = null } = options;
  const result = analysis.result;
  if (!result) throw new Error("La synthèse n'est pas encore prête.");
  const noop = () => undefined;
  const report =
    result.kind === 'journey' ? (
      <JourneyReport analysis={analysis} result={result} onNewAnalysis={noop} exported flowSvg={flowSvg} />
    ) : (
      <ThemesReport analysis={analysis} result={result} onNewAnalysis={noop} exported annex={annex} />
    );
  const body = renderToStaticMarkup(report);
  return (
    '<!doctype html>\n<html lang="fr"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="generator" content="DocAnalyser">' +
    `<title>${escapeHtml(analysis.title || 'Synthèse')}</title>` +
    `<style>${css.replace(/<\/style/gi, '<\\/style')}\n${EXPORT_CSS}</style></head>` +
    `<body class="bg-bg text-ink antialiased">${body}</body></html>\n`
  );
};

/** Même nom de fichier que les autres exports (Word, PDF, Markdown). */
export const exportFileName = (title: string) =>
  `${(title || 'Synthese').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'synthese'}.html`;

export const downloadReportHtml = async (analysis: Analysis, annex: boolean) => {
  const result = analysis.result;
  const flowSvg = result?.kind === 'journey' && result.flow.nodes.length > 0 ? await renderFlowSvg(result.flow) : null;
  const html = buildReportHtml(analysis, { annex, css: appStyles(), flowSvg });
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = exportFileName(analysis.title);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
