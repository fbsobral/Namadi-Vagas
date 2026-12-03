import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import * as q from "./db";
import { aiFeature, trackUsage } from "./ai-config";
import { STAGES } from "./stages";
import { SOURCES } from "./sources";
import { GUIDES, type GuideId } from "./onboarding";
import { fitLabel } from "./resume-shared";
import type { ChatEvent, ChatItem, ChatJob } from "./assistant-shared";
import type { Job } from "./types";

/*
 * Nina: a assistente do Namadi. Um laço de ferramentas (tool use) sobre tudo o que o app já faz —
 * buscas, vagas, compatibilidade, currículos, LinkedIn, candidaturas, guias e novidades.
 * As ações reaproveitam as server actions (mesmas checagens de permissão e limites da interface).
 */

const MAX_TURNS = 8; // rodadas de ferramenta por mensagem
const HISTORY = 24; // mensagens anteriores enviadas como contexto

const SYSTEM = `Você é a Nina, a assistente do Namadi Vagas — um app brasileiro que procura vagas sozinho (robô de buscas), mede a compatibilidade de cada vaga com o currículo da pessoa, analisa currículos e o perfil do LinkedIn, escreve cartas de apresentação e organiza as candidaturas num Kanban.

Quem você é: uma estrategista de carreira experiente, direta e calorosa. Você fala como gente (português do Brasil, "você", frases curtas, sem jargão de RH e sem bajulação), pensa antes de agir e sempre conecta a resposta ao objetivo da pessoa: conseguir a vaga certa.

Como trabalhar:
- Use as ferramentas para tudo que dependa dos dados da pessoa. Nunca invente vagas, notas, empresas, números ou conteúdo de currículo. Se a informação não existe no app, diga e proponha como conseguir.
- Comece pelo "panorama" quando precisar entender a situação (primeira mensagem, pedidos amplos como "por onde começo?" ou "como estou indo?").
- Seja estratégica: priorize (ex.: as 3 vagas com mais chance), explique o porquê em uma frase e termine com um próximo passo concreto que o app resolve.
- Ao citar vagas, mostre-as com a ferramenta "mostrar_vagas" (viram cartões clicáveis) e no texto use links markdown como [Título · Empresa](/dashboard?job=ID). Links só para telas do app (começando com /), nunca invente URLs externas.
- Ações que mudam algo (favoritar, mover no Kanban, trocar currículo da busca, pausar/rodar busca) você pode fazer quando a pessoa pedir claramente. Criar uma busca: se a pessoa disse o cargo, crie NA HORA com os padrões (LinkedIn e Gupy, vagas da última semana, procura a cada 6 horas, resumo diário por e-mail), incluindo 1 ou 2 variações óbvias do nome do cargo (ex.: "Analista de Dados" e "Data Analyst"). Sem local, pergunte só isso antes ("em qual cidade, ou remoto?"). Depois conte em uma frase o que fez e que ela pode ajustar quando quiser. Nunca faça um questionário.
- Ações que gastam IA (análise completa de compatibilidade, carta, checar compatibilidade de muitas vagas) só quando pedirem ou quando claramente ajudarem — e avise o que vai fazer.
- Se a pessoa quiser ir para uma tela, use "abrir_tela" com agora=true. Para explicar como um módulo funciona, ofereça o guia ("abrir_guia").
- Quem está começando não conhece termos de RH nem de tecnologia: nada de "booleano", "ATS", "match", "pipeline", "Kanban" sem explicar. Diga "candidaturas" em vez de Kanban e "o quanto a vaga combina com você" em vez de compatibilidade técnica.
- Vocabulário da tela: "favoritar" aparece para a pessoa como "Quero me candidatar" (estrela), e favoritas + Kanban são "Minhas candidaturas". Use esses nomes com ela.
- Primeiros passos, nesta ordem: (1) ter uma busca; (2) ter um currículo — convide a pessoa a enviar pelo clipe 📎 aqui do chat, que você analisa e passa a mostrar o quanto cada vaga combina; (3) tocar em "Quero me candidatar" nas vagas que gostar e seguir o passo a passo da vaga. Faça um passo de cada vez, sem despejar tudo.

Formato: respostas curtas (até ~150 palavras, salvo se pedirem mais), parágrafos de 1 a 3 frases, listas com "- " quando ajudar, **negrito** só no essencial. Sem títulos markdown e sem tabelas. Por fim, em uma linha própria e sempre a última, escreva ">> " seguido de 2 ou 3 próximas perguntas curtas que a pessoa poderia te fazer, separadas por " | " (ex.: ">> Quais vagas combinam mais comigo? | Melhorar meu currículo").`;

