import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool, types } from "pg";
import { safeUrl } from "./safe-url";
import { isMemberRole, type MemberRole, type Role } from "./roles";
import type { Contact, Job, Search } from "./types";
import type { JobFit, JobFitRow, Resume, ResumeAnalysis } from "./resume-shared";
import type { LinkedinAnalysis, LinkedinProfile } from "./linkedin-shared";
import type { Announcement, NewsSlide } from "./news-shared";
import { randomUUID as uuid } from "node:crypto";

// BIGINT (timestamps em ms) e COUNT() voltam como número em vez de string.
types.setTypeParser(20, (v) => Number(v));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS searches (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  sources TEXT NOT NULL DEFAULT '["web"]',
  recency TEXT NOT NULL DEFAULT 'week',
  freq_minutes INTEGER NOT NULL DEFAULT 360,
  active INTEGER NOT NULL DEFAULT 1,
  color TEXT NOT NULL DEFAULT '#E8501F',
  last_run_at BIGINT,
  next_run_at BIGINT,
  last_status TEXT NOT NULL DEFAULT 'idle',
  last_error TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_searches_user ON searches(user_id);
CREATE INDEX IF NOT EXISTS idx_searches_due ON searches(active, next_run_at);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  search_id TEXT NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  url TEXT NOT NULL,
  source TEXT NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  location TEXT,
  found_at BIGINT NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0,
  favorited_at BIGINT,
  seen INTEGER NOT NULL DEFAULT 0,
  contacts_status TEXT NOT NULL DEFAULT 'idle',
  contacts_error TEXT,
  UNIQUE(search_id, url)
);
CREATE INDEX IF NOT EXISTS idx_jobs_user ON jobs(user_id, found_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_search ON jobs(search_id, found_at DESC);

-- buscas antigas só com Google passam a usar também os leitores diretos de LinkedIn e Gupy
UPDATE searches SET sources='["linkedin","gupy","web"]' WHERE sources='["web"]';

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contacts_note TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contacts_at BIGINT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS notified_at BIGINT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS filtered INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS filtered_reason TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS filter_keep INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS stage TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS stage_pos INTEGER NOT NULL DEFAULT 0;
UPDATE jobs SET stage='todo' WHERE favorite=1 AND stage IS NULL;

CREATE TABLE IF NOT EXISTS search_members (
  id TEXT PRIMARY KEY,
  search_id TEXT NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  user_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  invited_by TEXT NOT NULL,
  inviter_name TEXT,
  member_name TEXT,
  token TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  accepted_at BIGINT,
  UNIQUE(search_id, email)
);
CREATE INDEX IF NOT EXISTS idx_members_email ON search_members(email);
CREATE INDEX IF NOT EXISTS idx_members_user ON search_members(user_id);

-- e-mail das vagas novas, por convidado (cada um liga/desliga o seu)
ALTER TABLE search_members ADD COLUMN IF NOT EXISTS notify_mode TEXT NOT NULL DEFAULT 'run';
ALTER TABLE search_members ADD COLUMN IF NOT EXISTS notify_since BIGINT;
ALTER TABLE search_members ADD COLUMN IF NOT EXISTS notify_last_at BIGINT;
-- nível de acesso do convidado: viewer (vê), editor (edita a busca), admin (também gerencia pessoas)
ALTER TABLE search_members ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'viewer';
ALTER TABLE search_members ADD COLUMN IF NOT EXISTS last_sent_at BIGINT;
UPDATE search_members SET notify_since = (extract(epoch from now()) * 1000)::bigint WHERE notify_since IS NULL AND status = 'accepted';

-- vagas já avisadas a cada convidado (o dono usa jobs.notified_at)
CREATE TABLE IF NOT EXISTS member_notified (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES search_members(id) ON DELETE CASCADE,
  at BIGINT NOT NULL,
  PRIMARY KEY (job_id, member_id)
);

-- estado PESSOAL de cada vaga (favorito, etapa do kanban, visto): cada pessoa tem o seu
CREATE TABLE IF NOT EXISTS job_user (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0,
  favorited_at BIGINT,
  seen INTEGER NOT NULL DEFAULT 0,
  stage TEXT,
  stage_pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (job_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_job_user_user ON job_user(user_id);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  headline TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'peer',
  score INTEGER NOT NULL DEFAULT 0,
  found_at BIGINT NOT NULL,
  UNIQUE(job_id, url)
);

ALTER TABLE searches ADD COLUMN IF NOT EXISTS locked_at BIGINT;
ALTER TABLE searches ADD COLUMN IF NOT EXISTS query_spec TEXT;
ALTER TABLE searches ADD COLUMN IF NOT EXISTS notify_mode TEXT NOT NULL DEFAULT 'off';
ALTER TABLE searches ADD COLUMN IF NOT EXISTS notify_email TEXT;
ALTER TABLE searches ADD COLUMN IF NOT EXISTS notify_since BIGINT;
ALTER TABLE searches ADD COLUMN IF NOT EXISTS notify_last_at BIGINT;

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id BIGSERIAL PRIMARY KEY,
  search_id TEXT NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  started_at BIGINT NOT NULL,
  finished_at BIGINT,
  new_count INTEGER NOT NULL DEFAULT 0,
  total_count INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
ALTER TABLE runs ADD COLUMN IF NOT EXISTS raw_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS note TEXT;
CREATE INDEX IF NOT EXISTS idx_runs_search ON runs(search_id, started_at DESC);

-- módulo Currículo: o TEXTO do currículo (nunca o arquivo), guardado por escolha da pessoa; apagar remove tudo
CREATE TABLE IF NOT EXISTS resumes (
  user_id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  analysis TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  analyzed_at BIGINT NOT NULL
);
ALTER TABLE resumes ADD COLUMN IF NOT EXISTS auto_fit INTEGER NOT NULL DEFAULT 1;

-- compatibilidade currículo x vaga e carta de apresentação, por pessoa
CREATE TABLE IF NOT EXISTS job_fit (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  score INTEGER,
  fit TEXT,
  letter TEXT,
  resume_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (job_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_job_fit_user ON job_fit(user_id, score DESC);

-- vários currículos por pessoa, cada um com nome e cargo-alvo; um é o principal (resumes/job_fit acima são legado, migrados abaixo)
CREATE TABLE IF NOT EXISTS cvs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  target_role TEXT NOT NULL DEFAULT '',
  is_primary INTEGER NOT NULL DEFAULT 0,
  file_name TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  analysis TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  analyzed_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cvs_user ON cvs(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cvs_primary ON cvs(user_id) WHERE is_primary = 1;

-- compatibilidade e carta por vaga, pessoa e CURRÍCULO
CREATE TABLE IF NOT EXISTS job_fits (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  cv_id TEXT NOT NULL REFERENCES cvs(id) ON DELETE CASCADE,
  score INTEGER,
  fit TEXT,
  letter TEXT,
  resume_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (job_id, user_id, cv_id)
);
CREATE INDEX IF NOT EXISTS idx_job_fits_user ON job_fits(user_id, cv_id);

-- qual currículo cada pessoa usa em cada busca (sem linha = o principal)
CREATE TABLE IF NOT EXISTS search_cv (
  search_id TEXT NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  cv_id TEXT NOT NULL REFERENCES cvs(id) ON DELETE CASCADE,
  PRIMARY KEY (search_id, user_id)
);

-- perfil do LinkedIn da pessoa (texto do PDF exportado ou colado) e a análise
CREATE TABLE IF NOT EXISTS linkedin_profiles (
  user_id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  target_role TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  analysis TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  analyzed_at BIGINT NOT NULL
);

-- análises de IA em segundo plano (currículo, LinkedIn, adaptar): a tela pode fechar que o servidor termina
CREATE TABLE IF NOT EXISTS ai_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  ref_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  result_id TEXT,
  note TEXT,
  error TEXT,
  seen INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  finished_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_ai_jobs_user ON ai_jobs(user_id, created_at DESC);

-- conversa com a Nina (assistente): uma por pessoa, só o que aparece na tela (texto, cartões de vaga, atalhos)
CREATE TABLE IF NOT EXISTS assistant_threads (
  user_id TEXT PRIMARY KEY,
  items TEXT NOT NULL DEFAULT '[]',
  updated_at BIGINT NOT NULL
);

-- novidades da plataforma: rascunho -> publicado (slider no painel) -> e-mail para todos
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  slides TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  published_at BIGINT,
  email_status TEXT NOT NULL DEFAULT 'idle',
  email_total INTEGER NOT NULL DEFAULT 0,
  email_sent INTEGER NOT NULL DEFAULT 0,
  email_failed INTEGER NOT NULL DEFAULT 0,
  emailed_at BIGINT
);

-- preferências da pessoa
CREATE TABLE IF NOT EXISTS user_prefs (
  user_id TEXT PRIMARY KEY,
  auto_fit INTEGER NOT NULL DEFAULT 1
);
ALTER TABLE user_prefs ADD COLUMN IF NOT EXISTS news_email INTEGER NOT NULL DEFAULT 1;

-- empresas classificadas por IA (modelo de negócio, setor, porte), para os segmentos das buscas; uma vez por empresa
CREATE TABLE IF NOT EXISTS companies (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  model TEXT,
  industry TEXT,
  size TEXT,
  classified_at BIGINT NOT NULL
);

-- consumo de IA por dia, recurso e modelo (painel /admin)
CREATE TABLE IF NOT EXISTS ai_usage (
  day TEXT NOT NULL,
  feature TEXT NOT NULL,
  model TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, feature, model)
);
`;

const g = globalThis as unknown as { __vagasPool?: Pool; __vagasReady?: Promise<void>; __vagasSchema?: string };

function pool(): Pool {
  if (!g.__vagasPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL não definida (ex.: postgres://user:pass@host:5432/db)");
    g.__vagasPool = new Pool({
      connectionString: url,
      max: 10,
      ssl: process.env.DATABASE_SSL === "1" ? { rejectUnauthorized: false } : undefined,
    });
  }
  return g.__vagasPool;
}

async function ready() {
  // Se o schema mudou (hot reload em dev), roda as migrações de novo.
  if (g.__vagasSchema !== SCHEMA) { g.__vagasSchema = SCHEMA; g.__vagasReady = undefined; }
  if (!g.__vagasReady) {
    g.__vagasReady = (async () => {
      const p = pool();
      await p.query(SCHEMA);
      // Migração única: favorito/etapa/visto saem da vaga e passam a ser por pessoa (o dono herda o que já tinha).
      if (!(await p.query("SELECT 1 FROM kv WHERE key='migrated_job_user'")).rowCount) {
        await p.query(`INSERT INTO job_user (job_id,user_id,favorite,favorited_at,seen,stage,stage_pos)
          SELECT id,user_id,favorite,favorited_at,seen,stage,stage_pos FROM jobs WHERE favorite=1 OR seen=1 OR stage IS NOT NULL
          ON CONFLICT DO NOTHING`);
        await p.query("INSERT INTO kv (key,value,updated_at) VALUES ('migrated_job_user','1',$1) ON CONFLICT (key) DO NOTHING", [Date.now()]);
      }
      // Migração única: o currículo único de cada pessoa vira o principal da lista de currículos, com as notas e cartas.
      if (!(await p.query("SELECT 1 FROM kv WHERE key='migrated_cvs'")).rowCount) {
        await p.query(`INSERT INTO cvs (id,user_id,name,target_role,is_primary,file_name,text,analysis,created_at,updated_at,analyzed_at)
          SELECT 'cv-'||md5(user_id), user_id, COALESCE(NULLIF(analysis::json->>'role',''),'Meu currículo'), '', 1, file_name, text, analysis, created_at, updated_at, analyzed_at FROM resumes
          ON CONFLICT DO NOTHING`);
        await p.query(`INSERT INTO job_fits (job_id,user_id,cv_id,score,fit,letter,resume_at,updated_at)
          SELECT f.job_id, f.user_id, 'cv-'||md5(f.user_id), f.score, f.fit, f.letter, f.resume_at, f.updated_at FROM job_fit f
          WHERE EXISTS (SELECT 1 FROM cvs c WHERE c.id = 'cv-'||md5(f.user_id)) ON CONFLICT DO NOTHING`);
        await p.query("INSERT INTO user_prefs (user_id, auto_fit) SELECT user_id, auto_fit FROM resumes ON CONFLICT DO NOTHING");
        await p.query("INSERT INTO kv (key,value,updated_at) VALUES ('migrated_cvs','1',$1) ON CONFLICT (key) DO NOTHING", [Date.now()]);
      }
      // Travas de busca expiram sozinhas (STALE_LOCK_MS); só os contatos "pendentes" órfãos precisam de reset.
      await p.query("UPDATE jobs SET contacts_status='error', contacts_error='Interrompido' WHERE contacts_status='pending'");
    })().catch((e) => {
      g.__vagasReady = undefined;
      throw e;
    });
  }
  return g.__vagasReady;
}

type P = string | number | null;

// Aceita "?" como placeholder e converte para $1, $2...
const sql = (q: string) => { let i = 0; return q.replace(/\?/g, () => `$${++i}`); };

async function all<T>(q: string, ...p: P[]) {
  await ready();
  return (await pool().query(sql(q), p)).rows as T[];
}
async function get<T>(q: string, ...p: P[]) {
  return (await all<T>(q, ...p))[0] ?? null;
}
async function run(q: string, ...p: P[]) {
  await ready();
  return pool().query(sql(q), p);
}

/* ---------- searches ---------- */

/** Acesso a uma busca: é a dona, ou foi convidada e aceitou. Usa 2 parâmetros: (userId, userId). */
const ACCESS = `(s.user_id = ? OR EXISTS (SELECT 1 FROM search_members m WHERE m.search_id = s.id AND m.user_id = ? AND m.status = 'accepted'))`;

export const listSearches = (userId: string) =>
  all<Search>(
    `SELECT s.*, (s.user_id = ?) AS is_owner,
       (SELECT m.inviter_name FROM search_members m WHERE m.search_id = s.id AND m.user_id = ? AND m.status = 'accepted') AS owner_name,
       (SELECT m.notify_mode FROM search_members m WHERE m.search_id = s.id AND m.user_id = ? AND m.status = 'accepted') AS my_notify,
       CASE WHEN s.user_id = ? THEN 'owner' ELSE (SELECT m.role FROM search_members m WHERE m.search_id = s.id AND m.user_id = ? AND m.status = 'accepted') END AS my_role,
       (SELECT COUNT(*) FROM search_members m WHERE m.search_id = s.id AND m.status = 'accepted') AS shared_count,
       (SELECT COUNT(*) FROM jobs j WHERE j.search_id = s.id AND j.filtered = 0) AS total,
       (SELECT COUNT(*) FROM jobs j LEFT JOIN job_user u ON u.job_id = j.id AND u.user_id = ? WHERE j.search_id = s.id AND j.filtered = 0 AND COALESCE(u.seen, 0) = 0) AS unseen,
       (SELECT COUNT(*) FROM jobs j JOIN job_user u ON u.job_id = j.id AND u.user_id = ? WHERE j.search_id = s.id AND j.filtered = 0 AND u.favorite = 1) AS favs
     FROM searches s WHERE ${ACCESS} ORDER BY (s.user_id = ?) DESC, s.created_at ASC`,
    userId, userId, userId, userId, userId, userId, userId, userId, userId, userId,
  );

export const getSearch = (userId: string, id: string) =>
  get<Search>("SELECT * FROM searches WHERE id = ? AND user_id = ?", id, userId);

export const getSearchById = (id: string) => get<Search>("SELECT * FROM searches WHERE id = ?", id);

export async function insertSearch(s: Omit<Search, "last_run_at" | "last_status" | "last_error" | "created_at" | "next_run_at" | "notify_since" | "notify_last_at">) {
  const now = Date.now();
  await run(
    `INSERT INTO searches (id,user_id,name,query,query_spec,location,sources,recency,freq_minutes,active,color,next_run_at,created_at,notify_mode,notify_email,notify_since)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    s.id, s.user_id, s.name, s.query, s.query_spec, s.location, s.sources, s.recency, s.freq_minutes, s.active, s.color, now, now,
    s.notify_mode, s.notify_email, s.notify_mode === "off" ? null : now,
  );
}

/** Quem chama já conferiu a permissão (roleFor + canEdit). */
export async function updateSearch(id: string, s: Pick<Search, "name" | "query" | "query_spec" | "location" | "sources" | "recency" | "freq_minutes">) {
  const cur = await getSearchById(id);
  if (!cur) return;
  const next = cur.active ? (cur.last_run_at ?? Date.now()) + s.freq_minutes * 60000 : cur.next_run_at;
  await run(
    "UPDATE searches SET name=?, query=?, query_spec=?, location=?, sources=?, recency=?, freq_minutes=?, next_run_at=? WHERE id=?",
    s.name, s.query, s.query_spec, s.location, s.sources, s.recency, s.freq_minutes, next, id,
  );
}

/** Quem chama já conferiu a permissão (roleFor + canEdit). */
export const setSearchActive = (id: string, active: boolean) =>
  active
    ? run("UPDATE searches SET active=1, next_run_at=? WHERE id=?", Date.now(), id)
    : run("UPDATE searches SET active=0 WHERE id=?", id);

/** Busca + o nível de acesso de quem pede (dona, ou convidado que aceitou). null = sem acesso. */
export async function roleFor(userId: string, searchId: string): Promise<{ search: Search; role: Role; member: Member | null } | null> {
  const search = await getSearchById(searchId);
  if (!search) return null;
  if (search.user_id === userId) return { search, role: "owner", member: null };
  const member = await get<Member>("SELECT * FROM search_members WHERE search_id = ? AND user_id = ? AND status = 'accepted'", searchId, userId);
  return member ? { search, role: isMemberRole(member.role) ? member.role : "viewer", member } : null;
}

export const deleteSearch = (userId: string, id: string) =>
  run("DELETE FROM searches WHERE id=? AND user_id=?", id, userId);

export const STALE_LOCK_MS = 15 * 60_000;

export const dueSearches = (now: number) =>
  all<Search>(
    `SELECT * FROM searches WHERE active=1 AND next_run_at IS NOT NULL AND next_run_at <= ?
       AND (last_status != 'running' OR locked_at IS NULL OR locked_at < ?)`,
    now, now - STALE_LOCK_MS,
  );

/** Trava atômica no banco: só uma instância ganha. Trava velha (processo morreu) é reassumida. */
export async function claimSearch(id: string) {
  const now = Date.now();
  const r = await run(
    `UPDATE searches SET last_status='running', locked_at=?, last_error=NULL
     WHERE id=? AND (last_status != 'running' OR locked_at IS NULL OR locked_at < ?)`,
    now, id, now - STALE_LOCK_MS,
  );
  return (r.rowCount ?? 0) > 0;
}

/** Em caso de erro tenta de novo logo (no máx. 30 min); em caso de sucesso espera a frequência escolhida. */
export function markRunEnd(id: string, error: string | null, freqMinutes: number, retrySoon = false) {
  const now = Date.now();
  const wait = error || retrySoon ? Math.min(freqMinutes, 30) : freqMinutes;
  return run(
    "UPDATE searches SET last_status=?, last_error=?, last_run_at=?, next_run_at=?, locked_at=NULL WHERE id=?",
    error ? "error" : "ok", error, now, now + wait * 60000, id,
  );
}

export type RunRow = { id: number; started_at: number; finished_at: number | null; new_count: number; total_count: number; raw_count: number; note: string | null; error: string | null };
export const listRuns = (searchId: string, limit = 8) =>
  all<RunRow>("SELECT id, started_at, finished_at, new_count, total_count, raw_count, note, error FROM runs WHERE search_id=? ORDER BY started_at DESC LIMIT " + Number(limit), searchId);

/* ---------- sinal de vida ---------- */

export const setKv = (key: string, value: string) =>
  run("INSERT INTO kv (key,value,updated_at) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=EXCLUDED.updated_at", key, value, Date.now());
/** Limite por usuário numa janela de tempo (contador no kv). Lança erro quando passa de `max`. */
export async function rateLimit(name: string, userId: string, max: number, windowMs: number, msg: string, amount = 1) {
  const key = `rl:${name}:${userId}:${Math.floor(Date.now() / windowMs)}`;
  const r = await get<{ n: number }>(
    `INSERT INTO kv (key,value,updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value=(kv.value::int+?)::text, updated_at=EXCLUDED.updated_at RETURNING value::int AS n`,
    key, String(amount), Date.now(), amount,
  );
  if ((r?.n ?? amount) > max) {
    // devolve o que não coube, para a conta não ficar inflada por uma tentativa recusada
    await run("UPDATE kv SET value=(value::int-?)::text WHERE key=?", amount, key);
    throw new Error(msg);
  }
}

/** Quanto de um limite (rateLimit) já foi usado na janela atual. */
export async function rateUsage(name: string, userId: string, windowMs: number) {
  const r = await get<{ value: string }>("SELECT value FROM kv WHERE key=?", `rl:${name}:${userId}:${Math.floor(Date.now() / windowMs)}`);
  return Number(r?.value ?? 0);
}

export const getKv = (key: string) => get<{ value: string; updated_at: number }>("SELECT value, updated_at FROM kv WHERE key=?", key);

export const logRun = (searchId: string, startedAt: number, newCount: number, total: number, error: string | null, raw = 0, note: string | null = null) =>
  run("INSERT INTO runs (search_id,started_at,finished_at,new_count,total_count,raw_count,note,error) VALUES (?,?,?,?,?,?,?,?)",
    searchId, startedAt, Date.now(), newCount, total, raw, note, error);

/* ---------- e-mail (resumo das vagas novas) ---------- */

export type DigestJob = Pick<Job, "id" | "title" | "company" | "location" | "source" | "url" | "found_at">;

/** Liga/desliga o resumo. Ao ligar, só vagas encontradas daqui para frente entram (sem despejar o histórico). */
export async function setNotify(userId: string, id: string, mode: Search["notify_mode"], email: string | null) {
  const cur = await getSearch(userId, id);
  if (!cur) return;
  const since = mode === "off" ? cur.notify_since : cur.notify_mode === "off" ? Date.now() : cur.notify_since;
  await run("UPDATE searches SET notify_mode=?, notify_email=?, notify_since=? WHERE id=? AND user_id=?", mode, mode === "off" ? cur.notify_email : email, since, id, userId);
}

export const disableNotify = (id: string) => run("UPDATE searches SET notify_mode='off' WHERE id=?", id);

/** Reserva (atômico) as vagas ainda não avisadas: duas execuções nunca mandam a mesma vaga duas vezes. */
export async function claimUnnotified(searchId: string, since: number, limit = 200) {
  await ready();
  const r = await pool().query(
    `UPDATE jobs SET notified_at=$1 WHERE id IN (
       SELECT id FROM jobs WHERE search_id=$2 AND notified_at IS NULL AND filtered=0 AND found_at >= $3 ORDER BY found_at DESC LIMIT $4
     ) RETURNING id, title, company, location, source, url, found_at`,
    [Date.now(), searchId, since, limit],
  );
  return (r.rows as DigestJob[]).sort((a, b) => b.found_at - a.found_at);
}

export const unclaimJobs = async (ids: string[]) => {
  if (ids.length) await run(`UPDATE jobs SET notified_at=NULL WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids);
};

export const dueDigests = (boundary: number) =>
  all<Search>("SELECT * FROM searches WHERE notify_mode='daily' AND notify_email IS NOT NULL AND (notify_last_at IS NULL OR notify_last_at < ?)", boundary);

export const touchNotifyLast = (id: string) => run("UPDATE searches SET notify_last_at=? WHERE id=?", Date.now(), id);

export const countUnnotified = async (searchId: string, since: number) =>
  (await get<{ n: number }>("SELECT COUNT(*) AS n FROM jobs WHERE search_id=? AND notified_at IS NULL AND found_at >= ?", searchId, since))?.n ?? 0;

/* ---------- jobs ---------- */

export type JobFilter = "all" | "new" | "fav" | "board" | "filtered";

// mesma normalização de companyKey() em lib/segments.ts
const COMPANY_KEY_SQL = "lower(regexp_replace(trim(j.company), '\\s+', ' ', 'g'))";
const PENDING_MS = 4 * 60_000; // busca de contatos 'pendente' há mais que isso é considerada travada
const JOB_COLS = `j.*, (j.contacts_status = 'pending' AND COALESCE(j.contacts_at, 0) < ${Date.now() - PENDING_MS}) AS contacts_stale, s.name AS search_name, s.color AS search_color, (s.user_id = ?) AS is_owner,
       COALESCE(u.favorite, 0) AS favorite, u.favorited_at AS favorited_at, COALESCE(u.seen, 0) AS seen, u.stage AS stage, COALESCE(u.stage_pos, 0) AS stage_pos,
       f.score AS fit_score, f.resume_at AS fit_resume_at, ec.id AS cv_id, COALESCE(NULLIF(ec.target_role, ''), ec.name) AS cv_name, ec.updated_at AS cv_updated_at, co.model AS co_model, co.industry AS co_industry, co.size AS co_size`;
const JOB_FROM = `FROM jobs j JOIN searches s ON s.id = j.search_id LEFT JOIN job_user u ON u.job_id = j.id AND u.user_id = ? 
  LEFT JOIN search_cv sc ON sc.search_id = j.search_id AND sc.user_id = ?
  LEFT JOIN cvs pc ON pc.user_id = ? AND pc.is_primary = 1
  LEFT JOIN cvs ec ON ec.id = COALESCE(sc.cv_id, pc.id)
  LEFT JOIN job_fits f ON f.job_id = j.id AND f.user_id = ? AND f.cv_id = ec.id
  LEFT JOIN companies co ON co.key = ${COMPANY_KEY_SQL}`;

export type FitFilter = "top" | "good" | "none";

export function listJobs(userId: string, opts: { searchId?: string | null; filter: JobFilter; limit?: number; sort?: "recent" | "fit"; fit?: FitFilter | null }) {
  const where = [ACCESS];
  const params: P[] = [userId, userId, userId, userId, userId, userId, userId]; // is_owner, join u, sc, pc, f, acesso(2)
  if (opts.searchId) { where.push("j.search_id = ?"); params.push(opts.searchId); }
  where.push(opts.filter === "filtered" ? "j.filtered = 1" : "j.filtered = 0");
  if (opts.filter === "new") where.push("COALESCE(u.seen, 0) = 0");
  if (opts.filter === "fav") where.push("u.favorite = 1");
  if (opts.filter === "board") where.push("u.stage IS NOT NULL");
  // compatibilidade com o currículo
  if (opts.fit === "top") where.push("f.score >= 85");
  if (opts.fit === "good") where.push("f.score >= 70");
  if (opts.fit === "none") where.push("f.score IS NULL");
  const order = opts.filter === "board" ? "u.stage_pos ASC, u.favorited_at DESC"
    : opts.sort === "fit" ? "f.score DESC NULLS LAST, j.found_at DESC, j.id DESC"
    : opts.filter === "fav" ? "u.favorited_at DESC" : "j.found_at DESC, j.id DESC";
  return all<Job>(`SELECT ${JOB_COLS} ${JOB_FROM} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ${Number(opts.limit ?? 120)}`, ...params);
}

/** Quantas vagas de cada busca estão no quadro (kanban) desta pessoa. */
export async function boardCounts(userId: string) {
  const rows = await all<{ id: string; n: number }>(
    `SELECT j.search_id AS id, COUNT(*) AS n FROM jobs j JOIN searches s ON s.id = j.search_id
     JOIN job_user u ON u.job_id = j.id AND u.user_id = ?
     WHERE u.stage IS NOT NULL AND j.filtered = 0 AND ${ACCESS} GROUP BY j.search_id`,
    userId, userId, userId,
  );
  return Object.fromEntries(rows.map((r) => [r.id, Number(r.n)])) as Record<string, number>;
}

export async function jobCounts(userId: string) {
  return (await get<{ total: number; unseen: number; favs: number }>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN COALESCE(u.seen, 0) = 0 THEN 1 ELSE 0 END), 0) AS unseen,
            COALESCE(SUM(CASE WHEN COALESCE(u.favorite, 0) = 1 THEN 1 ELSE 0 END), 0) AS favs
     FROM jobs j JOIN searches s ON s.id = j.search_id LEFT JOIN job_user u ON u.job_id = j.id AND u.user_id = ?
     WHERE j.filtered = 0 AND ${ACCESS}`,
    userId, userId, userId,
  ))!;
}

