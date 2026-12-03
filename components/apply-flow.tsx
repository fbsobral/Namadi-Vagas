"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, PartyPopper, Send } from "lucide-react";
import { moveJobStage, toggleFavorite } from "@/app/actions";
import { STAGES } from "@/lib/stages";
import { FavoriteButton } from "./favorite-button";
import { hrefOf } from "@/lib/safe-url";
import type { Job } from "@/lib/types";

const SENT = new Set(["applied", "interview", "closed"]);
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

/**
 * Leva a pessoa do "gostei" ao "me candidatei" sem jargão.
 * Quem abre o anúncio e volta para a aba recebe a pergunta "Você enviou?": um toque e a vaga anda no quadro.
 */
export function ApplyFlow({ job, hasFit }: { job: Job; hasFit: boolean }) {
  const [stage, setStage] = useState(job.stage);
  const [prevStage, setPrevStage] = useState(job.stage);
  if (prevStage !== job.stage) { setPrevStage(job.stage); setStage(job.stage); }
  const [ask, setAsk] = useState(false);
  const [justSent, setJustSent] = useState(false);
  const [p, start] = useTransition();
  const opened = useRef(false);

  // voltou do site da vaga → pergunta se enviou (só uma vez por abertura)
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === "visible" && opened.current) { opened.current = false; setAsk(true); } };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const sent = !!stage && SENT.has(stage);
  const fav = job.favorite === 1 || !!stage;
  const markSent = () => start(async () => {
    if (!fav) await toggleFavorite(job.id, true);
    await moveJobStage(job.id, "applied", 0);
    setStage("applied"); setAsk(false); setJustSent(true);
  });

  const steps = [
    { done: hasFit, label: "Veja o quanto a vaga combina com você", action: () => scrollTo("compatibilidade"), cta: "Ver" },
    { done: false, label: "Ajuste o currículo e gere a carta", action: () => scrollTo("compatibilidade"), cta: "Abrir" },
    { done: sent, label: "Envie pelo site da vaga", href: hrefOf(job.url), cta: "Abrir anúncio" },
    { done: false, label: "Fale com alguém da empresa", action: () => scrollTo("pessoas"), cta: "Ver pessoas" },
  ];

  return (
    <div className="mt-5">
      <div className="flex flex-wrap gap-2">
        <a href={hrefOf(job.url)} target="_blank" rel="noopener noreferrer" onClick={() => { if (!sent) opened.current = true; }}
          className="inline-flex items-center gap-2 rounded-full bg-ink px-6 py-2.5 font-medium text-bg transition hover:opacity-85">Abrir vaga <ArrowUpRight className="size-4" /></a>
        {!sent && <FavoriteButton jobId={job.id} favorite={fav} label />}
      </div>

      {ask && !sent && (
        <div role="alertdialog" aria-label="Você enviou a candidatura?" className="anim-rise mt-4 rounded-2xl border border-accent/40 bg-accent-soft p-4">
          <p className="font-semibold">Você enviou a candidatura?</p>
          <p className="mt-0.5 text-sm text-ink-2">Se sim, a gente guarda em “Candidatura feita” para você acompanhar.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button disabled={p} onClick={markSent} className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-sm font-medium text-bg transition hover:opacity-85 disabled:opacity-50"><Check className="size-4" /> Sim, enviei</button>
            <button onClick={() => setAsk(false)} className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium transition hover:bg-surface-2">Ainda não</button>
          </div>
        </div>
      )}

      {sent ? (
        <div className="anim-rise mt-4 flex items-start gap-3 rounded-2xl border border-ok/40 bg-ok-soft p-4">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ok text-white">{justSent ? <PartyPopper className="size-4" /> : <Send className="size-4" />}</span>
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-ink">{justSent ? "Boa! Candidatura registrada." : `Etapa: ${STAGES.find((s) => s.key === stage)?.label ?? "Candidatura feita"}`}</p>
            <p className="mt-0.5 text-ink-2">{justSent ? "Dica de ouro: mande uma mensagem curta para alguém da empresa. Isso aumenta muito a chance de resposta." : "Acompanhe e atualize a etapa em Minhas candidaturas."}</p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-medium">
              {justSent && <button onClick={() => scrollTo("pessoas")} className="text-accent underline underline-offset-4">Ver pessoas da empresa</button>}
              <Link href="/dashboard?v=board" className="text-accent underline underline-offset-4">Minhas candidaturas</Link>
            </div>
          </div>
        </div>
      ) : fav && (
        <div className="anim-rise mt-4 rounded-2xl border border-line bg-surface p-4 shadow-card">
          <p className="text-sm font-semibold">Seu passo a passo para esta vaga</p>
          <ol className="mt-3 space-y-2">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-3 text-sm">
                <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${s.done ? "bg-ok text-white" : "bg-surface-2 text-ink-2"}`}>{s.done ? <Check className="size-3.5" /> : i + 1}</span>
                <span className={`min-w-0 flex-1 ${s.done ? "text-ink-3 line-through" : ""}`}>{s.label}</span>
                {s.href
                  ? <a href={s.href} target="_blank" rel="noopener noreferrer" onClick={() => { opened.current = true; }} className="shrink-0 font-medium text-accent hover:underline">{s.cta}</a>
                  : <button onClick={s.action} className="shrink-0 font-medium text-accent hover:underline">{s.cta}</button>}
              </li>
            ))}
          </ol>
          <button disabled={p} onClick={markSent} className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-line px-4 py-2 text-sm font-medium transition hover:bg-surface-2 disabled:opacity-50"><Check className="size-4" /> Já enviei minha candidatura</button>
        </div>
      )}
    </div>
  );
}
