"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { markGuideSeen, markNewsSeen, resetGuides } from "@/app/actions";
import { newsSeenKey, type Announcement } from "@/lib/news-shared";
import { seenKey, type GuideId } from "@/lib/onboarding";
import { GuideContext, GuideSheet, HelpCenter, StepSheet, type GuideCtx } from "./guide";
import { SearchDialog } from "./search-dialog";
import { useAiFlags } from "./ai-flags";

/**
 * Guarda quais guias a pessoa já viu (vem do servidor, então vale em qualquer aparelho),
 * abre o tour de boas-vindas na primeira visita e controla os guias de cada módulo.
 */
export function OnboardingProvider({ seen: initial, hasSearches, news = null, children }: { seen: string[]; hasSearches: boolean; news?: Announcement | null; children: React.ReactNode }) {
  const [seen, setSeen] = useState(() => new Set(initial));
  const [active, setActive] = useState<GuideId | null>(null);
  const [help, setHelp] = useState(false);
  const [create, setCreate] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);

  const markSeen = useCallback((id: GuideId) => {
    const key = seenKey(id); // guarda a versão vista: quando o guia ganhar novidades, volta a aparecer
    setSeen((s) => (s.has(key) ? s : new Set(s).add(key)));
    markGuideSeen(key).catch(() => {}); // se falhar, no pior caso o guia aparece de novo
  }, []);

  // primeira visita: em vez de um tour para ler, a pessoa já começa fazendo.
  // Com a Nina ligada, ela abre e pergunta o que a pessoa procura; sem a Nina, abre o formulário simples de busca.
  // Quem já tem buscas (ex.: convidado de uma busca compartilhada) vê o tour curto de sempre.
  const flags = useAiFlags();
  useEffect(() => {
    if (initial.includes("welcome")) return;
    const t = setTimeout(() => {
      if (hasSearches) { setActive((a) => a ?? "welcome"); return; }
      markGuideSeen(seenKey("welcome")).catch(() => {});
      setSeen((s) => new Set(s).add(seenKey("welcome")));
      if (flags.assistant) window.dispatchEvent(new CustomEvent("namadi:assistant", { detail: { onboarding: true } }));
      else setCreate(true);
    }, 500);
    return () => clearTimeout(t);
  }, [initial, hasSearches, flags.assistant]);

  // a Nina (chat) pede para abrir um guia ou o formulário de nova busca
  useEffect(() => {
    const guide = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (id) { setHelp(false); setActive(id as GuideId); } };
    const create = () => setCreate(true);
    window.addEventListener("namadi:guide", guide);
    window.addEventListener("namadi:new-search", create);
    return () => { window.removeEventListener("namadi:guide", guide); window.removeEventListener("namadi:new-search", create); };
  }, []);

  // quem volta (já viu as boas-vindas) e ainda não viu a novidade mais recente: abre o slider de novidades
  useEffect(() => {
    if (!news || !initial.includes("welcome") || initial.includes(newsSeenKey(news.id))) return;
    const t = setTimeout(() => setNewsOpen(true), 600);
    return () => clearTimeout(t);
  }, [initial, news]);

  const closeNews = useCallback(() => {
    setNewsOpen(false);
    if (!news) return;
    const key = newsSeenKey(news.id);
    setSeen((s) => (s.has(key) ? s : new Set(s).add(key)));
    markNewsSeen(news.id).catch(() => {});
  }, [news]);

  const close = useCallback(() => {
    if (active) markSeen(active);
    setActive(null);
  }, [active, markSeen]);

  const ctx = useMemo<GuideCtx>(() => ({
    seen,
    active,
    open: (id) => { setHelp(false); setActive(id); },
    dismiss: markSeen,
    openHelp: () => setHelp(true),
    reset: () => { setSeen(new Set()); resetGuides().catch(() => {}); },
    news: news ? { id: news.id, title: news.title } : null,
    openNews: () => { setHelp(false); setNewsOpen(true); },
  }), [seen, active, markSeen, news]);

  return (
    <GuideContext.Provider value={ctx}>
      {children}
      {help && !active && (
        <HelpCenter seen={seen} onClose={() => setHelp(false)} onPick={(id) => ctx.open(id)}
          onReset={() => { ctx.reset(); setHelp(false); setActive("welcome"); }} />
      )}
      {active && (
        <GuideSheet key={active} id={active} onClose={close}
          finalAction={active === "welcome" && !hasSearches ? { label: "Criar minha primeira busca", run: () => { close(); setCreate(true); } } : null} />
      )}
      {newsOpen && news && !active && (
        <StepSheet kicker="Novidades" onClose={closeNews} lastLabel="Bora usar"
          steps={[{ visual: "newBadge", title: news.title, body: news.summary, bullets: news.slides.map((sl) => sl.title) }, ...news.slides]} />
      )}
      <SearchDialog open={create} onClose={() => setCreate(false)} />
    </GuideContext.Provider>
  );
}
