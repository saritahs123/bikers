import React from "react";
import Link from "next/link";
import {
  ChevronRight,
  FileText,
  Layers,
  ShieldCheck,
  Clock,
} from "lucide-react";

export interface QuoteStructureSection {
  title: string;
  description: string;
}

interface QuoteModuleShellProps {
  breadcrumbCurrent: string;
  title: string;
  subtitle: string;
  screenCode: string;
  routePath: string;
  referenceLabel?: string;
  invalidReference?: string;
  sections: QuoteStructureSection[];
}

/**
 * Contenedor visual inicial (Fase 03) para las pantallas del módulo Cotizaciones.
 * Respeta el sistema de temas Light/Dark de RideLab RD mediante variables CSS semánticas
 * sin exponer formularios, tablas de resultados, KPIs ficticios ni acciones comerciales aún no implementadas.
 */
export function QuoteModuleShell({
  breadcrumbCurrent,
  title,
  subtitle,
  screenCode,
  routePath,
  referenceLabel,
  invalidReference,
  sections,
}: QuoteModuleShellProps) {
  return (
    <div className="max-w-[1520px] mx-auto space-y-6 pb-16 font-sans text-foreground">
      {/* Encabezado y Migas de Pan */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-1.5 text-xs text-foreground-muted font-mono"
          >
            <Link
              href="/quotes"
              className="hover:text-foreground transition-colors"
            >
              COTIZACIONES
            </Link>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            <span className="text-foreground-secondary font-medium uppercase">
              {breadcrumbCurrent}
            </span>
          </nav>

          <div className="flex items-center gap-3 pt-1">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#8d9848]/30 bg-[#8d9848]/12 text-[#747f36] dark:border-[#a3b154]/30 dark:bg-[#a3b154]/15 dark:text-[#b8c668]">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  {title}
                </h1>
                {referenceLabel ? (
                  <span className="inline-flex items-center rounded-md border border-primary/25 bg-primary-muted px-2.5 py-0.5 text-xs font-mono font-semibold text-primary">
                    {referenceLabel}
                  </span>
                ) : null}
              </div>
              <p className="text-sm text-foreground-secondary">{subtitle}</p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#8d9848]/30 bg-[#8d9848]/10 px-3 py-1 text-xs font-medium text-[#66702d] dark:text-[#c1cf72]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Protegido por RBAC
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary-muted px-3 py-1 text-xs font-medium text-primary">
            <Clock className="h-3.5 w-3.5" />
            Fase 03 · Estructura Inicial
          </span>
        </div>
      </div>

      {/* Banner de Estado Estructural */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
              <Layers className="h-4 w-4" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-foreground">
                Módulo de Cotizaciones habilitado en modo estructural
              </h2>
              <p className="text-xs leading-relaxed text-foreground-secondary">
                Esta vista confirma la integración de navegación, seguridad server-side y contenedor base del módulo en RideLab RD. La captura comercial, cálculo de precios/ITBIS, tablas de consulta y conversiones a factura u orden de taller se incorporarán en la Fase 04.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-col gap-1 rounded-xl border border-border bg-surface-subtle px-3.5 py-2 font-mono text-[11px] text-foreground-muted">
            <div>
              <span className="text-foreground-secondary font-semibold">SCREEN:</span>{" "}
              {screenCode}
            </div>
            <div>
              <span className="text-foreground-secondary font-semibold">RUTA:</span>{" "}
              {routePath}
            </div>
          </div>
        </div>
      </div>

      {/* Zonas Estructurales Reservadas o Manejo Controlado de Referencia Inválida */}
      {invalidReference ? (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-6 shadow-sm"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-foreground">
                Identificador de cotización inválido
              </h3>
              <p className="text-xs leading-relaxed text-foreground-secondary">
                La referencia solicitada (<span className="font-mono font-semibold">{invalidReference}</span>) no corresponde a un identificador numérico positivo válido. Verifique el enlace o regrese a la consulta de cotizaciones.
              </p>
            </div>
            <Link
              href="/quotes"
              className="inline-flex shrink-0 items-center justify-center rounded-xl border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:border-primary/40 hover:text-primary"
            >
              Volver a Consulta
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {sections.map((section, idx) => (
            <section
              key={section.title}
              className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-[#8d9848]/40"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-6 items-center rounded-md border border-border bg-surface-subtle px-2 font-mono text-[11px] font-medium text-foreground-muted">
                    ZONA 0{idx + 1}
                  </span>
                  <span className="h-2 w-2 rounded-full bg-[#8d9848]" />
                </div>
                <h3 className="text-base font-semibold text-foreground">
                  {section.title}
                </h3>
                <p className="text-xs leading-relaxed text-foreground-secondary">
                  {section.description}
                </p>
              </div>

              <div className="mt-5 border-t border-border/70 pt-3 font-mono text-[11px] text-foreground-muted">
                Contenedor reservado · Fase 04
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
