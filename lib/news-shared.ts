// Novidades da plataforma (client-safe): anúncios com slides, publicados pelo admin e mostrados como slider e e-mail.
import type { VisualKey } from "./onboarding";

export type NewsSlide = {
  title: string;
  body: string;
  bullets: string[];
  visual: VisualKey | null; // mini-tela animada dos guias
  cta: { label: string; href: string } | null;
};

export type Announcement = {
  id: string;
  title: string;
  summary: string; // abertura do e-mail e do slider
  slides: NewsSlide[];
  status: "draft" | "published" | "archived";
  created_at: number;
  updated_at: number;
  published_at: number | null;
  email_status: "idle" | "sending" | "sent" | "error";
  email_total: number;
  email_sent: number;
  email_failed: number;
  emailed_at: number | null;
};

/** Destinos permitidos para o botão de cada slide (só telas do próprio app). */
export const NEWS_LINKS = [
  { href: "/dashboard", label: "Todas as vagas" },
  { href: "/dashboard?o=fit", label: "Vagas por compatibilidade" },
  { href: "/dashboard?v=board", label: "Candidaturas (Kanban)" },
  { href: "/dashboard/curriculo", label: "Meus currículos" },
  { href: "/dashboard/linkedin", label: "Perfil do LinkedIn" },
] as const;

export const isNewsLink = (h: unknown): h is string => typeof h === "string" && NEWS_LINKS.some((l) => l.href === h);

/** Chave de "visto" do slider de uma novidade (guardada junto com os guias vistos). */
export const newsSeenKey = (id: string) => `news:${id}`;
export const isNewsSeenKey = (s: unknown): s is string => typeof s === "string" && /^news:[a-z0-9-]{1,60}$/.test(s);
