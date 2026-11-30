"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowDown, ArrowUp, Check, Eye, Mail, Megaphone, Plus, Save, Send, Trash2, Undo2, X } from "lucide-react";
import {
  newsRecipientCountAction, newsSendAllAction, newsStatusAction, newsTestEmailAction, saveNewsAction, setNewsStatusAction,
} from "@/app/actions";
import { NEWS_LINKS, type Announcement, type NewsSlide } from "@/lib/news-shared";
import { VISUAL_KEYS, type VisualKey } from "@/lib/onboarding";
import { StepSheet } from "./guide";

type Draft = { title: string; summary: string; slides: NewsSlide[] };
const blank = (): NewsSlide => ({ title: "", body: "", bullets: [], visual: null, cta: null });
const toDraft = (a: Announcement | null): Draft => (a ? { title: a.title, summary: a.summary, slides: a.slides } : { title: "", summary: "", slides: [blank()] });
const date = (n: number | null) => (n ? new Date(n).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }) : "");

const STATUS: Record<Announcement["status"], { label: string; cls: string }> = {
  draft: { label: "Rascunho", cls: "bg-surface-2 text-ink-2" },
  published: { label: "Publicada", cls: "bg-ok-soft text-ok" },
  archived: { label: "Arquivada", cls: "bg-surface-2 text-ink-3" },
};