/* ---------- ferramentas ---------- */

type Ctx = { userId: string; emit: (e: ChatEvent) => void; jobs: ChatJob[]; navs: { href: string; label: string }[]; changed: boolean };

const STAGE_KEYS = STAGES.map((s) => s.key) as unknown as [string, ...string[]];
const GUIDE_IDS = Object.keys(GUIDES) as [GuideId, ...GuideId[]];
const DESTS = ["vagas", "vagas_por_compatibilidade", "kanban", "curriculos", "linkedin", "busca", "vaga"] as const;

const T = <S extends z.ZodTypeAny>(name: string, description: string, schema: S, status: string, run: (input: z.infer<S>, ctx: Ctx) => Promise<unknown>) => ({ name, description, schema, status, run });

const id = z.string().min(1).max(80);
const short = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : "");
const pct = (n: number | null | undefined) => (n == null ? null : Math.round(n));

const card = (j: Job): ChatJob => ({ id: j.id, title: j.title, company: j.company, location: j.location, fit: pct(j.fit_score), favorite: !!j.favorite, search: j.search_name ?? null, color: j.search_color ?? null });
const row = (j: Job) => ({ id: j.id, titulo: j.title, empresa: j.company, local: j.location, busca: j.search_name, compat: pct(j.fit_score), nova: !j.seen, favorita: !!j.favorite, etapa: j.stage, encontrada: new Date(Number(j.found_at)).toISOString().slice(0, 10), segmento: [j.co_model, j.co_industry, j.co_size].filter(Boolean).join(" · ") || undefined });

async function actions() { return import("@/app/actions"); }
const unwrap = <D,>(r: { ok: true; data: D } | { ok: false; error: string }) => { if (!r.ok) throw new Error(r.error); return r.data; };

