"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowUp, Briefcase, Check, ClipboardList, Copy, FileText, Loader2, Mic, Paperclip, RotateCcw, Sparkles, Square, Star, Target, X } from "lucide-react";
import { ASSISTANT_NAME, splitReplies, type ChatEvent, type ChatItem, type ChatJob, type ChatNav } from "@/lib/assistant-shared";
import { LinkedinIcon } from "./linkedin-icon";

/*
 * Nina: o chat que junta tudo o que o app faz. Fica em todas as telas do painel (layout), lembra a conversa
 * (servidor), responde em streaming, mostra vagas como cartões e leva a pessoa para a tela certa.
 * Microfone: reconhecimento de voz do próprio navegador (Web Speech API), em português.
 */

/* ---------- voz (Web Speech API; tipos mínimos, pois não estão no lib.dom) ---------- */

type SpeechResultList = { length: number; [i: number]: { isFinal: boolean; 0: { transcript: string } } };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  start: () => void; stop: () => void; abort: () => void;
  onresult: ((e: { resultIndex: number; results: SpeechResultList }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};
const speechCtor = () => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/* ---------- texto da Nina: markdown simples (negrito, itálico, links internos, listas) ---------- */

function inline(s: string, onNav: (href: string) => void) {
  const out: React.ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\((\/[^)\s]*)\)|_(.+?)_|`([^`]+)`/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1]) out.push(<strong key={k++} className="font-semibold text-ink">{m[1]}</strong>);
    else if (m[2]) { const href = m[3]; out.push(<Link key={k++} href={href} onClick={() => onNav(href)} className="font-medium text-accent underline decoration-accent/30 underline-offset-2 hover:decoration-accent">{m[2]}</Link>); }
    else if (m[4]) out.push(<em key={k++}>{m[4]}</em>);
    else if (m[5]) out.push(<code key={k++} className="rounded bg-surface-2 px-1 py-0.5 text-[0.9em]">{m[5]}</code>);
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

function Rich({ text, onNav }: { text: string; onNav: (href: string) => void }) {
  const blocks: { kind: "p" | "ul" | "ol"; lines: string[] }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const ul = /^\s*[-•*]\s+(.*)$/.exec(line), ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const kind = ul ? "ul" : ol ? "ol" : "p";
    const content = ul?.[1] ?? ol?.[1] ?? line.replace(/^#+\s*/, "");
    if (!content.trim()) { blocks.push({ kind: "p", lines: [] }); continue; }
    const prev = blocks[blocks.length - 1];
    if (prev && prev.kind === kind && (kind !== "p" || prev.lines.length)) prev.lines.push(content);
    else blocks.push({ kind, lines: [content] });
  }
  return (
    <div className="space-y-2.5 text-[15px] leading-relaxed text-ink-2">
      {blocks.filter((b) => b.lines.length).map((b, i) =>
        b.kind === "p" ? <p key={i}>{b.lines.map((l, n) => <Fragment key={n}>{n > 0 && <br />}{inline(l, onNav)}</Fragment>)}</p>
          : b.kind === "ul" ? <ul key={i} className="space-y-1.5">{b.lines.map((l, n) => <li key={n} className="flex gap-2.5"><span className="mt-[0.6em] size-1.5 shrink-0 rounded-full bg-accent" /><span className="min-w-0">{inline(l, onNav)}</span></li>)}</ul>
          : <ol key={i} className="space-y-1.5">{b.lines.map((l, n) => <li key={n} className="flex gap-2.5"><span className="w-4 shrink-0 font-mono text-xs leading-[1.9] text-accent">{n + 1}.</span><span className="min-w-0">{inline(l, onNav)}</span></li>)}</ol>,
      )}
    </div>
  );
}

/* ---------- peças ---------- */

export function NinaAvatar({ size = 36, live = false }: { size?: number; live?: boolean }) {
  return (
    <span className="relative inline-grid shrink-0 place-items-center rounded-full bg-[radial-gradient(120%_120%_at_30%_20%,#ff8a5b_0%,var(--color-accent)_55%,#b9360f_100%)] font-display text-white shadow-[0_6px_18px_-6px_rgba(232,80,31,.7)]"
      style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden>
      N
      {live && <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-surface bg-ok" />}
    </span>
  );
}

function FitPill({ n }: { n: number | null }) {
  if (n == null) return <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-ink-3">sem nota</span>;
  const tone = n >= 85 ? "bg-ok text-white" : n >= 70 ? "bg-ok-soft text-ok" : n >= 50 ? "bg-surface-2 text-ink-2" : "bg-accent-soft text-accent";
  return <span className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${tone}`}>{n}%</span>;
}