export function NewsAdmin({ initial, mailReady, adminEmail }: { initial: Announcement[]; mailReady: boolean; adminEmail: string | null }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [sel, setSel] = useState<string | null>(initial[0]?.id ?? "new");
  const current = items.find((a) => a.id === sel) ?? null;
  const [draft, setDraft] = useState<Draft>(() => toDraft(current));
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(toDraft(current)));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(draft) !== savedJson;
  const locked = !!current && current.email_status !== "idle"; // já foi por e-mail: o texto fica como enviado

  // dados novos do servidor (após salvar/publicar): substitui a lista
  const [prevInitial, setPrevInitial] = useState(initial);
  if (prevInitial !== initial) { setPrevInitial(initial); setItems(initial); }

  // enquanto envia, acompanha o progresso
  const sending = current?.email_status === "sending";
  useEffect(() => {
    if (!sending || !current) return;
    const t = setInterval(async () => {
      const a = await newsStatusAction(current.id).catch(() => null);
      if (a) setItems((xs) => xs.map((x) => (x.id === a.id ? a : x)));
    }, 2500);
    return () => clearInterval(t);
  }, [sending, current]);

  const pick = (id: string) => {
    if (dirty && !window.confirm("Descartar as mudanças não salvas?")) return;
    const a = items.find((x) => x.id === id) ?? null;
    setSel(id); setDraft(toDraft(a)); setSavedJson(JSON.stringify(toDraft(a))); setMsg(null);
  };

  const act = (fn: () => Promise<string | void>) => start(async () => {
    setMsg(null);
    try { const t = await fn(); if (t) setMsg({ ok: true, text: t }); router.refresh(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Algo deu errado." }); }
  });

  const save = () => act(async () => {
    const id = await saveNewsAction(current?.id ?? null, draft);
    setSavedJson(JSON.stringify(draft));
    if (!current) setSel(id);
    return "Rascunho salvo.";
  });

  const setSlide = (i: number, patch: Partial<NewsSlide>) => setDraft((d) => ({ ...d, slides: d.slides.map((s, n) => (n === i ? { ...s, ...patch } : s)) }));
  const move = (i: number, by: number) => setDraft((d) => {
    const s = [...d.slides]; const j = i + by; if (j < 0 || j >= s.length) return d;
    [s[i], s[j]] = [s[j], s[i]]; return { ...d, slides: s };
  });

  const input = "w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-sm outline-none focus:border-accent disabled:opacity-60";

  return (
    <div className="mt-8 grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
      {/* lista */}
      <aside className="space-y-2">
        {items.map((a) => (
          <button key={a.id} onClick={() => pick(a.id)} aria-current={sel === a.id}
            className={`w-full rounded-2xl border p-4 text-left transition ${sel === a.id ? "border-accent bg-accent-soft/50" : "border-line bg-surface hover:bg-surface-2"}`}>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS[a.status].cls}`}>{STATUS[a.status].label}</span>
              {a.email_status === "sent" && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-ink-2">E-mail enviado</span>}
              {a.email_status === "sending" && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">Enviando…</span>}
            </div>
            <p className="mt-2 line-clamp-2 text-sm font-semibold">{a.title || "Sem título"}</p>
            <p className="mt-0.5 text-xs text-ink-3">{a.published_at ? `Publicada em ${date(a.published_at)}` : `Criada em ${date(a.created_at)}`} · {a.slides.length} slides</p>
          </button>
        ))}
        <button onClick={() => pick("new")} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-line text-sm font-medium text-ink-2 hover:bg-surface-2"><Plus className="size-4" /> Nova novidade</button>
      </aside>

      {/* editor */}
      <section className="min-w-0 space-y-4">
        {current && (
          <div className="flex flex-wrap items-center gap-2 rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-5">
            <Megaphone className="size-5 text-accent" />
            <p className="min-w-0 flex-1 text-sm text-ink-2">
              {current.status === "draft" ? "Rascunho: ninguém vê ainda." : current.status === "published" ? "Publicada: aparece no slider para quem ainda não viu." : "Arquivada."}
            </p>
            <button onClick={() => setPreview(true)} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-medium hover:bg-surface-2"><Eye className="size-4" /> Pré-visualizar</button>
            {current.status !== "published" ? (
              <button disabled={pending || dirty} title={dirty ? "Salve antes de publicar" : undefined} onClick={() => act(async () => { await setNewsStatusAction(current.id, "published"); return "Publicada. Quem entrar no painel verá o slider."; })}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink disabled:opacity-50"><Check className="size-4" /> Publicar</button>
            ) : (
              <button disabled={pending || sending} onClick={() => act(async () => { await setNewsStatusAction(current.id, "draft"); return "Voltou para rascunho."; })}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-medium hover:bg-surface-2 disabled:opacity-50"><Undo2 className="size-4" /> Despublicar</button>
            )}
            {current.status !== "archived" && !sending && (
              <button disabled={pending} onClick={() => { if (window.confirm("Arquivar esta novidade? Ela some da lista e do slider.")) act(async () => { await setNewsStatusAction(current.id, "archived"); setSel(null); return "Arquivada."; }); }}
                aria-label="Arquivar" title="Arquivar" className="grid size-10 place-items-center rounded-full text-ink-3 hover:bg-surface-2 hover:text-ink"><Trash2 className="size-4" /></button>
            )}
          </div>
        )}

        {msg && <p className={`flex items-start gap-2 rounded-2xl px-4 py-3 text-sm ${msg.ok ? "bg-ok-soft text-ok" : "bg-accent-soft text-accent"}`}>{msg.ok ? <Check className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}{msg.text}</p>}
        {locked && <p className="rounded-2xl bg-surface-2 px-4 py-3 text-sm text-ink-2">Esta novidade já foi enviada por e-mail, então o texto ficou como foi enviado. Para mudar algo, crie uma nova.</p>}

        <div className="space-y-3 rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-6">
          <label className="block"><span className="text-xs font-medium tracking-wider text-ink-3 uppercase">Título</span>
            <input disabled={locked} value={draft.title} maxLength={90} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={`${input} mt-1 font-semibold`} placeholder="Ex.: Seu perfil profissional chegou ao Namadi" /></label>
          <label className="block"><span className="text-xs font-medium tracking-wider text-ink-3 uppercase">Abertura</span>
            <textarea disabled={locked} value={draft.summary} maxLength={400} rows={3} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} className={`${input} mt-1`} placeholder="Uma ou duas frases: o que mudou e por que importa." /></label>
        </div>

        {draft.slides.map((s, i) => (
          <div key={i} className="space-y-3 rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-6">
            <div className="flex items-center gap-1">
              <span className="font-mono text-xs text-accent">{String(i + 1).padStart(2, "0")}</span>
              <span className="ml-2 flex-1 text-xs font-medium tracking-wider text-ink-3 uppercase">Slide</span>
              {!locked && <>
                <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="Subir" className="grid size-9 place-items-center rounded-full text-ink-3 hover:bg-surface-2 disabled:opacity-30"><ArrowUp className="size-4" /></button>
                <button onClick={() => move(i, 1)} disabled={i === draft.slides.length - 1} aria-label="Descer" className="grid size-9 place-items-center rounded-full text-ink-3 hover:bg-surface-2 disabled:opacity-30"><ArrowDown className="size-4" /></button>
                <button onClick={() => setDraft((d) => ({ ...d, slides: d.slides.filter((_, n) => n !== i) }))} disabled={draft.slides.length === 1} aria-label="Remover slide" className="grid size-9 place-items-center rounded-full text-ink-3 hover:bg-surface-2 disabled:opacity-30"><X className="size-4" /></button>
              </>}
            </div>
            <input disabled={locked} value={s.title} maxLength={90} onChange={(e) => setSlide(i, { title: e.target.value })} className={`${input} font-semibold`} placeholder="Título do slide" />
            <textarea disabled={locked} value={s.body} maxLength={500} rows={3} onChange={(e) => setSlide(i, { body: e.target.value })} className={input} placeholder="Texto do slide" />
            <textarea disabled={locked} value={s.bullets.join("\n")} rows={3} onChange={(e) => setSlide(i, { bullets: e.target.value.split("\n").slice(0, 5) })}
              onBlur={() => setSlide(i, { bullets: s.bullets.map((b) => b.trim()).filter(Boolean) })} className={input} placeholder="Tópicos (um por linha, até 5) — opcional" />
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block min-w-0"><span className="text-xs text-ink-3">Mini-tela</span>
                <select disabled={locked} value={s.visual ?? ""} onChange={(e) => setSlide(i, { visual: (e.target.value || null) as VisualKey | null })} className={`${input} mt-1`}>
                  <option value="">Sem ilustração</option>
                  {VISUAL_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}
                </select></label>
              <label className="block min-w-0"><span className="text-xs text-ink-3">Botão leva para</span>
                <select disabled={locked} value={s.cta?.href ?? ""} onChange={(e) => setSlide(i, { cta: e.target.value ? { label: s.cta?.label || NEWS_LINKS.find((l) => l.href === e.target.value)!.label, href: e.target.value } : null })} className={`${input} mt-1`}>
                  <option value="">Sem botão</option>
                  {NEWS_LINKS.map((l) => <option key={l.href} value={l.href}>{l.label}</option>)}
                </select></label>
              <label className="block min-w-0"><span className="text-xs text-ink-3">Texto do botão</span>
                <input disabled={locked || !s.cta} value={s.cta?.label ?? ""} maxLength={40} onChange={(e) => s.cta && setSlide(i, { cta: { ...s.cta, label: e.target.value } })} className={`${input} mt-1`} /></label>
            </div>
          </div>
        ))}

        {!locked && (
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setDraft((d) => ({ ...d, slides: [...d.slides, blank()] }))} disabled={draft.slides.length >= 8} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-medium hover:bg-surface-2 disabled:opacity-40"><Plus className="size-4" /> Slide</button>
            <button onClick={save} disabled={pending || !dirty} className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-full bg-ink px-5 text-sm font-medium text-bg disabled:opacity-40"><Save className="size-4" /> {current ? "Salvar" : "Criar rascunho"}</button>
          </div>
        )}

        {/* e-mail */}
        {current && (
          <div className="rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-6">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-surface-2 text-accent"><Mail className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">E-mail para todos os usuários</p>
                <p className="text-sm text-ink-3">Vai para o e-mail principal de cada conta, menos quem pediu para não receber novidades. Cada e-mail tem o link para descadastrar.</p>
              </div>
            </div>
            {!mailReady && <p className="mt-3 flex items-start gap-2 rounded-2xl bg-accent-soft px-4 py-3 text-sm text-accent"><AlertTriangle className="mt-0.5 size-4 shrink-0" /> Envio de e-mail não configurado no servidor (RESEND_API_KEY e MAIL_FROM).</p>}
            {current.email_status !== "idle" && (
              <div className="mt-4">
                <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${current.email_total ? Math.round(((current.email_sent + current.email_failed) / current.email_total) * 100) : 100}%` }} /></div>
                <p className="mt-2 text-sm text-ink-2">
                  {current.email_status === "sending" ? "Enviando… " : current.email_status === "sent" ? `Enviado em ${date(current.emailed_at)}: ` : "O envio parou: "}
                  {current.email_sent} de {current.email_total} entregues ao provedor{current.email_failed ? ` · ${current.email_failed} com falha` : ""}.
                </p>
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button disabled={pending || !mailReady || dirty} onClick={() => act(async () => `E-mail de teste enviado para ${await newsTestEmailAction(current.id)}.`)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line px-4 text-sm font-medium hover:bg-surface-2 disabled:opacity-40"><Mail className="size-4" /> Enviar teste{adminEmail ? " para mim" : ""}</button>
              {(current.email_status === "idle" || current.email_status === "error") && (
                <button disabled={pending || !mailReady || dirty || current.status !== "published"} title={current.status !== "published" ? "Publique antes de enviar" : undefined}
                  onClick={() => act(async () => { setConfirm(await newsRecipientCountAction()); })}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink disabled:opacity-40"><Send className="size-4" /> {current.email_status === "error" ? "Tentar enviar de novo" : "Enviar para todos"}</button>
              )}
            </div>
            {current.status !== "published" && current.email_status === "idle" && <p className="mt-2 text-xs text-ink-3">Publique a novidade para liberar o envio para todos.</p>}
          </div>
        )}
      </section>

      {preview && current && (
        <StepSheet kicker="Novidades" lastLabel="Bora usar" onClose={() => setPreview(false)}
          steps={[{ visual: "newBadge", title: draft.title, body: draft.summary, bullets: draft.slides.map((s) => s.title) }, ...draft.slides]} />
      )}

      {confirm !== null && current && (
        <div className="fixed inset-0 z-[60] grid place-items-center p-4">
          <div className="absolute inset-0 bg-ink/55 backdrop-blur-sm" onClick={() => setConfirm(null)} />
          <div role="dialog" aria-modal="true" className="anim-pop relative w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-pop">
            <p className="font-display text-3xl leading-tight">Enviar para {confirm.toLocaleString("pt-BR")} {confirm === 1 ? "pessoa" : "pessoas"}?</p>
            <p className="mt-2 text-sm text-ink-2">“{current.title}” vai por e-mail uma única vez. Não dá para desfazer depois que começar.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setConfirm(null)} className="min-h-11 rounded-full px-4 text-sm font-medium text-ink-2 hover:bg-surface-2">Cancelar</button>
              <button disabled={pending || confirm === 0} onClick={() => { setConfirm(null); act(async () => `Envio iniciado para ${await newsSendAllAction(current.id)} pessoas. Pode fechar esta tela.`); }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent px-5 text-sm font-medium text-accent-ink disabled:opacity-40"><Send className="size-4" /> Enviar agora</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