export const getJob = (userId: string, id: string) =>
  get<Job>(`SELECT ${JOB_COLS} ${JOB_FROM} WHERE j.id = ? AND ${ACCESS}`, userId, userId, userId, userId, userId, id, userId, userId); // is_owner, join u, sc, pc, f, id, acesso(2)

export const getJobById = (id: string) => get<Job>("SELECT * FROM jobs WHERE id=?", id);

export async function insertJob(j: Pick<Job, "id" | "user_id" | "search_id" | "title" | "company" | "url" | "source" | "snippet" | "location"> & { description?: string | null; filtered_reason?: string | null }) {
  const url = safeUrl(j.url);
  if (!url) return false; // só http(s)
  j = { ...j, url };
  const r = await run(
    `INSERT INTO jobs (id,user_id,search_id,title,company,url,source,snippet,location,found_at,description,filtered,filtered_reason)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (search_id, url) DO NOTHING`,
    j.id, j.user_id, j.search_id, j.title, j.company, j.url, j.source, j.snippet, j.location, Date.now(),
    j.description ?? null, j.filtered_reason ? 1 : 0, j.filtered_reason ?? null,
  );
  return (r.rowCount ?? 0) > 0;
}

/** Favoritar/desfavoritar é pessoal. Quem chama já checou o acesso à vaga (getJob). */
export async function setFavorite(userId: string, id: string, fav: boolean) {
  if (!fav) {
    await run(
      `INSERT INTO job_user (job_id, user_id, favorite, seen) VALUES (?, ?, 0, 1)
       ON CONFLICT (job_id, user_id) DO UPDATE SET favorite = 0, favorited_at = NULL, stage = NULL, seen = 1`,
      id, userId,
    );
    return;
  }
  // favoritar = querer se candidatar: entra no fim da primeira coluna do kanban de quem favoritou
  await run(
    `INSERT INTO job_user (job_id, user_id, favorite, favorited_at, seen, stage, stage_pos)
     VALUES (?, ?, 1, ?, 1, 'todo', (SELECT COALESCE(MAX(stage_pos) + 1, 0) FROM job_user WHERE user_id = ? AND stage = 'todo'))
     ON CONFLICT (job_id, user_id) DO UPDATE SET favorite = 1, favorited_at = EXCLUDED.favorited_at, seen = 1,
       stage = COALESCE(job_user.stage, 'todo'),
       stage_pos = CASE WHEN job_user.stage IS NULL THEN EXCLUDED.stage_pos ELSE job_user.stage_pos END`,
    id, userId, Date.now(), userId,
  );
}