function JobCards({ jobs, onOpen }: { jobs: ChatJob[]; onOpen: (href: string) => void }) {
  return (
    <div className="scroll-thin -mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pt-1 pb-2">
      {jobs.map((j) => (
        <Link key={j.id} href={`/dashboard?job=${j.id}`} onClick={() => onOpen(`/dashboard?job=${j.id}`)}
          className="group flex w-[232px] shrink-0 snap-start flex-col gap-2 rounded-2xl border border-line bg-surface p-3.5 text-left shadow-card transition hover:-translate-y-0.5 hover:border-accent/40">
          <div className="flex items-center gap-2">
            <span className="size-2 shrink-0 rounded-full" style={{ background: j.color ?? "var(--color-accent)" }} />
            <span className="min-w-0 flex-1 truncate text-[11px] text-ink-3">{j.search ?? "Vaga"}</span>
            {j.favorite && <Star className="size-3.5 fill-accent text-accent" />}
            <FitPill n={j.fit} />
          </div>
          <p className="line-clamp-2 text-sm leading-snug font-semibold text-ink group-hover:text-accent">{j.title}</p>
          <p className="truncate text-xs text-ink-3">{j.company}{j.location ? ` · ${j.location}` : ""}</p>
        </Link>
      ))}
    </div>
  );
}

function Thinking({ label }: { label: string | null }) {
  return (
    <div className="flex items-center gap-2.5 text-sm text-ink-3" role="status">
      <span className="flex gap-1" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-bounce rounded-full bg-accent" style={{ animationDelay: `${i * 140}ms` }} />)}</span>
      <span className="anim-fade">{label ?? "Pensando"}…</span>
    </div>
  );
}

/* ---------- sugestões de início, conforme a tela ---------- */

function starters(path: string, view: string | null, hasJob: boolean) {
  const base = [
    { icon: Sparkles, text: "Por onde eu começo hoje?" },
    { icon: Target, text: "Quais vagas têm mais a ver comigo?" },
  ];
  if (hasJob) return [{ icon: Target, text: "Vale a pena me candidatar a esta vaga?" }, { icon: FileText, text: "Escreve uma carta para esta vaga" }, ...base];
  if (path.startsWith("/dashboard/curriculo")) return [{ icon: FileText, text: "O que mais pesa contra o meu currículo?" }, { icon: Target, text: "Para quais vagas meu currículo está mais forte?" }, ...base];
  if (path.startsWith("/dashboard/linkedin")) return [{ icon: LinkedinIcon, text: "Qual título devo usar no LinkedIn?" }, { icon: Sparkles, text: "Meu LinkedIn conversa com meu currículo?" }, ...base];
  if (view === "board") return [{ icon: Briefcase, text: "Como estão minhas candidaturas?" }, { icon: Sparkles, text: "Qual candidatura devo priorizar agora?" }, ...base];
  return [...base, { icon: Briefcase, text: "Cria uma busca nova para mim" }, { icon: Star, text: "Resume as vagas novas desta semana" }];
}

const pageCtx = () => {
  const u = new URL(window.location.href);
  return { path: u.pathname, searchId: u.searchParams.get("s"), jobId: u.searchParams.get("job"), view: u.searchParams.get("v") };
};

const OPEN_KEY = "nina:open";

/* ---------- componente principal ---------- */