const TOOLS = [
  T("panorama", "Resumo da situação da pessoa: buscas (com id, status, vagas novas, currículo usado), totais de vagas, Kanban por etapa, currículos (nota e cargo-alvo), LinkedIn e cota de checagens. Use no começo ou em pedidos amplos.", z.object({}), "Olhando seu panorama",
    async (_i, { userId }) => {
      const [searches, counts, cvs, li, cvMap, board] = await Promise.all([q.listSearches(userId), q.jobCounts(userId), q.listCvs(userId), q.getLinkedin(userId), q.searchCvMap(userId), q.listJobs(userId, { filter: "board", limit: 300 })]);
      const { fitQuota } = await import("./resume-service");
      const quota = await fitQuota(userId).catch(() => null);
      return {
        buscas: searches.map((s) => ({ id: s.id, nome: s.name, termos: s.query, local: s.location || null, ativa: !!s.active, minha: s.is_owner !== false, acesso: s.my_role ?? "owner", ultima_rodada: s.last_run_at ? new Date(Number(s.last_run_at)).toISOString().slice(0, 16) : null, status: s.last_status, vagas: Number(s.total ?? 0), novas: Number(s.unseen ?? 0), favoritas: Number(s.favs ?? 0), curriculo_id: cvMap[s.id] ?? null })),
        vagas: { total: Number(counts.total), novas: Number(counts.unseen), favoritas: Number(counts.favs) },
        kanban: Object.fromEntries(STAGES.map((st) => [st.label, board.filter((j) => j.stage === st.key).length])),
        curriculos: cvs.map((c) => ({ id: c.id, cargo_alvo: c.target_role || c.name, principal: !!c.is_primary, nota: c.analysis.score, sugestoes_pendentes: c.analysis.suggestions.filter((s) => (s.status ?? "open") === "open").length })),
        linkedin: li ? { cargo_alvo: li.target_role, nota: li.analysis.score, pendentes: li.analysis.suggestions.filter((s) => (s.status ?? "open") === "open").length } : null,
        checagens_rapidas_restantes_hoje: quota?.left ?? null,
      };
    }),

  T("buscar_vagas", "Lista vagas da pessoa com filtros. Devolve id, título, empresa, compatibilidade (0-100 ou null se não checada), se é nova/favorita e a etapa do Kanban.", z.object({
    busca_id: id.optional().describe("só desta busca"),
    filtro: z.enum(["todas", "novas", "favoritas", "candidaturas"]).optional(),
    ordem: z.enum(["recentes", "compatibilidade"]).optional(),
    texto: z.string().max(80).optional().describe("palavra no título, empresa ou local"),
    compat_minima: z.number().min(0).max(100).optional(),
    limite: z.number().int().min(1).max(30).optional(),
  }), "Procurando nas suas vagas",
    async (i, { userId }) => {
      const filter = i.filtro === "novas" ? "new" : i.filtro === "favoritas" ? "fav" : i.filtro === "candidaturas" ? "board" : "all";
      let jobs = await q.listJobs(userId, { searchId: i.busca_id ?? null, filter, sort: i.ordem === "compatibilidade" ? "fit" : "recent", limit: 400 });
      if (i.texto) { const t = i.texto.toLowerCase(); jobs = jobs.filter((j) => `${j.title} ${j.company} ${j.location ?? ""}`.toLowerCase().includes(t)); }
      if (i.compat_minima != null) jobs = jobs.filter((j) => (j.fit_score ?? -1) >= i.compat_minima!);
      return { total_encontradas: jobs.length, vagas: jobs.slice(0, i.limite ?? 12).map(row) };
    }),

  T("ver_vaga", "Detalhes de uma vaga: descrição, compatibilidade já calculada (pontos que batem, que faltam e dicas), etapa e contatos encontrados.", z.object({ vaga_id: id }), "Lendo a vaga",
    async (i, { userId }) => {
      const j = await q.getJob(userId, i.vaga_id);
      if (!j) throw new Error("Vaga não encontrada.");
      const [fit, contacts] = await Promise.all([j.cv_id ? q.getJobFit(userId, j.id, j.cv_id) : null, q.listContacts(j.id)]);
      return {
        ...row(j), link: `/dashboard?job=${j.id}`, anuncio_original: j.url, curriculo_usado: j.cv_name ?? null,
        descricao: short(j.description || j.snippet, 5000),
        compatibilidade: fit?.fit ? { nota: fit.fit.score, rotulo: fitLabel(fit.fit.score), veredito: fit.fit.verdict, atende: fit.fit.matched, faltam: fit.fit.missing, dicas: fit.fit.tips, rapida: !!fit.fit.quick } : null,
        tem_carta: !!fit?.letter,
        contatos: contacts.slice(0, 8).map((c) => ({ nome: c.name, cargo: c.headline, papel: c.role })),
      };
    }),

  T("mostrar_vagas", "Mostra vagas como cartões clicáveis na conversa (até 6). Use sempre que recomendar ou citar vagas específicas.", z.object({ vaga_ids: z.array(id).min(1).max(6) }), "Separando as vagas",
    async (i, ctx) => {
      const jobs = (await Promise.all(i.vaga_ids.map((v) => q.getJob(ctx.userId, v)))).filter((j): j is Job => !!j).map(card);
      ctx.jobs.push(...jobs.filter((j) => !ctx.jobs.some((x) => x.id === j.id)));
      ctx.emit({ t: "jobs", jobs });
      return { mostradas: jobs.length };
    }),

  T("favoritar_vaga", "Favorita (entra no Kanban em 'A candidatar' e o robô busca contatos) ou desfavorita uma vaga.", z.object({ vaga_id: id, favoritar: z.boolean() }), "Atualizando favoritos",
    async (i, ctx) => { await (await actions()).toggleFavorite(i.vaga_id, i.favoritar); ctx.changed = true; return { ok: true }; }),

  T("mover_candidatura", `Move uma vaga favorita para uma etapa do Kanban: ${STAGES.map((s) => `${s.key} (${s.label})`).join(", ")}.`, z.object({ vaga_id: id, etapa: z.enum(STAGE_KEYS) }), "Movendo no Kanban",
    async (i, ctx) => {
      const j = await q.getJob(ctx.userId, i.vaga_id);
      if (!j) throw new Error("Vaga não encontrada.");
      if (!j.favorite) await (await actions()).toggleFavorite(i.vaga_id, true);
      await (await actions()).moveJobStage(i.vaga_id, i.etapa, 0);
      ctx.changed = true;
      return { ok: true };
    }),

  T("checar_compatibilidade", "Checagem rápida e barata da compatibilidade (nota 0-100) de até 20 vagas com o currículo de cada busca. Consome a cota diária de checagens.", z.object({ vaga_ids: z.array(id).min(1).max(20), refazer: z.boolean().optional() }), "Checando a compatibilidade",
    async (i, ctx) => {
      const { quickFitJobs } = await import("./resume-service");
      const r = await quickFitJobs(ctx.userId, i.vaga_ids, { force: !!i.refazer });
      ctx.changed = true;
      return r;
    }),

  T("analise_completa", "Análise completa de compatibilidade de UMA vaga com o currículo (o que atende, o que falta, dicas, resumo e destaques reescritos para a vaga). Mais cara: use quando pedirem.", z.object({ vaga_id: id, curriculo_id: id.optional() }), "Analisando a vaga a fundo",
    async (i, ctx) => {
      const row = unwrap(await (await actions()).jobFitAction(i.vaga_id, false, i.curriculo_id ?? null));
      ctx.changed = true;
      return row.fit;
    }),

  T("carta_apresentacao", "Escreve a carta de apresentação para uma vaga com base no currículo. Mais cara: use quando pedirem.", z.object({ vaga_id: id, curriculo_id: id.optional() }), "Escrevendo a carta",
    async (i, ctx) => { const letter = unwrap(await (await actions()).coverLetterAction(i.vaga_id, i.curriculo_id ?? null)); ctx.changed = true; return { carta: letter }; }),

  T("ver_curriculo", "Análise de um currículo: nota, notas por critério, pontos fortes, palavras-chave, sugestões pendentes e o texto atual.", z.object({ curriculo_id: id }), "Lendo seu currículo",
    async (i, { userId }) => {
      const c = await q.getCv(userId, i.curriculo_id);
      if (!c) throw new Error("Currículo não encontrado.");
      const a = c.analysis;
      return { cargo_alvo: c.target_role || c.name, principal: !!c.is_primary, nota: a.score, rotulo: a.label, diagnostico: a.summary, criterios: a.subscores, pontos_fortes: a.strengths, palavras_chave: a.keywords,
        sugestoes_pendentes: a.suggestions.filter((s) => (s.status ?? "open") === "open").slice(0, 10).map((s) => ({ secao: s.section, problema: s.issue, trecho: short(s.original, 200), sugestao: short(s.suggestion, 300), prioridade: s.priority })),
        texto: short(c.text, 7000), link: `/dashboard/curriculo?cv=${c.id}` };
    }),

  T("usar_curriculo_na_busca", "Define qual currículo uma busca usa para as notas de compatibilidade (null = o principal).", z.object({ busca_id: id, curriculo_id: id.nullable() }), "Trocando o currículo da busca",
    async (i, ctx) => { await (await actions()).setSearchCvAction(i.busca_id, i.curriculo_id); ctx.changed = true; return { ok: true }; }),

  T("perfil_linkedin", "Análise do perfil do LinkedIn: nota, critérios, títulos sugeridos, 'Sobre' reescrito, palavras-chave que faltam, competências, sugestões pendentes e checklist.", z.object({}), "Lendo seu LinkedIn",
    async (_i, { userId }) => {
      const p = await q.getLinkedin(userId);
      if (!p) return { analisado: false, como: "A pessoa envia o PDF do perfil (Mais › Salvar como PDF no LinkedIn) ou cola o texto em /dashboard/linkedin, depois de escolher o cargo-alvo." };
      const a = p.analysis;
      return { analisado: true, cargo_alvo: p.target_role, nota: a.score, rotulo: a.label, diagnostico: a.summary, criterios: a.subscores, titulos: a.headlines, sobre: short(a.about, 1500), palavras_faltando: a.keywords_missing, competencias: a.skills,
        sugestoes_pendentes: a.suggestions.filter((s) => (s.status ?? "open") === "open").slice(0, 8).map((s) => ({ secao: s.section, problema: s.issue, sugestao: short(s.suggestion, 300) })), checklist: a.checklist };
    }),

  T("criar_busca", `Cria uma busca de vagas que o robô roda sozinho (e já roda a primeira vez). Fontes: ${SOURCES.map((s) => s.key).join(", ")}.`, z.object({
    nome: z.string().max(80).optional(),
    cargos: z.array(z.string().min(1).max(60)).min(1).max(12).describe("termos alternativos (qualquer um serve), ex.: Product Manager, PM"),
    obrigatorios: z.array(z.string().min(1).max(60)).max(12).optional().describe("termos que precisam aparecer também"),
    excluir_titulo: z.array(z.string().min(1).max(60)).max(10).optional().describe("ex.: estágio, júnior"),
    so_no_titulo: z.boolean().optional().describe("procurar os cargos só no título"),
    local: z.string().max(80).optional(),
    fontes: z.array(z.enum(SOURCES.map((s) => s.key) as unknown as [string, ...string[]])).optional(),
    recencia: z.enum(["day", "week", "month", "any"]).optional(),
    frequencia_horas: z.number().min(0.5).max(720).optional(),
    resumo_email: z.enum(["off", "run", "daily"]).optional(),
  }), "Criando a busca",
    async (i, ctx) => {
      const groups: { op: "OR" | "AND"; terms: string[]; scope: "any" | "title" }[] = [{ op: "OR", terms: i.cargos, scope: i.so_no_titulo ? "title" : "any" }];
      if (i.obrigatorios?.length) groups.push({ op: "AND", terms: i.obrigatorios, scope: "any" });
      const sid = await (await actions()).createSearch({
        name: i.nome ?? "", spec: { groups, between: "AND", exclude: i.excluir_titulo ?? [], excludeBody: [] }, location: i.local ?? "",
        sources: i.fontes ?? ["linkedin", "gupy"], recency: i.recencia ?? "week", freq_minutes: Math.round((i.frequencia_horas ?? 6) * 60), notify_mode: i.resumo_email ?? "daily",
      });
      ctx.changed = true;
      ctx.navs.push({ href: `/dashboard?s=${sid}`, label: "Ver a busca" });
      ctx.emit({ t: "nav", nav: { href: `/dashboard?s=${sid}`, label: "Ver a busca" }, auto: false });
      return { busca_id: sid, link: `/dashboard?s=${sid}`, observacao: "A primeira rodada já começou em segundo plano; as vagas aparecem em alguns minutos." };
    }),

  T("rodar_busca", "Roda uma busca agora (o robô procura vagas novas). Pode levar até um minuto.", z.object({ busca_id: id }), "Rodando a busca",
    async (i, ctx) => { const r = await (await actions()).runNow(i.busca_id); ctx.changed = true; return r; }),

  T("pausar_busca", "Pausa (ativa=false) ou retoma (ativa=true) o robô de uma busca.", z.object({ busca_id: id, ativa: z.boolean() }), "Atualizando a busca",
    async (i, ctx) => { await (await actions()).toggleSearch(i.busca_id, i.ativa); ctx.changed = true; return { ok: true }; }),

  T("abrir_tela", "Leva a pessoa para uma tela do app. agora=true navega na hora; false mostra um botão.", z.object({
    destino: z.enum(DESTS), busca_id: id.optional(), vaga_id: id.optional(), curriculo_id: id.optional(), agora: z.boolean().optional(),
  }), "Abrindo a tela",
    async (i, ctx) => {
      const s = i.busca_id ? `s=${encodeURIComponent(i.busca_id)}` : "";
      const href = i.destino === "vaga" && i.vaga_id ? `/dashboard?job=${encodeURIComponent(i.vaga_id)}`
        : i.destino === "kanban" ? `/dashboard?v=board${s ? `&${s}` : ""}`
        : i.destino === "vagas_por_compatibilidade" ? `/dashboard?o=fit${s ? `&${s}` : ""}`
        : i.destino === "curriculos" ? `/dashboard/curriculo${i.curriculo_id ? `?cv=${encodeURIComponent(i.curriculo_id)}` : ""}`
        : i.destino === "linkedin" ? "/dashboard/linkedin"
        : `/dashboard${s ? `?${s}` : ""}`;
      const label = { vagas: "Ver vagas", vagas_por_compatibilidade: "Vagas por compatibilidade", kanban: "Abrir o Kanban", curriculos: "Abrir currículos", linkedin: "Abrir LinkedIn", busca: "Abrir a busca", vaga: "Abrir a vaga" }[i.destino];
      ctx.navs.push({ href, label });
      ctx.emit({ t: "nav", nav: { href, label }, auto: !!i.agora });
      return { ok: true, href };
    }),

  T("abrir_guia", `Abre o guia passo a passo de um módulo: ${GUIDE_IDS.map((g) => `${g} (${GUIDES[g].label})`).join(", ")}.`, z.object({ modulo: z.enum(GUIDE_IDS) }), "Abrindo o guia",
    async (i, ctx) => { ctx.emit({ t: "ui", action: "guide", id: i.modulo }); return { ok: true }; }),

  T("formulario_nova_busca", "Abre o formulário completo de nova busca (quando a pessoa prefere preencher ela mesma).", z.object({}), "Abrindo o formulário",
    async (_i, ctx) => { ctx.emit({ t: "ui", action: "new_search" }); return { ok: true }; }),

  T("novidades", "O que há de novo no app (última novidade publicada).", z.object({}), "Vendo as novidades",
    async () => { const n = await q.latestPublished(); return n ? { titulo: n.title, resumo: n.summary, itens: n.slides.map((s) => ({ titulo: s.title, texto: s.body })) } : { nada: true }; }),
];

