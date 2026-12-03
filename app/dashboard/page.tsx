import Link from "next/link";
import { redirect } from "next/navigation";
import { getUserId, getViewer, isAdminViewer } from "@/lib/auth";
import { aiFlags } from "@/lib/ai-config";
import { AiFlagsProvider } from "@/components/ai-flags";
import { BackgroundJobs } from "@/components/background-jobs";
import { UserButton } from "@clerk/nextjs";
import { AlertTriangle, Columns3, LayoutList, Radar as RadarIcon, Star } from "lucide-react";
import { type FitFilter, boardCounts, filteredCount, getJob, getJobFit, getKv, getSeenGuides, latestPublished, listCvs, searchCvMap, pendingInvitesFor, jobCounts, listContacts, listJobs, listRuns, listSearches, type JobFilter } from "@/lib/db";
import { isDemoMode } from "@/lib/serp";
import { freqLabel, sourceLabel } from "@/lib/sources";
import { includeTerms, parseSpec, specToBoolean } from "@/lib/query";
import { isFresh, timeAgo } from "@/lib/format";
import { Sidebar } from "@/components/sidebar";
import { SearchToolbar, SharedToolbar } from "@/components/search-toolbar";
import { InviteBanner } from "@/components/invite-banner";
import { JobCard } from "@/components/job-card";
import { JobDrawer } from "@/components/job-drawer";
import { AutoRefresh } from "@/components/auto-refresh";
import { RobotStatus, RunHistory } from "@/components/robot-status";
import { NewSearchButton } from "@/components/new-search-button";
import { KanbanBoard } from "@/components/kanban-board";
import { OnboardingProvider } from "@/components/onboarding";
import { CvSelect } from "@/components/cv-select";
import { canEdit } from "@/lib/roles";
import { HelpButton, ModuleTip } from "@/components/guide";

