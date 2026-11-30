// Nina, a assistente do Namadi (client-safe): tipos da conversa e do protocolo de streaming.

export const ASSISTANT_NAME = "Nina";

export type ChatJob = { id: string; title: string; company: string; location: string | null; fit: number | null; favorite: boolean; search: string | null; color: string | null };
export type ChatNav = { href: string; label: string };
export type ChatItem = {
  id: string;
  role: "user" | "assistant";
  text: string;
  jobs?: ChatJob[];
  navs?: ChatNav[];
  replies?: string[]; // próximas perguntas sugeridas
  error?: boolean;
  at: number;
};

/** Eventos que a rota /api/assistant manda, um JSON por linha. */
export type ChatEvent =
  | { t: "status"; text: string }
  | { t: "delta"; text: string }
  | { t: "jobs"; jobs: ChatJob[] }
  | { t: "nav"; nav: ChatNav; auto: boolean }
  | { t: "ui"; action: "guide" | "new_search"; id?: string }
  | { t: "refresh" }
  | { t: "done"; item: ChatItem }
  | { t: "error"; text: string };

/** Linha final com próximas perguntas: ">> pergunta 1 | pergunta 2". */
export function splitReplies(text: string): { body: string; replies: string[] } {
  const lines = text.replace(/\s+$/, "").split("\n");
  const i = lines.findIndex((l) => l.trim().startsWith(">>"));
  if (i < 0) return { body: text.trim(), replies: [] };
  const replies = lines.slice(i).join(" ").replace(/^\s*>>\s*/, "").split("|").map((s) => s.replace(/>>/g, "").trim()).filter(Boolean).slice(0, 3);
  return { body: lines.slice(0, i).join("\n").trim(), replies };
}