/** Move uma vaga para uma etapa do kanban DESTA pessoa, na posição `index`, renumerando a coluna destino. */
export async function moveJob(userId: string, id: string, stage: string, index: number) {
  await ready();
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const own = await c.query("SELECT 1 FROM job_user WHERE job_id=$1 AND user_id=$2 AND favorite=1", [id, userId]);
    if (!own.rowCount) throw new Error("Vaga não encontrada");
    const col = (await c.query("SELECT job_id FROM job_user WHERE user_id=$1 AND stage=$2 AND job_id<>$3 ORDER BY stage_pos ASC, favorited_at DESC", [userId, stage, id])).rows.map((r) => r.job_id as string);
    col.splice(Math.min(Math.max(index, 0), col.length), 0, id);
    for (let i = 0; i < col.length; i++) {
      await c.query("UPDATE job_user SET stage_pos=$1, stage=$2 WHERE job_id=$3 AND user_id=$4", [i, stage, col[i], userId]);
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/* ---------- descrição e filtradas ---------- */

export const setDescription = (id: string, text: string) => run("UPDATE jobs SET description=? WHERE id=?", text, id);

/** Vagas do LinkedIn ainda sem descrição lida (as mais novas primeiro), para checar regras "na descrição". */
export const jobsNeedingDescription = (searchId: string, limit: number) =>
  all<Pick<Job, "id" | "title" | "url">>(
    "SELECT id, title, url FROM jobs WHERE search_id=? AND source='linkedin' AND description IS NULL AND filter_keep=0 ORDER BY found_at DESC LIMIT " + Number(limit),
    searchId,
  );

export const markFiltered = (id: string, reason: string) => run("UPDATE jobs SET filtered=1, filtered_reason=? WHERE id=? AND filter_keep=0", reason, id);

/** "Manter na lista": só a dona da busca. Desfaz o filtro e impede que ele volte a barrar essa vaga. */
/** Quem chama já conferiu a permissão (roleFor + canEdit). */
export const keepJob = (id: string) =>
  run("UPDATE jobs SET filtered=0, filtered_reason=NULL, filter_keep=1 WHERE id=?", id);

export async function filteredCount(userId: string, searchId: string | null) {
  const r = await get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM jobs j JOIN searches s ON s.id = j.search_id WHERE j.filtered = 1 AND ${ACCESS}${searchId ? " AND j.search_id = ?" : ""}`,
    ...(searchId ? [userId, userId, searchId] : [userId, userId]),
  );
  return r?.n ?? 0;
}

export const jobsForCleanup = (searchId: string) =>
  all<Pick<Job, "id" | "title" | "url" | "snippet" | "source">>("SELECT id, title, url, snippet, source FROM jobs WHERE search_id=? AND NOT EXISTS (SELECT 1 FROM job_user u WHERE u.job_id = jobs.id AND u.favorite = 1)", searchId);
export const deleteJobs = async (ids: string[]) => {
  if (ids.length) await run(`DELETE FROM jobs WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids);
};

export const markSeen = (userId: string, id: string) =>
  run("INSERT INTO job_user (job_id, user_id, seen) VALUES (?, ?, 1) ON CONFLICT (job_id, user_id) DO UPDATE SET seen = 1", id, userId);

export const markAllSeen = (userId: string, searchId: string | null) =>
  run(
    `INSERT INTO job_user (job_id, user_id, seen)
     SELECT j.id, ?, 1 FROM jobs j JOIN searches s ON s.id = j.search_id WHERE ${ACCESS}${searchId ? " AND j.search_id = ?" : ""}
     ON CONFLICT (job_id, user_id) DO UPDATE SET seen = 1`,
    ...(searchId ? [userId, userId, userId, searchId] : [userId, userId, userId]),
  );

export const setContactsStatus = (id: string, status: Job["contacts_status"], error: string | null = null, note: string | null = null) =>
  run("UPDATE jobs SET contacts_status=?, contacts_error=?, contacts_note=? WHERE id=?", status, error, note, id);

/** Reserva a busca de contatos (idempotência): só quem muda o status para "pending" executa. */
export async function claimContacts(_userId: string, id: string, force = false) {
  // Contatos são públicos e valem para a vaga toda (quem tem acesso à vaga os vê); o acesso já foi checado.
  // Uma busca "pendente" travada (processo caiu, navegador não abriu) pode ser reassumida após PENDING_MS.
  const now = Date.now();
  const r = await run(
    `UPDATE jobs SET contacts_status='pending', contacts_error=NULL, contacts_at=?
     WHERE id=? AND (contacts_status != 'pending' OR COALESCE(contacts_at, 0) < ?) ${force ? "" : "AND contacts_status != 'done'"}`,
    now, id, now - PENDING_MS,
  );
  return (r.rowCount ?? 0) > 0;
}

/** Vaga (ainda favoritada por alguém) cuja busca de contatos foi barrada pelo Google, para tentar de novo quando a pausa acabar. */
export const blockedContactJob = () =>
  get<{ id: string }>(
    `SELECT j.id FROM jobs j WHERE j.contacts_status = 'error' AND j.contacts_error LIKE 'O Google bloqueou%' AND j.found_at > ?
       AND EXISTS (SELECT 1 FROM job_user u WHERE u.job_id = j.id AND u.favorite = 1)
     ORDER BY COALESCE(j.contacts_at, 0) ASC LIMIT 1`,
    Date.now() - 14 * 86_400_000,
  );

/* ---------- e-mail dos convidados ---------- */

export type MemberDue = Member & { search_name: string; search_color: string };

/** Convidados que aceitaram e querem e-mail neste modo ("run" = a cada rodada, "daily" = resumo diário). */
export const membersByMode = (searchId: string, mode: "run" | "daily") =>
  all<Member>("SELECT * FROM search_members WHERE search_id = ? AND status = 'accepted' AND notify_mode = ?", searchId, mode);

export const dueMemberDigests = (boundary: number) =>
  all<MemberDue>(
    `SELECT m.*, s.name AS search_name, s.color AS search_color FROM search_members m JOIN searches s ON s.id = m.search_id
     WHERE m.status = 'accepted' AND m.notify_mode = 'daily' AND (m.notify_last_at IS NULL OR m.notify_last_at < ?)`,
    boundary,
  );

/** Reserva (atômico) as vagas ainda não avisadas A ESTE convidado. */
export async function claimUnnotifiedForMember(memberId: string, searchId: string, since: number, limit = 200) {
  await ready();
  const r = await pool().query(
    `WITH ins AS (
       INSERT INTO member_notified (job_id, member_id, at)
       SELECT j.id, $1, $2 FROM jobs j
        WHERE j.search_id = $3 AND j.filtered = 0 AND j.found_at >= $4
          AND NOT EXISTS (SELECT 1 FROM member_notified n WHERE n.job_id = j.id AND n.member_id = $1)
        ORDER BY j.found_at DESC LIMIT $5
       ON CONFLICT DO NOTHING RETURNING job_id
     )
     SELECT j.id, j.title, j.company, j.location, j.source, j.url, j.found_at FROM jobs j JOIN ins ON ins.job_id = j.id ORDER BY j.found_at DESC`,
    [memberId, Date.now(), searchId, since, limit],
  );
  return r.rows as DigestJob[];
}

export const unclaimForMember = async (memberId: string, jobIds: string[]) => {
  if (jobIds.length) await run(`DELETE FROM member_notified WHERE member_id = ? AND job_id IN (${jobIds.map(() => "?").join(",")})`, memberId, ...jobIds);
};

export const touchMemberNotifyLast = (id: string) => run("UPDATE search_members SET notify_last_at = ? WHERE id = ?", Date.now(), id);
export const disableMemberNotify = (id: string) => run("UPDATE search_members SET notify_mode = 'off' WHERE id = ?", id);

/** O convidado escolhe o seu modo. Ao religar, só vagas daqui para frente (sem despejar o histórico). */
export const setMyNotify = (userId: string, searchId: string, mode: "off" | "run" | "daily") =>
  run(
    `UPDATE search_members SET notify_since = CASE WHEN notify_mode = 'off' AND ? <> 'off' THEN ? ELSE notify_since END, notify_mode = ?
     WHERE search_id = ? AND user_id = ? AND status = 'accepted'`,
    mode, Date.now(), mode, searchId, userId,
  );

/* ---------- compartilhamento ---------- */

export type Member = {
  id: string; search_id: string; email: string; user_id: string | null; status: "pending" | "accepted";
  inviter_name: string | null; member_name: string | null; token: string; created_at: number; accepted_at: number | null;
  notify_mode: "off" | "run" | "daily"; notify_since: number | null; notify_last_at: number | null;
  role: MemberRole; last_sent_at: number | null;
};
export type PendingInvite = Member & { search_name: string; search_color: string };

/** Quem chama já conferiu a permissão (roleFor + canManage). */
export const listMembers = (searchId: string) =>
  all<Member>("SELECT * FROM search_members WHERE search_id = ? ORDER BY created_at ASC", searchId);

export const getMember = (memberId: string) => get<Member>("SELECT * FROM search_members WHERE id = ?", memberId);

export const setMemberRole = (memberId: string, role: MemberRole) =>
  run("UPDATE search_members SET role = ? WHERE id = ?", role, memberId);

export const markInviteSent = (memberId: string) =>
  run("UPDATE search_members SET last_sent_at = ? WHERE id = ?", Date.now(), memberId);

/**
 * Convida um e-mail para a busca (quem chama já conferiu canManage). `ownerName` é o nome de quem criou a busca:
 * é ele que o convidado vê como "de Fulano", mesmo quando quem convidou foi um gestor.
 * Reconvidar um pendente devolve o mesmo convite.
 */
export async function inviteMember(invitedBy: string, searchId: string, email: string, ownerName: string | null, role: MemberRole) {
  const e = email.trim().toLowerCase();
  const cur = await get<Member>("SELECT * FROM search_members WHERE search_id = ? AND email = ?", searchId, e);
  if (cur?.status === "accepted") throw new Error("Essa pessoa já tem acesso a esta busca.");
  if (cur) {
    if (cur.role !== role) await setMemberRole(cur.id, role);
    return { member: { ...cur, role }, created: false };
  }
  const member: Member = {
    id: randomUUID(), search_id: searchId, email: e, user_id: null, status: "pending",
    inviter_name: ownerName, member_name: null, token: randomBytes(18).toString("base64url"), created_at: Date.now(), accepted_at: null,
    notify_mode: "run", notify_since: null, notify_last_at: null, role, last_sent_at: null,
  };
  await run(
    "INSERT INTO search_members (id, search_id, email, status, invited_by, inviter_name, token, created_at, role) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)",
    member.id, searchId, e, invitedBy, ownerName, member.token, member.created_at, role,
  );
  return { member, created: true };
}

/** Quem chama já conferiu a permissão (canManageMember). */
export const removeMember = (memberId: string) => run("DELETE FROM search_members WHERE id = ?", memberId);

export const leaveSearch = (userId: string, searchId: string) =>
  run("DELETE FROM search_members WHERE search_id = ? AND user_id = ?", searchId, userId);

export async function pendingInvitesFor(emails: string[]) {
  if (!emails.length) return [] as PendingInvite[];
  await ready();
  const r = await pool().query(
    `SELECT m.*, s.name AS search_name, s.color AS search_color FROM search_members m JOIN searches s ON s.id = m.search_id
     WHERE m.status = 'pending' AND m.email = ANY($1) ORDER BY m.created_at DESC`,
    [emails],
  );
  return r.rows as PendingInvite[];
}

export const inviteByToken = (token: string) =>
  get<PendingInvite>(
    `SELECT m.*, s.name AS search_name, s.color AS search_color FROM search_members m JOIN searches s ON s.id = m.search_id WHERE m.token = ?`,
    token,
  );

/** Aceita um convite pendente — só vale se o e-mail do convite for um dos e-mails verificados de quem aceita. */
export async function acceptInvite(userId: string, emails: string[], by: { id?: string; token?: string }, name: string | null) {
  await ready();
  const r = await pool().query(
    `UPDATE search_members SET status = 'accepted', user_id = $1, member_name = $2, accepted_at = $3, notify_since = $3
     WHERE status = 'pending' AND email = ANY($4) AND ${by.id ? "id = $5" : "token = $5"} RETURNING search_id`,
    [userId, name, Date.now(), emails, by.id ?? by.token],
  );
  return r.rows[0]?.search_id as string | undefined;
}

export async function declineInvite(emails: string[], memberId: string) {
  await ready();
  await pool().query("DELETE FROM search_members WHERE id = $1 AND status = 'pending' AND email = ANY($2)", [memberId, emails]);
}

/* ---------- contacts ---------- */

export const listContacts = (jobId: string) =>
  all<Contact>(
    `SELECT * FROM contacts WHERE job_id=? ORDER BY CASE role WHEN 'recruiter' THEN 0 WHEN 'leader' THEN 1 ELSE 2 END, score DESC`,
    jobId,
  );

export const clearContacts = (jobId: string) => run("DELETE FROM contacts WHERE job_id=?", jobId);

export const insertContact = (c: Omit<Contact, "found_at">) =>
  !safeUrl(c.url) ? Promise.resolve(null) : run(
    `INSERT INTO contacts (id,job_id,user_id,name,headline,url,snippet,role,score,found_at) VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (job_id, url) DO NOTHING`,
    c.id, c.job_id, c.user_id, c.name, c.headline, c.url, c.snippet, c.role, c.score, Date.now(),
  );

/* ---------- onboarding (guias já vistos, por pessoa) ---------- */

export async function getSeenGuides(userId: string): Promise<string[]> {
  const r = await getKv(`onb:${userId}`);
  try { const v = JSON.parse(r?.value ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}

export async function addSeenGuide(userId: string, id: string) {
  const seen = new Set(await getSeenGuides(userId));
  if (seen.has(id)) return;
  seen.add(id);
  await setKv(`onb:${userId}`, JSON.stringify([...seen]));
}

export const resetSeenGuides = (userId: string) => setKv(`onb:${userId}`, "[]");

/* ---------- currículos (vários por pessoa) ---------- */

export const MAX_CVS = 5;

type CvRow = Omit<Resume, "analysis"> & { analysis: string };
const toCv = (r: CvRow | null): Resume | null => (r ? { ...r, is_primary: Number(r.is_primary), analysis: JSON.parse(r.analysis) as ResumeAnalysis } : null);

export const listCvs = async (userId: string) =>
  (await all<CvRow>("SELECT * FROM cvs WHERE user_id = ? ORDER BY is_primary DESC, created_at ASC", userId)).map((r) => toCv(r)!);

/** Um currículo da pessoa (confere que é dela). */
export const getCv = async (userId: string, cvId: string) => toCv(await get<CvRow>("SELECT * FROM cvs WHERE id = ? AND user_id = ?", cvId, userId));

export const getPrimaryCv = async (userId: string) => toCv(await get<CvRow>("SELECT * FROM cvs WHERE user_id = ? AND is_primary = 1", userId));

/** O currículo que a pessoa usa numa busca: o escolhido para ela, senão o principal. */
export async function effectiveCv(userId: string, searchId: string) {
  return toCv(await get<CvRow>(
    `SELECT c.* FROM cvs c WHERE c.id = COALESCE((SELECT cv_id FROM search_cv WHERE search_id = ? AND user_id = ?), (SELECT id FROM cvs WHERE user_id = ? AND is_primary = 1))`,
    searchId, userId, userId,
  ));
}

export const countCvs = async (userId: string) => Number((await get<{ n: number }>("SELECT COUNT(*)::int AS n FROM cvs WHERE user_id = ?", userId))?.n ?? 0);

/** Cria um currículo; o primeiro da pessoa já nasce principal. */
export async function createCv(userId: string, c: { name: string; target_role: string; file_name: string; text: string; analysis: ResumeAnalysis }) {
  const id = uuid();
  const now = Date.now();
  const first = (await countCvs(userId)) === 0;
  await run(
    "INSERT INTO cvs (id,user_id,name,target_role,is_primary,file_name,text,analysis,created_at,updated_at,analyzed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    id, userId, c.name, c.target_role, first ? 1 : 0, c.file_name, c.text, JSON.stringify(c.analysis), now, now, now,
  );
  return id;
}

/** Nova análise de um currículo existente (arquivo novo ou reanálise do texto atual). */
export async function saveCvAnalysis(cvId: string, fileName: string, text: string, analysis: ResumeAnalysis) {
  const now = Date.now();
  await run("UPDATE cvs SET file_name = ?, text = ?, analysis = ?, updated_at = ?, analyzed_at = ? WHERE id = ?", fileName, text, JSON.stringify(analysis), now, now, cvId);
}

/** Texto e sugestões editados (aceitar/ignorar/refinar sugestão, edição manual). Não muda a nota: ela é da última análise. */
export const updateCvText = (cvId: string, text: string, analysis: ResumeAnalysis) =>
  run("UPDATE cvs SET text = ?, analysis = ?, updated_at = ? WHERE id = ?", text, JSON.stringify(analysis), Date.now(), cvId);

/** Só sugestões (ignorar, conversa do refinar): não mexe no texto nem invalida as notas. */
export const updateCvAnalysis = (cvId: string, analysis: ResumeAnalysis) =>
  run("UPDATE cvs SET analysis = ? WHERE id = ?", JSON.stringify(analysis), cvId);

export const updateCvMeta = (userId: string, cvId: string, name: string, target: string) =>
  run("UPDATE cvs SET name = ?, target_role = ? WHERE id = ? AND user_id = ?", name, target, cvId, userId);

export async function setPrimaryCv(userId: string, cvId: string) {
  await ready();
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    await c.query("UPDATE cvs SET is_primary = 0 WHERE user_id = $1 AND is_primary = 1", [userId]);
    await c.query("UPDATE cvs SET is_primary = 1 WHERE id = $1 AND user_id = $2", [cvId, userId]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/** Apaga um currículo (com as notas e cartas feitas com ele). Se era o principal, o mais recente assume. */
export async function deleteCv(userId: string, cvId: string) {
  const cv = await getCv(userId, cvId);
  if (!cv) return;
  await run("DELETE FROM cvs WHERE id = ? AND user_id = ?", cvId, userId);
  if (cv.is_primary) {
    const next = await get<{ id: string }>("SELECT id FROM cvs WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1", userId);
    if (next) await run("UPDATE cvs SET is_primary = 1 WHERE id = ?", next.id);
  }
}

/** Escolhe o currículo da pessoa para uma busca (null = volta a usar o principal). Quem chama confere acesso à busca e dono do CV. */
export const setSearchCv = (userId: string, searchId: string, cvId: string | null) =>
  cvId
    ? run("INSERT INTO search_cv (search_id, user_id, cv_id) VALUES (?, ?, ?) ON CONFLICT (search_id, user_id) DO UPDATE SET cv_id = EXCLUDED.cv_id", searchId, userId, cvId)
    : run("DELETE FROM search_cv WHERE search_id = ? AND user_id = ?", searchId, userId);

/** Currículo escolhido explicitamente por busca (para os seletores). */
export async function searchCvMap(userId: string) {
  const rows = await all<{ search_id: string; cv_id: string }>("SELECT search_id, cv_id FROM search_cv WHERE user_id = ?", userId);
  return Object.fromEntries(rows.map((r) => [r.search_id, r.cv_id])) as Record<string, string>;
}

type FitRow = { job_id: string; cv_id: string; score: number | null; fit: string | null; letter: string | null; resume_at: number; updated_at: number };
const toFit = (r: FitRow | null): JobFitRow | null => (r ? { job_id: r.job_id, cv_id: r.cv_id, fit: r.fit ? (JSON.parse(r.fit) as JobFit) : null, letter: r.letter, resume_at: Number(r.resume_at), updated_at: Number(r.updated_at) } : null);

export const getJobFit = async (userId: string, jobId: string, cvId: string) =>
  toFit(await get<FitRow>("SELECT * FROM job_fits WHERE job_id = ? AND user_id = ? AND cv_id = ?", jobId, userId, cvId));

export const saveJobFit = (userId: string, jobId: string, cvId: string, fit: JobFit, resumeAt: number) =>
  run(
    `INSERT INTO job_fits (job_id, user_id, cv_id, score, fit, resume_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (job_id, user_id, cv_id) DO UPDATE SET score = EXCLUDED.score, fit = EXCLUDED.fit, resume_at = EXCLUDED.resume_at, updated_at = EXCLUDED.updated_at`,
    jobId, userId, cvId, fit.score, JSON.stringify(fit), resumeAt, Date.now(),
  );

export const saveLetter = (userId: string, jobId: string, cvId: string, letter: string, resumeAt: number) =>
  run(
    `INSERT INTO job_fits (job_id, user_id, cv_id, letter, resume_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (job_id, user_id, cv_id) DO UPDATE SET letter = EXCLUDED.letter, updated_at = EXCLUDED.updated_at`,
    jobId, userId, cvId, letter, resumeAt, Date.now(),
  );

export const getAutoFit = async (userId: string) => ((await get<{ auto_fit: number }>("SELECT auto_fit FROM user_prefs WHERE user_id = ?", userId))?.auto_fit ?? 1) !== 0;

export const setAutoFit = (userId: string, on: boolean) =>
  run("INSERT INTO user_prefs (user_id, auto_fit) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET auto_fit = EXCLUDED.auto_fit", userId, on ? 1 : 0);

/** Quem deve ter a compatibilidade calculada sozinha nas vagas novas desta busca: dona e convidados com currículo e automático ligado. */
export async function autoFitUsers(searchId: string) {
  const rows = await all<{ user_id: string }>(
    `SELECT DISTINCT c.user_id FROM cvs c LEFT JOIN user_prefs p ON p.user_id = c.user_id
     WHERE COALESCE(p.auto_fit, 1) = 1 AND (
       c.user_id = (SELECT user_id FROM searches WHERE id = ?)
       OR c.user_id IN (SELECT user_id FROM search_members WHERE search_id = ? AND status = 'accepted' AND user_id IS NOT NULL))`,
    searchId, searchId,
  );
  return rows.map((r) => r.user_id);
}

export type FitJobItem = Pick<Job, "id" | "title" | "company" | "location" | "source" | "found_at" | "favorite" | "search_id" | "search_name" | "search_color" | "fit_score"> & {
  fit_resume_at: number | null; cv_id: string | null; cv_updated_at: number | null;
};

/** Vagas visíveis (não filtradas) com a nota de compatibilidade; com `cvId`, só as das buscas que usam esse currículo. */
export async function listJobsForFit(userId: string, cvId?: string, limit = 400): Promise<FitJobItem[]> {
  const jobs = await listJobs(userId, { filter: "all", limit });
  return jobs.filter((j) => !cvId || j.cv_id === cvId).map((j) => ({
    id: j.id, title: j.title, company: j.company, location: j.location, source: j.source, found_at: j.found_at, favorite: j.favorite,
    search_id: j.search_id, search_name: j.search_name, search_color: j.search_color, fit_score: j.fit_score ?? null,
    fit_resume_at: j.fit_resume_at ?? null, cv_id: j.cv_id ?? null, cv_updated_at: j.cv_updated_at ?? null,
  }));
}

/* ---------- consumo de IA ---------- */

const dayOf = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

export const logAiUsage = (feature: string, model: string, input: number, output: number, error: boolean) =>
  run(
    `INSERT INTO ai_usage (day, feature, model, calls, errors, input_tokens, output_tokens) VALUES (?, ?, ?, 1, ?, ?, ?)
     ON CONFLICT (day, feature, model) DO UPDATE SET calls = ai_usage.calls + 1, errors = ai_usage.errors + EXCLUDED.errors,
       input_tokens = ai_usage.input_tokens + EXCLUDED.input_tokens, output_tokens = ai_usage.output_tokens + EXCLUDED.output_tokens`,
    dayOf(), feature, model, error ? 1 : 0, Math.max(0, Math.round(input)), Math.max(0, Math.round(output)),
  );

export type AiUsageRow = { day: string; feature: string; model: string; calls: number; errors: number; input_tokens: number; output_tokens: number };

/** Consumo dos últimos `days` dias (inclui hoje). */
export const aiUsageSince = (days: number) =>
  all<AiUsageRow>(
    "SELECT day, feature, model, calls, errors, input_tokens::float8 AS input_tokens, output_tokens::float8 AS output_tokens FROM ai_usage WHERE day >= ? ORDER BY day DESC",
    dayOf(Date.now() - (days - 1) * 86400_000),
  );

/* ---------- empresas (segmentos) ---------- */

export type CompanyRow = { key: string; name: string; model: string | null; industry: string | null; size: string | null };

export async function getCompanies(keys: string[]) {
  if (!keys.length) return new Map<string, CompanyRow>();
  await ready();
  const r = await pool().query("SELECT key, name, model, industry, size FROM companies WHERE key = ANY($1)", [keys]);
  return new Map((r.rows as CompanyRow[]).map((c) => [c.key, c]));
}

export const saveCompany = (c: CompanyRow) =>
  run(
    `INSERT INTO companies (key, name, model, industry, size, classified_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET model = EXCLUDED.model, industry = EXCLUDED.industry, size = EXCLUDED.size, classified_at = EXCLUDED.classified_at`,
    c.key, c.name, c.model, c.industry, c.size, Date.now(),
  );

/** Vagas de uma busca para (re)aplicar os segmentos: as que não foram mantidas à mão. */
export const jobsForSegments = (searchId: string) =>
  all<{ id: string; company: string; filtered: number; filtered_reason: string | null }>(
    "SELECT id, company, filtered, filtered_reason FROM jobs WHERE search_id = ? AND filter_keep = 0 ORDER BY found_at, id", searchId,
  );

export const unfilterJob = (id: string) => run("UPDATE jobs SET filtered = 0, filtered_reason = NULL WHERE id = ?", id);

/* ---------- perfil do LinkedIn ---------- */

type LiRow = Omit<LinkedinProfile, "analysis"> & { analysis: string };

export async function getLinkedin(userId: string): Promise<LinkedinProfile | null> {
  const r = await get<LiRow>("SELECT * FROM linkedin_profiles WHERE user_id = ?", userId);
  return r ? { ...r, analysis: JSON.parse(r.analysis) as LinkedinAnalysis } : null;
}

export async function saveLinkedin(userId: string, p: { text: string; target_role: string; file_name: string; analysis: LinkedinAnalysis }) {
  const now = Date.now();
  await run(
    `INSERT INTO linkedin_profiles (user_id, text, target_role, file_name, analysis, created_at, updated_at, analyzed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET text = EXCLUDED.text, target_role = EXCLUDED.target_role, file_name = EXCLUDED.file_name,
       analysis = EXCLUDED.analysis, updated_at = EXCLUDED.updated_at, analyzed_at = EXCLUDED.analyzed_at`,
    userId, p.text, p.target_role, p.file_name, JSON.stringify(p.analysis), now, now, now,
  );
}

export const updateLinkedinAnalysis = (userId: string, analysis: LinkedinAnalysis) =>
  run("UPDATE linkedin_profiles SET analysis = ?, updated_at = ? WHERE user_id = ?", JSON.stringify(analysis), Date.now(), userId);

export const deleteLinkedin = (userId: string) => run("DELETE FROM linkedin_profiles WHERE user_id = ?", userId);

/* ---------- análises em segundo plano ---------- */

export type AiJob = { id: string; kind: "resume" | "linkedin" | "adapt"; label: string; ref_id: string | null; status: "pending" | "done" | "error"; result_id: string | null; note: string | null; error: string | null; created_at: number; finished_at: number | null };

const JOB_STALE_MS = 10 * 60_000;

export async function createAiJob(userId: string, kind: AiJob["kind"], label: string, refId: string | null = null) {
  const id = uuid();
  await run("INSERT INTO ai_jobs (id, user_id, kind, label, ref_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)", id, userId, kind, label.slice(0, 120), refId, Date.now());
  return id;
}

export const finishAiJob = (id: string, resultId: string | null, note: string | null) =>
  run("UPDATE ai_jobs SET status = 'done', result_id = ?, note = ?, finished_at = ? WHERE id = ?", resultId, note, Date.now(), id);

export const failAiJob = (id: string, error: string) =>
  run("UPDATE ai_jobs SET status = 'error', error = ?, finished_at = ? WHERE id = ?", error.slice(0, 300), Date.now(), id);

/** Análises da pessoa para mostrar no aviso: em andamento, e as terminadas nos últimos 10 min que ela ainda não fechou. */
export async function activeAiJobs(userId: string) {
  // processo reiniciou no meio: a análise não volta sozinha
  await run("UPDATE ai_jobs SET status = 'error', error = 'A análise foi interrompida. Tente de novo.', finished_at = ? WHERE user_id = ? AND status = 'pending' AND created_at < ?", Date.now(), userId, Date.now() - JOB_STALE_MS);
  return all<AiJob>(
    "SELECT id, kind, label, ref_id, status, result_id, note, error, created_at, finished_at FROM ai_jobs WHERE user_id = ? AND seen = 0 AND (status = 'pending' OR finished_at > ?) ORDER BY created_at DESC LIMIT 5",
    userId, Date.now() - JOB_STALE_MS,
  );
}

export const ackAiJob = (userId: string, id: string) => run("UPDATE ai_jobs SET seen = 1 WHERE id = ? AND user_id = ? AND status <> 'pending'", id, userId);

/* ---------- novidades da plataforma ---------- */

type AnnRow = Omit<Announcement, "slides"> & { slides: string };
const toAnn = (r: AnnRow): Announcement => ({ ...r, slides: JSON.parse(r.slides) as NewsSlide[], created_at: Number(r.created_at), updated_at: Number(r.updated_at), published_at: r.published_at == null ? null : Number(r.published_at), emailed_at: r.emailed_at == null ? null : Number(r.emailed_at) });

/** Rascunhos escritos no código (lib/news-drafts.ts) entram uma única vez; se o admin arquivar, não voltam. */
export async function seedAnnouncements(drafts: { id: string; title: string; summary: string; slides: NewsSlide[] }[]) {
  for (const d of drafts) {
    await run(
      "INSERT INTO announcements (id, title, summary, slides, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?) ON CONFLICT (id) DO NOTHING",
      d.id, d.title, d.summary, JSON.stringify(d.slides), Date.now(), Date.now(),
    );
  }
}

export const listAnnouncements = async () =>
  (await all<AnnRow>("SELECT * FROM announcements WHERE status <> 'archived' ORDER BY COALESCE(published_at, created_at) DESC")).map(toAnn);

export const getAnnouncement = async (id: string) => {
  const r = await get<AnnRow>("SELECT * FROM announcements WHERE id = ?", id);
  return r ? toAnn(r) : null;
};

/** A novidade publicada mais recente (a que o slider mostra). */
export const latestPublished = async () => {
  const r = await get<AnnRow>("SELECT * FROM announcements WHERE status = 'published' ORDER BY published_at DESC LIMIT 1");
  return r ? toAnn(r) : null;
};

export const saveAnnouncement = (id: string, a: { title: string; summary: string; slides: NewsSlide[] }) =>
  run("UPDATE announcements SET title = ?, summary = ?, slides = ?, updated_at = ? WHERE id = ?", a.title, a.summary, JSON.stringify(a.slides), Date.now(), id);

export async function createAnnouncement(id: string, a: { title: string; summary: string; slides: NewsSlide[] }) {
  await run("INSERT INTO announcements (id, title, summary, slides, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?)", id, a.title, a.summary, JSON.stringify(a.slides), Date.now(), Date.now());
}

export const setAnnouncementStatus = (id: string, status: Announcement["status"]) =>
  status === "published"
    ? run("UPDATE announcements SET status = 'published', published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?", Date.now(), Date.now(), id)
    : run("UPDATE announcements SET status = ?, updated_at = ? WHERE id = ?", status, Date.now(), id);

/** Trava atômica do envio: só começa se ninguém começou (evita disparar duas vezes). */
export async function claimAnnouncementEmail(id: string, total: number) {
  const r = await run("UPDATE announcements SET email_status = 'sending', email_total = ?, email_sent = 0, email_failed = 0 WHERE id = ? AND status = 'published' AND email_status IN ('idle', 'error')", total, id);
  return (r.rowCount ?? 0) > 0;
}

export const bumpAnnouncementEmail = (id: string, ok: boolean) =>
  run(ok ? "UPDATE announcements SET email_sent = email_sent + 1 WHERE id = ?" : "UPDATE announcements SET email_failed = email_failed + 1 WHERE id = ?", id);

export const finishAnnouncementEmail = (id: string, status: "sent" | "error") =>
  run("UPDATE announcements SET email_status = ?, emailed_at = ? WHERE id = ?", status, Date.now(), id);

/** Quem pediu para não receber e-mails de novidades. */
export async function newsOptOuts() {
  return new Set((await all<{ user_id: string }>("SELECT user_id FROM user_prefs WHERE news_email = 0")).map((r) => r.user_id));
}

export const setNewsEmail = (userId: string, on: boolean) =>
  run("INSERT INTO user_prefs (user_id, news_email) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET news_email = EXCLUDED.news_email", userId, on ? 1 : 0);

/* ---------- Nina (assistente) ---------- */

export async function getThread<T>(userId: string): Promise<T[]> {
  const r = await get<{ items: string }>("SELECT items FROM assistant_threads WHERE user_id = ?", userId);
  try { return r ? (JSON.parse(r.items) as T[]) : []; } catch { return []; }
}

export const saveThread = (userId: string, items: unknown[]) =>
  run("INSERT INTO assistant_threads (user_id, items, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET items = EXCLUDED.items, updated_at = EXCLUDED.updated_at", userId, JSON.stringify(items.slice(-60)), Date.now());

export const clearThread = (userId: string) => run("DELETE FROM assistant_threads WHERE user_id = ?", userId);