export const dynamic = "force-dynamic";

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const userId = await getUserId();
  if (!userId) redirect("/sign-in");
  const news = await latestPublished().catch(() => null); // novidade publicada mais recente (slider de quem volta)
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : null);

  const [searches, counts, viewer, seenGuides, flags, cvRows, chosenCv] = await Promise.all([listSearches(userId), jobCounts(userId), getViewer(), getSeenGuides(userId), aiFlags(), listCvs(userId), searchCvMap(userId)]);
  const cvs = cvRows.map((c) => ({ id: c.id, name: c.target_role || c.name, target_role: c.target_role, is_primary: c.is_primary, updated_at: c.updated_at }));
  const invites = await pendingInvitesFor(viewer?.emails ?? []);
  const current = searches.find((s) => s.id === one("s")) ?? null;
  const view = one("v") === "board" ? "board" : "list";
  const filter: JobFilter = view === "board" ? "board" : one("f") === "new" ? "new" : one("f") === "fav" ? "fav" : one("f") === "filtered" ? "filtered" : "all";
  // compatibilidade: ordenar (o=fit) e filtrar por faixa (c=top|good|none); só na lista
  const sort = view === "list" && one("o") === "fit" ? "fit" : "recent";
  const fitF = view === "list" && (["top", "good", "none"] as const).includes(one("c") as FitFilter) ? (one("c") as FitFilter) : null;
  const [jobs, nFiltered] = await Promise.all([listJobs(userId, { searchId: current?.id, filter, sort, fit: fitF }), filteredCount(userId, current?.id ?? null)]);
  const myResume = cvs.length > 0;
  const [beat, runs] = await Promise.all([getKv("scheduler_heartbeat"), current ? listRuns(current.id) : Promise.resolve([])]);
  const boardByS = view === "board" ? await boardCounts(userId) : ({} as Record<string, number>);
  const jobId = one("job");
  const drawerJob = jobId ? await getJob(userId, jobId) : null;
  const [contacts, fit] = drawerJob
    ? await Promise.all([listContacts(drawerJob.id), drawerJob.cv_id ? getJobFit(userId, drawerJob.id, drawerJob.cv_id) : Promise.resolve(null)])
    : [[], null];
  const drawerSearch = drawerJob ? searches.find((s) => s.id === drawerJob.search_id) ?? null : null;

  const base = (extra: Record<string, string | null> = {}) => {
    const p = new URLSearchParams();
    if (current) p.set("s", current.id);
    if (view === "board") p.set("v", "board");
    const f = "f" in extra ? extra.f : filter === "all" || filter === "board" ? null : filter;
    if (f && view !== "board") p.set("f", f);
    const o = "o" in extra ? extra.o : sort === "fit" ? "fit" : null;
    const c = "c" in extra ? extra.c : fitF;
    if (o && view !== "board") p.set("o", o);
    if (c && view !== "board") p.set("c", c);
    if (extra.job) p.set("job", extra.job);
    const q = p.toString();
    return `/dashboard${q ? `?${q}` : ""}`;
  };

  const viewHref = (v: "list" | "board") => {
    const p = new URLSearchParams();
    if (current) p.set("s", current.id);
    if (v === "board") p.set("v", "board");
    else if (one("f") === "new" || one("f") === "fav" || one("f") === "filtered") p.set("f", one("f")!);
    const q = p.toString();
    return `/dashboard${q ? `?${q}` : ""}`;
  };

  // atualiza sozinha enquanto o robô busca, e também logo após criar uma busca (a 1ª rodada começa depois do redirecionamento)
  const anyRunning = searches.some((s) => s.last_status === "running" || (s.active === 1 && s.last_run_at == null && isFresh(s.created_at, 5 * 60_000)));
  const title = current ? current.name : view === "board" ? "Minhas candidaturas" : filter === "fav" ? "Minhas candidaturas" : "Todas as vagas";
  const sources = current ? (JSON.parse(current.sources) as string[]) : [];
  const myRole = current ? (current.is_owner === false ? current.my_role ?? "viewer" : "owner") : null;
  const guide = view === "board" ? "board" : current?.is_owner === false ? "shared" : "list";
  // quem pode "Manter na lista" uma vaga filtrada: a dona ou quem edita aquela busca
  const editableIds = new Set(searches.filter((s) => s.is_owner !== false || canEdit(s.my_role)).map((s) => s.id));

  return (
    <AiFlagsProvider flags={flags}>
    <BackgroundJobs>
    <OnboardingProvider news={news} seen={seenGuides} hasSearches={searches.length > 0}>
    <div className="relative z-10 flex min-h-dvh flex-col lg:flex-row">
      <AutoRefresh active={anyRunning} />
      <Sidebar searches={searches} counts={counts} currentId={current?.id ?? null} filter={filter} view={view} robotOnline={isFresh(beat?.updated_at, 3 * 60_000)} isAdmin={isAdminViewer(viewer)}>
        <UserButton />
        <div className="min-w-0 text-sm">
          <p className="truncate font-medium">{viewer?.firstName ?? viewer?.name ?? "Você"}</p>
          <p className="truncate text-xs text-ink-3">{viewer?.email}</p>
        </div>
      </Sidebar>

      <main className="pb-safe min-w-0 flex-1 px-4 pt-6 pb-24 sm:px-8 sm:pt-8 lg:px-12">
        <div className="mx-auto w-full max-w-[1600px]">
          {isDemoMode() && (
            <div role="note" className="anim-rise mb-6 flex items-start gap-3 rounded-2xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-accent" />
              <p><strong>Modo demonstração</strong> (<code className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs">DEMO_MODE=1</code>). As vagas e contatos abaixo são fictícios. Remova a variável para o robô buscar de verdade.</p>
            </div>
          )}

          <div className="mb-5 hidden justify-end lg:flex"><RobotStatus lastBeat={beat?.updated_at ?? null} online={isFresh(beat?.updated_at, 3 * 60_000)} /></div>

          <InviteBanner invites={invites} />

          <header className="anim-rise">
            <div className="flex items-center gap-2 text-sm text-ink-3">
              {current && <span className="size-2.5 rounded-full" style={{ background: current.color }} />}
              {current ? (current.active ? <span className="inline-flex items-center gap-1.5">robô {current.last_status === "running" ? "buscando agora…" : `ativo · ${freqLabel(current.freq_minutes)}`}</span> : "pausada") : "visão geral"}
            </div>
            <div className="mt-1 flex items-start gap-2">
              <h1 className="font-display min-w-0 flex-1 text-4xl leading-none break-words sm:text-6xl">{title}</h1>
              {searches.length > 0 && <HelpButton id={guide} className="mt-0.5 border border-line bg-surface sm:mt-2" />}
            </div>
            {current ? (
              <>
                <p className="mt-3 max-w-2xl font-mono text-[13px] leading-relaxed text-ink-3">{specToBoolean(parseSpec(current.query_spec, current.query))}{current.location ? ` · ${current.location}` : ""} · {sources.map(sourceLabel).join(", ")}</p>
                <p className="mt-2 text-sm text-ink-3">
                  Última rodada {timeAgo(current.last_run_at)}{current.active && current.next_run_at ? ` · próxima ${timeAgo(current.next_run_at)}` : ""}
                </p>
                {current.last_status === "error" && <p className="mt-2 inline-flex items-center gap-2 rounded-lg bg-accent-soft px-3 py-1.5 text-sm text-accent"><AlertTriangle className="size-4" /> {current.last_error}</p>}
                <div className="mt-5">{canEdit(myRole) ? <SearchToolbar search={current} role={myRole ?? "owner"} ownerName={current.owner_name ?? null} unseen={jobs.filter((j) => !j.seen).length} cvSlot={<CvSelect searchId={current.id} cvs={cvs} value={chosenCv[current.id] ?? null} />} /> : <SharedToolbar search={current} unseen={jobs.filter((j) => !j.seen).length} ownerName={current.owner_name ?? null} cvSlot={<CvSelect searchId={current.id} cvs={cvs} value={chosenCv[current.id] ?? null} />} />}</div>
                <RunHistory runs={runs} />
              </>
            ) : (
              <p className="mt-3 text-ink-2">{view === "board" ? `${counts.favs} ${counts.favs === 1 ? "vaga que você quer" : "vagas que você quer"}, de todas as suas buscas` : `${counts.total} vagas · ${counts.unseen} novas · ${counts.favs} na sua lista`}</p>
            )}
          </header>

          {searches.length > 0 && <ModuleTip id={guide} className="mt-6" />}

          <div className="mt-6 flex items-end justify-between gap-2 border-b border-line sm:mt-8">
            {view === "list" ? (
              <div className="-mb-px flex min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none] sm:gap-1 [&::-webkit-scrollbar]:hidden" role="tablist">
                {([["all", "Todas"], ["new", "Novas"], ["fav", "Quero me candidatar"], ...(nFiltered > 0 || filter === "filtered" ? [["filtered", `Filtradas · ${nFiltered}`]] : [])] as [string, string][]).map(([k, l]) => (
                  <Link key={k} href={base({ f: k === "all" ? null : k })} role="tab" aria-selected={filter === k}
                    className={`-mb-px shrink-0 border-b-2 px-3 py-3 text-sm font-medium transition sm:px-4 ${filter === k ? "border-accent text-ink" : "border-transparent text-ink-3 hover:text-ink"}`}>{l}</Link>
                ))}
              </div>
            ) : (
              <p className="pb-3 text-xs text-ink-3 sm:text-sm"><span className="hidden sm:inline">Arraste cada vaga conforme a candidatura avança.</span><span className="sm:hidden">Use o seletor de cada vaga para mover.</span></p>
            )}
            <div role="group" aria-label="Visualização" className="mb-2 inline-flex rounded-full border border-line bg-surface p-0.5 text-sm font-medium">
              {([["list", "Lista", LayoutList], ["board", "Etapas", Columns3]] as const).map(([v, l, Icon]) => (
                <Link key={v} href={viewHref(v)} aria-current={view === v} scroll={false}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 transition sm:px-3.5 sm:py-1.5 ${view === v ? "bg-ink text-bg" : "text-ink-3 hover:text-ink"}`}><Icon className="size-4" /><span className="hidden sm:inline">{l}</span><span className="sr-only sm:hidden">{l}</span></Link>
              ))}
            </div>
          </div>

          {view === "board" ? (
            <div className="mt-6">
              <KanbanBoard jobs={jobs} showSearch={!current} currentSearchId={current?.id ?? null} searchOptions={searches.map((s) => ({ id: s.id, name: s.name, color: s.color, count: boardByS[s.id] ?? 0 }))} hrefs={Object.fromEntries(jobs.map((j) => [j.id, base({ job: j.id })]))} />
            </div>
          ) : (
            <div className="mt-5 grid gap-3 sm:mt-6 sm:gap-4">
              {(myResume || jobs.some((j) => j.fit_score != null) || sort === "fit" || fitF) && (
                <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 text-sm [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden" aria-label="Compatibilidade com o currículo">
                  <span className="shrink-0 text-xs text-ink-3">Ordenar</span>
                  <div className="inline-flex shrink-0 rounded-full border border-line bg-surface p-0.5">
                    {([["recent", "Mais recentes"], ["fit", "Mais compatíveis"]] as const).map(([k, l]) => (
                      <Link key={k} href={base({ o: k === "fit" ? "fit" : null })} scroll={false} aria-current={sort === k}
                        className={`rounded-full px-3 py-1.5 whitespace-nowrap transition ${sort === k ? "bg-ink text-bg" : "text-ink-3 hover:text-ink"}`}>{l}</Link>
                    ))}
                  </div>
                  <span className="ml-1 shrink-0 text-xs text-ink-3">Compatibilidade</span>
                  {([[null, "Todas"], ["top", "Combina muito (85+)"], ["good", "Combina bem (70+)"], ["none", "Sem nota"]] as const).map(([k, l]) => (
                    <Link key={l} href={base({ c: k })} scroll={false} aria-current={fitF === k}
                      className={`shrink-0 rounded-full border px-3 py-1.5 whitespace-nowrap transition ${fitF === k ? "border-ok/50 bg-ok-soft font-medium text-ok" : "border-line bg-surface text-ink-3 hover:text-ink"}`}>{l}</Link>
                  ))}
                </div>
              )}
              {jobs.map((j, i) => <JobCard key={j.id} job={j} index={i} showSearch={!current} canKeep={editableIds.has(j.search_id)} showCv={cvs.length > 1} href={base({ job: j.id })} />)}
              {jobs.length === 0 && fitF ? (
                <p className="rounded-[28px] border border-dashed border-line bg-surface/50 px-6 py-12 text-center text-ink-2">Nenhuma vaga nessa faixa de compatibilidade. <Link href={base({ c: null })} scroll={false} className="font-medium text-accent underline underline-offset-4">Ver todas</Link></p>
              ) : jobs.length === 0 && <EmptyState hasSearches={searches.length > 0} current={!!current} filter={filter} running={current?.last_status === "running"} />}
            </div>
          )}
        </div>
      </main>

      {drawerJob && <JobDrawer job={drawerJob} contacts={contacts} closeHref={base()} terms={drawerSearch ? includeTerms(parseSpec(drawerSearch.query_spec, drawerSearch.query)) : []} cvs={cvs} cvId={drawerJob.cv_id ?? null} fit={fit} />}
    </div>
    </OnboardingProvider>
    </BackgroundJobs>
    </AiFlagsProvider>
  );
}

function EmptyState({ hasSearches, current, filter, running }: { hasSearches: boolean; current: boolean; filter: JobFilter; running: boolean }) {
  const fav = filter === "fav";
  return (
    <div className="anim-rise grid place-items-center rounded-[28px] border border-dashed border-line bg-surface/50 px-6 py-20 text-center">
      <span className="mb-5 grid size-16 place-items-center rounded-3xl bg-accent-soft text-accent">{fav ? <Star className="size-7" /> : <RadarIcon className={`size-7 ${running ? "spin" : ""}`} />}</span>
      <h2 className="font-display text-4xl">{fav ? "Nenhuma vaga escolhida ainda" : running ? "Procurando vagas para você…" : hasSearches ? "Nada novo por aqui (ainda)" : "Vamos achar sua próxima vaga"}</h2>
      <p className="mt-2 max-w-md text-ink-2">
        {fav ? "Gostou de uma vaga? Toque em “Quero me candidatar”. Ela vem para cá e a gente te ajuda em cada passo."
          : running ? "As primeiras vagas aparecem em instantes."
          : hasSearches ? (current ? "Ainda não apareceu nada novo. Toque em “Procurar agora” ou peça ajuda à Nina para ampliar a busca." : "Escolha uma busca no menu ou aguarde: a gente avisa quando chegar vaga nova.")
          : "Diga qual cargo você procura e onde. A gente procura todo dia e te avisa por e-mail."}
      </p>
      {!hasSearches && <NewSearchButton />}
    </div>
  );
}