export function Assistant({ firstName, enabled, cvEnabled = true, hasSearches = true, guessRole = null }: { firstName: string | null; enabled: boolean; cvEnabled?: boolean; hasSearches?: boolean; guessRole?: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ text: string; jobs: ChatJob[]; navs: ChatNav[] } | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceOk, setVoiceOk] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [ctxKey, setCtxKey] = useState({ path: "/dashboard", view: null as string | null, job: false });
  const abort = useRef<AbortController | null>(null);
  const rec = useRef<Recognition | null>(null);
  const voiceBase = useRef("");
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const needsRefresh = useRef(false);
  const print = pathname.includes("/imprimir");
  // currículo enviado pelo chat: arquivo escolhido → cargo-alvo → análise em segundo plano → a Nina comenta
  const [cv, setCv] = useState<{ file: File; role: string } | null>(null);
  const [cvBusy, setCvBusy] = useState(false);
  const [cvJob, setCvJob] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);

  // abre/fecha lembrando a escolha na aba; atalho ⌘K / Ctrl+K
  const show = useCallback((v: boolean) => {
    setOpen(v);
    try { sessionStorage.setItem(OPEN_KEY, v ? "1" : "0"); } catch { /* sem storage */ }
    if (v) { const c = pageCtx(); setCtxKey({ path: c.path, view: c.view, job: !!c.jobId }); }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      setVoiceOk(!!speechCtor());
      try { if (sessionStorage.getItem(OPEN_KEY) === "1" && window.innerWidth >= 1024) show(true); } catch { /* sem storage */ }
    }, 0);
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); show(!openRef.current); } };
    const ext = (e: Event) => { show(true); const p = (e as CustomEvent<{ prompt?: string }>).detail?.prompt; if (p) setInput(p); };
    window.addEventListener("keydown", key);
    window.addEventListener("namadi:assistant", ext);
    return () => { clearTimeout(t); window.removeEventListener("keydown", key); window.removeEventListener("namadi:assistant", ext); };
  }, [show]);

  // carrega a conversa salva na primeira abertura
  useEffect(() => {
    if (!open || loaded) return;
    let off = false;
    fetch("/api/assistant", { cache: "no-store" }).then((r) => (r.ok ? r.json() : { items: [] })).then((d: { items: ChatItem[] }) => { if (!off) { setItems(d.items ?? []); setLoaded(true); } }).catch(() => { if (!off) setLoaded(true); });
    return () => { off = true; };
  }, [open, loaded]);

  // foco e rolagem
  useEffect(() => { if (open) setTimeout(() => field.current?.focus({ preventScroll: true }), 60); }, [open]);
  useEffect(() => { const el = scroller.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: busy ? "auto" : "smooth" }); }, [items, draft, status, busy, open]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector('[role="dialog"][aria-modal="true"]:not([data-nina])')) show(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, show]);

  const goTo = useCallback((href: string) => { if (window.innerWidth < 1024) show(false); router.push(href); }, [router, show]);
  const onNavLink = useCallback((href: string) => { void href; if (window.innerWidth < 1024) show(false); }, [show]);

  const send = useCallback(async (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text || busy) return;
    rec.current?.stop();
    setInput("");
    setBusy(true); setStatus(null);
    setItems((xs) => [...xs, { id: `u${Date.now()}`, role: "user", text, at: Date.now() }]);
    setDraft({ text: "", jobs: [], navs: [] });
    const ctrl = new AbortController(); abort.current = ctrl;
    let done: ChatItem | null = null, err: string | null = null;
    try {
      const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, page: pageCtx() }), signal: ctrl.signal });
      if (!res.ok || !res.body) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Não consegui falar com a Nina agora.");
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line) continue;
          const e = JSON.parse(line) as ChatEvent;
          if (e.t === "delta") { setStatus(null); setDraft((d) => (d ? { ...d, text: d.text + e.text } : d)); }
          else if (e.t === "status") setStatus(e.text);
          else if (e.t === "jobs") setDraft((d) => (d ? { ...d, jobs: [...d.jobs, ...e.jobs.filter((j) => !d.jobs.some((x) => x.id === j.id))] } : d));
          else if (e.t === "nav") { setDraft((d) => (d ? { ...d, navs: [...d.navs, e.nav] } : d)); if (e.auto) goTo(e.nav.href); }
          else if (e.t === "ui") { if (window.innerWidth < 1024) show(false); window.dispatchEvent(new CustomEvent(e.action === "guide" ? "namadi:guide" : "namadi:new-search", { detail: e.id })); }
          else if (e.t === "refresh") needsRefresh.current = true;
          else if (e.t === "done") done = e.item;
          else if (e.t === "error") err = e.text;
        }
      }
    } catch (e) {
      if (!ctrl.signal.aborted) err = e instanceof Error ? e.message : "Não consegui falar com a Nina agora.";
    }
    setDraft((d) => {
      const fallback: ChatItem | null = d && (d.text.trim() || d.jobs.length) ? { id: `a${Date.now()}`, role: "assistant", text: splitReplies(d.text).body + (ctrl.signal.aborted ? "\n\n_(interrompido)_" : ""), jobs: d.jobs, navs: d.navs, at: Date.now() } : null;
      const final = done ?? (err ? { id: `e${Date.now()}`, role: "assistant" as const, text: err, error: true, at: Date.now() } : fallback);
      if (final) setItems((xs) => [...xs, final]);
      return null;
    });
    setBusy(false); setStatus(null); abort.current = null;
    if (needsRefresh.current) { needsRefresh.current = false; router.refresh(); }
  }, [input, busy, goTo, router, show]);

  const stop = () => abort.current?.abort();

  const local = (role: ChatItem["role"], text: string, error = false) => setItems((xs) => [...xs, { id: `l${Date.now()}${Math.random()}`, role, text, at: Date.now(), ...(error ? { error } : {}) }]);

  const uploadCv = async () => {
    if (!cv || cvBusy) return;
    const role = cv.role.trim();
    if (role.length < 2) return;
    setCvBusy(true);
    try {
      const body = new FormData();
      body.set("file", cv.file); body.set("target", role);
      const res = await fetch("/api/resume", { method: "POST", body });
      const json = (await res.json().catch(() => null)) as { error?: string; jobId?: string } | null;
      if (!res.ok || !json?.jobId) throw new Error(json?.error ?? "Não consegui receber o currículo.");
      local("user", `Enviei meu currículo (${cv.file.name}) para o cargo de ${role}.`);
      local("assistant", `Recebi! Estou lendo seu currículo pensando em **${role}**. Leva mais ou menos um minuto: pode continuar conversando ou navegando, eu te conto aqui quando terminar.`);
      setCvJob(json.jobId); setCv(null);
    } catch (e) {
      local("assistant", e instanceof Error ? e.message : "Não consegui receber o currículo.", true);
    }
    setCvBusy(false);
  };

  const reset = async () => {
    if (busy) stop();
    setItems([]);
    await fetch("/api/assistant", { method: "DELETE" }).catch(() => {});
    field.current?.focus();
  };

  // microfone: transcreve no próprio navegador, em português; o texto entra na caixa para revisar antes de enviar
  const toggleMic = () => {
    if (listening) { rec.current?.stop(); return; }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = "pt-BR"; r.continuous = true; r.interimResults = true;
    voiceBase.current = input ? `${input.trimEnd()} ` : "";
    let finals = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals += t; else interim += t;
      }
      setInput(`${voiceBase.current}${finals}${interim}`.replace(/\s+/g, " ").trimStart());
    };
    r.onerror = (e) => { if (e.error === "not-allowed") setVoiceOk(false); };
    r.onend = () => { setListening(false); rec.current = null; field.current?.focus(); };
    rec.current = r;
    try { r.start(); setListening(true); } catch { setListening(false); }
  };
  useEffect(() => () => rec.current?.abort(), []);

  // caixa de texto cresce com o conteúdo
  useEffect(() => { const el = field.current; if (!el) return; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; }, [input, open]);

  // acompanha a análise do currículo enviado pelo chat; quando termina, a Nina comenta o resultado
  useEffect(() => {
    if (!cvJob) return;
    const t = setInterval(async () => {
      const r = await fetch("/api/jobs", { cache: "no-store" }).catch(() => null);
      const j = r?.ok ? ((await r.json()) as { jobs: { id: string; status: string; error: string | null }[] }).jobs.find((x) => x.id === cvJob) : null;
      if (!j || j.status === "pending") return;
      setCvJob(null);
      if (j.status === "done") { router.refresh(); void send("Meu currículo terminou de ser analisado. O que você achou e qual é o próximo passo?"); }
      else local("assistant", j.error ?? "A análise do currículo não terminou. Tenta enviar de novo?", true);
    }, 3000);
    return () => clearInterval(t);
  }, [cvJob, router, send]);

  const lastReplies = useMemo(() => { const l = items[items.length - 1]; return !busy && l?.role === "assistant" && !l.error ? l.replies ?? [] : []; }, [items, busy]);
  const firstVisit = loaded && items.length === 0 && !draft;
  const live = draft ? splitReplies(draft.text).body.replace(/\n>>[\s\S]*$/, "") : "";

  if (print) return null;

  return (
    <>
      {/* botão flutuante */}
      {!open && (
        <button type="button" onClick={() => show(true)} aria-label={`Conversar com a ${ASSISTANT_NAME}`} title={`Conversar com a ${ASSISTANT_NAME} (Ctrl/⌘ K)`}
          className="anim-pop group fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[38] flex items-center gap-2.5 rounded-full border border-line bg-surface py-1.5 pr-1.5 pl-4 shadow-pop transition hover:-translate-y-0.5 sm:right-5 sm:bottom-5">
          <span className="hidden text-sm font-medium sm:inline">Pergunte à {ASSISTANT_NAME}</span>
          <span className="relative">
            <span className="absolute inset-0 animate-ping rounded-full bg-accent/30 [animation-duration:2.4s]" aria-hidden />
            <NinaAvatar size={42} />
          </span>
        </button>
      )}

      {/* painel */}
      {open && (
        <div className="fixed inset-0 z-[55] flex lg:pointer-events-none lg:inset-auto lg:top-3 lg:right-3 lg:bottom-3" data-nina>
          <div className="absolute inset-0 bg-ink/40 backdrop-blur-[2px] lg:hidden" onClick={() => show(false)} aria-hidden />
          <section role="dialog" aria-modal="false" aria-label={`Conversa com a ${ASSISTANT_NAME}`} data-nina
            className="anim-pop pt-safe relative mt-auto flex h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-line bg-bg shadow-pop sm:mx-auto sm:mb-4 sm:h-[86dvh] sm:max-w-lg sm:rounded-[28px] lg:pointer-events-auto lg:m-0 lg:h-full lg:w-[420px] lg:max-w-none">
            {/* topo */}
            <header className="flex items-center gap-3 border-b border-line bg-surface/80 px-4 py-3 backdrop-blur">
              <NinaAvatar size={38} live />
              <div className="min-w-0 flex-1">
                <p className="font-display text-xl leading-none">{ASSISTANT_NAME}</p>
                <p className="mt-0.5 truncate text-xs text-ink-3">{busy ? (status ? `${status}…` : "escrevendo…") : "sua estrategista de carreira"}</p>
              </div>
              {items.length > 0 && (
                <button type="button" onClick={reset} title="Nova conversa" aria-label="Nova conversa" className="grid size-10 place-items-center rounded-full text-ink-3 transition hover:bg-surface-2 hover:text-ink"><RotateCcw className="size-[18px]" /></button>
              )}
              <button type="button" onClick={() => show(false)} aria-label="Fechar conversa" className="grid size-10 place-items-center rounded-full text-ink-3 transition hover:bg-surface-2 hover:text-ink"><X className="size-5" /></button>
            </header>

            {/* conversa */}
            <div ref={scroller} className="scroll-thin flex-1 overflow-y-auto overscroll-contain px-4 py-5" aria-live="polite">
              {!enabled ? (
                <div className="grid h-full place-items-center text-center">
                  <div className="max-w-xs"><NinaAvatar size={56} /><p className="mt-4 font-display text-2xl">A {ASSISTANT_NAME} está de folga</p><p className="mt-2 text-sm text-ink-3">O administrador desligou a assistente por enquanto. Todo o resto do app continua funcionando.</p></div>
                </div>
              ) : firstVisit && !hasSearches ? (
                <div className="anim-rise flex min-h-full flex-col">
                  <div className="mt-auto" />
                  <NinaAvatar size={56} />
                  <h2 className="mt-4 font-display text-[2rem] leading-[1.05]">Oi{firstName ? `, ${firstName}` : ""}! Eu sou a {ASSISTANT_NAME}. Vamos achar sua próxima vaga?</h2>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink-2">Me conta em poucas palavras <strong className="font-semibold text-ink">qual vaga você quer e onde</strong>. Eu monto a busca e começo a procurar na hora, sem formulário.</p>
                  <div className="mt-5 grid gap-2">
                    {["Designer de Produto em São Paulo", "Analista de Dados, remoto", "Vendedor(a) no Rio de Janeiro"].map((ex) => (
                      <button key={ex} type="button" onClick={() => send(`Quero vagas de ${ex}`)}
                        className="flex min-h-12 items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 text-left text-sm font-medium transition hover:border-accent/40 hover:bg-accent-soft/40">
                        <Target className="size-4 shrink-0 text-accent" /> <span><span className="text-ink-3">Ex.:</span> {ex}</span>
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
                    {cvEnabled && <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex min-h-10 items-center gap-1.5 font-medium text-accent hover:underline"><Paperclip className="size-4" /> Tenho um currículo</button>}
                    <button type="button" onClick={() => { if (window.innerWidth < 1024) show(false); window.dispatchEvent(new CustomEvent("namadi:new-search")); }} className="inline-flex min-h-10 items-center gap-1.5 text-ink-2 hover:text-ink"><ClipboardList className="size-4" /> Prefiro preencher um formulário</button>
                  </div>
                </div>
              ) : firstVisit ? (
                <div className="anim-rise flex min-h-full flex-col">
                  <div className="mt-auto" />
                  <NinaAvatar size={56} />
                  <h2 className="mt-4 font-display text-[2rem] leading-[1.05]">Oi{firstName ? `, ${firstName}` : ""}! Eu sou a {ASSISTANT_NAME}.</h2>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink-2">Conheço suas buscas, vagas, currículos e seu LinkedIn. Me pergunte o que quiser, peça para eu fazer algo por você, ou só me conte o que está procurando.</p>
                  <div className="mt-5 grid gap-2">
                    {starters(ctxKey.path, ctxKey.view, ctxKey.job).map(({ icon: Icon, text }) => (
                      <button key={text} type="button" onClick={() => send(text)}
                        className="flex min-h-12 items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 text-left text-sm font-medium transition hover:border-accent/40 hover:bg-accent-soft/40">
                        <Icon className="size-4 shrink-0 text-accent" /> {text}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  {items.map((m) => m.role === "user" ? (
                    <div key={m.id} className="flex justify-end"><p className="max-w-[85%] rounded-[20px] rounded-br-md bg-ink px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-bg">{m.text}</p></div>
                  ) : (
                    <div key={m.id} className="group flex gap-2.5">
                      <NinaAvatar size={26} />
                      <div className="min-w-0 flex-1 space-y-3">
                        {m.error ? <p className="rounded-2xl bg-accent-soft px-4 py-3 text-sm text-accent">{m.text}</p> : <Rich text={m.text} onNav={onNavLink} />}
                        {m.jobs?.length ? <JobCards jobs={m.jobs} onOpen={onNavLink} /> : null}
                        {m.navs?.length ? <div className="flex flex-wrap gap-2">{m.navs.map((n) => <button key={n.href + n.label} type="button" onClick={() => goTo(n.href)} className="min-h-9 rounded-full bg-ink px-4 text-xs font-medium text-bg transition hover:opacity-85">{n.label} →</button>)}</div> : null}
                        {!m.error && (
                          <button type="button" onClick={() => { void navigator.clipboard?.writeText(m.text); setCopied(m.id); setTimeout(() => setCopied(null), 1500); }}
                            className="inline-flex items-center gap-1 text-xs text-ink-3 opacity-100 transition hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100">
                            {copied === m.id ? <><Check className="size-3.5" /> Copiado</> : <><Copy className="size-3.5" /> Copiar</>}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {draft && (
                    <div className="flex gap-2.5">
                      <NinaAvatar size={26} />
                      <div className="min-w-0 flex-1 space-y-3">
                        {live.trim() ? <Rich text={live} onNav={onNavLink} /> : null}
                        {draft.jobs.length ? <JobCards jobs={draft.jobs} onOpen={onNavLink} /> : null}
                        {(status || !live.trim()) && <Thinking label={status} />}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* próximas perguntas */}
            {lastReplies.length > 0 && (
              <div className="scroll-thin flex gap-2 overflow-x-auto px-4 pb-2">
                {lastReplies.map((r) => (
                  <button key={r} type="button" onClick={() => send(r)} className="shrink-0 rounded-full border border-accent/30 bg-accent-soft/50 px-3.5 py-2 text-[13px] font-medium whitespace-nowrap text-accent transition hover:bg-accent-soft">{r}</button>
                ))}
              </div>
            )}

            {/* currículo escolhido: confirma o cargo antes de analisar */}
            {enabled && cv && (
              <div className="anim-rise mx-3 mb-2 rounded-2xl border border-accent/30 bg-accent-soft/40 p-3">
                <p className="flex items-center gap-2 text-sm font-medium"><FileText className="size-4 shrink-0 text-accent" /> <span className="truncate">{cv.file.name}</span>
                  <button type="button" onClick={() => setCv(null)} aria-label="Cancelar envio" className="ml-auto grid size-8 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-surface"><X className="size-4" /></button></p>
                <label className="mt-2 block text-[13px] text-ink-2">Para qual cargo é esse currículo?
                  <input autoFocus value={cv.role} onChange={(e) => setCv({ ...cv, role: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void uploadCv(); } }}
                    placeholder="Ex.: Designer de Produto" maxLength={120} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-[15px] text-ink outline-none focus:border-accent" />
                </label>
                <button type="button" disabled={cvBusy || cv.role.trim().length < 2} onClick={() => void uploadCv()}
                  className="mt-2 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink disabled:opacity-50">
                  {cvBusy ? <><Loader2 className="spin size-4" /> Enviando…</> : "Analisar meu currículo"}
                </button>
              </div>
            )}
            <input ref={fileRef} type="file" accept=".pdf,.docx,.txt,application/pdf" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setCv({ file: f, role: guessRole ?? "" }); }} />

            {/* escrever */}
            {enabled && (
              <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="pb-safe border-t border-line bg-surface/80 px-3 pt-3 backdrop-blur sm:pb-3">
                <div className={`flex items-end gap-1.5 rounded-[22px] border bg-bg p-1.5 transition ${listening ? "border-accent ring-4 ring-accent/15" : "border-line focus-within:border-ink/30"}`}>
                  {cvEnabled && (
                    <button type="button" onClick={() => fileRef.current?.click()} disabled={!!cvJob} aria-label="Enviar meu currículo" title={cvJob ? "Analisando seu currículo…" : "Enviar meu currículo (PDF, DOCX ou TXT)"}
                      className="grid size-10 shrink-0 place-items-center rounded-full text-ink-2 transition hover:bg-surface-2 hover:text-ink disabled:opacity-60">
                      {cvJob ? <Loader2 className="spin size-5 text-accent" /> : <Paperclip className="size-5" />}
                    </button>
                  )}
                  {voiceOk && (
                    <button type="button" onClick={toggleMic} aria-pressed={listening} aria-label={listening ? "Parar de ouvir" : "Falar em vez de digitar"} title={listening ? "Parar de ouvir" : "Falar (o navegador transcreve)"}
                      className={`relative grid size-10 shrink-0 place-items-center rounded-full transition ${listening ? "bg-accent text-accent-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink"}`}>
                      {listening && <span className="absolute inset-0 animate-ping rounded-full bg-accent/40" aria-hidden />}
                      <Mic className="relative size-5" />
                    </button>
                  )}
                  <textarea ref={field} value={input} onChange={(e) => setInput(e.target.value)} rows={1} maxLength={4000}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
                    placeholder={listening ? "Pode falar, estou ouvindo…" : `Fale com a ${ASSISTANT_NAME}…`} aria-label={`Mensagem para a ${ASSISTANT_NAME}`}
                    className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-snug outline-none placeholder:text-ink-3" />
                  {busy ? (
                    <button type="button" onClick={stop} aria-label="Parar a resposta" className="grid size-10 shrink-0 place-items-center rounded-full bg-ink text-bg transition hover:opacity-85"><Square className="size-3.5 fill-current" /></button>
                  ) : (
                    <button type="submit" disabled={!input.trim()} aria-label="Enviar" className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition hover:opacity-90 disabled:bg-surface-2 disabled:text-ink-3"><ArrowUp className="size-5" /></button>
                  )}
                </div>
                <p className="mt-2 mb-0.5 px-2 text-center text-[11px] text-ink-3">A {ASSISTANT_NAME} usa IA e pode errar. Confira antes de se candidatar.</p>
              </form>
            )}
          </section>
        </div>
      )}
    </>
  );
}