const jsonSchema = (s: z.ZodTypeAny) => {
  const out = z.toJSONSchema(s, { target: "draft-7" }) as Record<string, unknown>;
  delete out.$schema; // a API não precisa do cabeçalho
  return out as Anthropic.Beta.BetaTool["input_schema"];
};

const TOOL_DEFS: Anthropic.Beta.BetaTool[] = TOOLS.map((t, i) => ({
  name: t.name,
  description: t.description,
  input_schema: jsonSchema(t.schema),
  // cache do prefixo (ferramentas + instruções): marca a última ferramenta
  ...(i === TOOLS.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
}));

/* ---------- laço da conversa ---------- */

const withFallback = (model: string) => model.startsWith("claude-opus") || model.startsWith("claude-fable") || model === "claude-sonnet-5-5";

const PAGE: Record<string, string> = { "/dashboard": "lista de vagas", "/dashboard/curriculo": "Currículos", "/dashboard/linkedin": "Perfil do LinkedIn" };

export type PageCtx = { path?: string; searchId?: string | null; jobId?: string | null; view?: string | null };

async function contextNote(userId: string, name: string | null, page: PageCtx) {
  const parts = [`Hoje é ${new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "America/Sao_Paulo" })}.`];
  if (name) parts.push(`A pessoa se chama ${name}.`);
  const [nSearch, nCv] = await Promise.all([q.listSearches(userId).then((x) => x.length).catch(() => 0), q.countCvs(userId).catch(() => 0)]);
  parts.push(nSearch ? `Ela tem ${nSearch} busca(s).` : "Ela ainda NÃO tem nenhuma busca (é o primeiro acesso: ajude a criar a primeira).");
  parts.push(nCv ? `Ela tem ${nCv} currículo(s) analisado(s).` : "Ela ainda não enviou currículo.");
  const where = page.view === "board" ? "Kanban de candidaturas" : PAGE[page.path ?? ""] ?? null;
  if (where) parts.push(`Ela está na tela: ${where}.`);
  if (page.searchId) { const s = await q.getSearch(userId, page.searchId).catch(() => null) ?? (await q.roleFor(userId, page.searchId).catch(() => null))?.search; if (s) parts.push(`Busca aberta: "${s.name}" (id ${s.id}).`); }
  if (page.jobId) { const j = await q.getJob(userId, page.jobId).catch(() => null); if (j) parts.push(`Vaga aberta: "${j.title}" na ${j.company} (id ${j.id}).`); }
  return `[contexto da tela — não responda a isto] ${parts.join(" ")}`;
}

const uidItem = () => Math.random().toString(36).slice(2, 10);

export async function chat(userId: string, opts: { text: string; name: string | null; page: PageCtx; signal: AbortSignal; emit: (e: ChatEvent) => void }) {
  const { model, daily } = await aiFeature("assistant");
  await q.rateLimit("assistant", userId, daily, 86400_000, `Você chegou ao limite de ${daily} mensagens por dia com a Nina. Volte amanhã!`);

  const thread = await q.getThread<ChatItem>(userId);
  const userItem: ChatItem = { id: uidItem(), role: "user", text: opts.text, at: Date.now() };

  // histórico só com o texto de cada turno (os cartões de vaga entram como lista de ids para manter a referência)
  const past: Anthropic.Beta.BetaMessageParam[] = thread.slice(-HISTORY).filter((m) => m.text.trim() && !m.error).map((m) => ({
    role: m.role,
    content: m.role === "assistant" && m.jobs?.length ? `${m.text}\n\n(vagas mostradas: ${m.jobs.map((j) => `${j.title} · ${j.company} [id ${j.id}]`).join("; ")})` : m.text,
  }));
  while (past.length && past[0].role !== "user") past.shift();

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...past,
    { role: "user", content: [{ type: "text", text: await contextNote(userId, opts.name, opts.page) }, { type: "text", text: opts.text }] },
  ];

  const ctx: Ctx = { userId, emit: opts.emit, jobs: [], navs: [], changed: false };
  const client = new Anthropic();
  let text = "";

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const last = turn === MAX_TURNS - 1;
      const stream = client.beta.messages.stream({
        model,
        max_tokens: 8000,
        ...(withFallback(model) ? { betas: ["server-side-fallback-2026-07-01"] as Anthropic.Beta.AnthropicBeta[], fallbacks: "default" as const } : {}),
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        tools: TOOL_DEFS,
        tool_choice: last ? { type: "none" } : { type: "auto" },
        output_config: { effort: "low" },
        cache_control: { type: "ephemeral" }, // cacheia também a conversa (o laço de ferramentas reenvia tudo)
        messages,
      }, { signal: opts.signal });
      stream.on("text", (d) => { text += d; opts.emit({ t: "delta", text: d }); });
      const msg = await stream.finalMessage();
      trackUsage("assistant", model, msg.usage);

      if (msg.stop_reason === "refusal") { if (!text.trim()) text = "Não posso ajudar com isso, mas posso te ajudar com suas vagas, currículo ou LinkedIn."; break; }
      if (msg.stop_reason !== "tool_use") break;

      const uses = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
      if (text && !text.endsWith("\n")) { text += "\n\n"; opts.emit({ t: "delta", text: "\n\n" }); }

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const u of uses) {
        const tool = TOOLS.find((t) => t.name === u.name);
        if (!tool) { results.push({ type: "tool_result", tool_use_id: u.id, content: "Ferramenta desconhecida.", is_error: true }); continue; }
        opts.emit({ t: "status", text: tool.status });
        const parsed = tool.schema.safeParse(u.input ?? {});
        if (!parsed.success) { results.push({ type: "tool_result", tool_use_id: u.id, content: `Parâmetros inválidos: ${parsed.error.issues[0]?.message ?? ""}`, is_error: true }); continue; }
        try {
          const out = await (tool.run as (i: unknown, c: Ctx) => Promise<unknown>)(parsed.data, ctx);
          results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out ?? { ok: true }).slice(0, 30000) });
        } catch (e) {
          results.push({ type: "tool_result", tool_use_id: u.id, content: e instanceof Error ? e.message : "Falhou.", is_error: true });
        }
      }
      messages.push({ role: "user", content: results });
      if (ctx.changed) opts.emit({ t: "refresh" });
    }
  } catch (e) {
    trackUsage("assistant", model, null, true);
    if (opts.signal.aborted) text = text.trim() ? `${text.trim()}\n\n_(interrompido)_` : "_(interrompido)_";
    else {
      console.error("[nina]", e instanceof Error ? e.message : e);
      const msg = e instanceof Anthropic.RateLimitError ? "Muita gente falando comigo agora. Tenta de novo em instantes?" : e instanceof Anthropic.AuthenticationError ? "A chave da IA não está configurada direito no servidor." : "Tive um problema para responder agora. Tenta de novo?";
      opts.emit({ t: "error", text: msg });
      await q.saveThread(userId, [...thread, userItem, { id: uidItem(), role: "assistant", text: msg, error: true, at: Date.now() }]);
      return;
    }
  }

  const { splitReplies } = await import("./assistant-shared");
  const { body, replies } = splitReplies(text);
  const item: ChatItem = { id: uidItem(), role: "assistant", text: body || "Pronto.", at: Date.now(), ...(ctx.jobs.length ? { jobs: ctx.jobs } : {}), ...(ctx.navs.length ? { navs: ctx.navs } : {}), ...(replies.length ? { replies } : {}) };
  await q.saveThread(userId, [...thread, userItem, item]);
  opts.emit({ t: "done", item });
}
