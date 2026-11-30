import { getUserId, getViewer } from "@/lib/auth";
import { clearThread, getThread } from "@/lib/db";
import { AiDisabledError } from "@/lib/ai-config";
import type { ChatEvent, ChatItem } from "@/lib/assistant-shared";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** A conversa salva (para retomar em qualquer tela ou aparelho). */
export async function GET() {
  const userId = await getUserId();
  if (!userId) return Response.json({ items: [] }, { status: 401 });
  return Response.json({ items: await getThread<ChatItem>(userId) });
}

/** "Nova conversa". */
export async function DELETE() {
  const userId = await getUserId();
  if (!userId) return Response.json({ ok: false }, { status: 401 });
  await clearThread(userId);
  return Response.json({ ok: true });
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : null);

/** Uma mensagem para a Nina: responde em streaming, um evento JSON por linha. */
export async function POST(req: Request) {
  const userId = await getUserId();
  if (!userId) return Response.json({ error: "Entre na sua conta." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { text?: unknown; page?: Record<string, unknown> } | null;
  const text = str(body?.text, 4000)?.trim();
  if (!text) return Response.json({ error: "Mensagem vazia." }, { status: 400 });
  const p = body?.page ?? {};
  const page = { path: str(p.path, 80) ?? undefined, searchId: str(p.searchId, 80), jobId: str(p.jobId, 80), view: str(p.view, 20) };
  const viewer = await getViewer();
  const { chat } = await import("@/lib/assistant");

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: ChatEvent) => { try { controller.enqueue(enc.encode(`${JSON.stringify(e)}\n`)); } catch { /* conexão fechada */ } };
      try {
        await chat(userId, { text, name: viewer?.firstName ?? null, page, signal: req.signal, emit });
      } catch (e) {
        emit({ t: "error", text: e instanceof AiDisabledError || e instanceof Error ? e.message : "Não consegui responder agora." });
      } finally {
        try { controller.close(); } catch { /* já fechada */ }
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
