import "server-only";
import * as q from "./db";
import { renderNews } from "./email";
import { appUrl, sendMail } from "./mailer";
import { signUnsub } from "./unsub";
import type { Announcement } from "./news-shared";
import { NEWS_DRAFTS } from "./news-drafts";

export type Recipient = { userId: string; email: string; firstName: string | null };

let seeded = false;
/** Garante que os rascunhos escritos no código existem no banco (uma vez por processo). */
export async function ensureNewsDrafts() {
  if (seeded) return;
  await q.seedAnnouncements(NEWS_DRAFTS);
  seeded = true;
}

const unsubUrl = (userId: string) => `${appUrl()}/api/unsubscribe?n=${encodeURIComponent(userId)}&t=${signUnsub(`n:${userId}`)}`;

/** Todas as pessoas com conta (e-mail principal verificado), menos quem pediu para não receber novidades. */
export async function newsRecipients(): Promise<Recipient[]> {
  const { clerkClient } = await import("@clerk/nextjs/server");
  const client = await clerkClient();
  const out: Recipient[] = [];
  const seen = new Set<string>();
  const optOut = await q.newsOptOuts();
  for (let offset = 0; offset < 50_000; offset += 100) {
    const page = await client.users.getUserList({ limit: 100, offset, orderBy: "+created_at" });
    for (const u of page.data) {
      const e = u.emailAddresses.find((x) => x.id === u.primaryEmailAddressId && x.verification?.status === "verified");
      const email = e?.emailAddress.toLowerCase();
      if (!email || seen.has(email) || optOut.has(u.id) || u.banned || u.locked) continue;
      seen.add(email);
      out.push({ userId: u.id, email, firstName: u.firstName });
    }
    if (page.data.length < 100) break;
  }
  return out;
}

const mail = (a: Announcement, r: Recipient, test = false) => {
  const m = renderNews({ ...a, firstName: r.firstName, appUrl: appUrl(), unsubscribeUrl: unsubUrl(r.userId), test });
  const u = unsubUrl(r.userId);
  return sendMail({ to: r.email, ...m, headers: { "List-Unsubscribe": `<${u}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
};

export const sendNewsTest = (a: Announcement, r: Recipient) => mail(a, r, true);

/**
 * Envia para todo mundo, um por vez com um respiro (limite de taxa do Resend), contando sucesso e falha.
 * Quem chama já "travou" o envio (claimAnnouncementEmail), então nunca dispara duas vezes.
 */
export async function sendNewsToAll(a: Announcement, list: Recipient[], gapMs = Number(process.env.NEWS_SEND_GAP_MS ?? 600)) {
  let ok = 0;
  for (const r of list) {
    try { await mail(a, r); ok++; await q.bumpAnnouncementEmail(a.id, true); }
    catch (e) { console.error("[novidades] falhou para um destinatário:", e instanceof Error ? e.message : e); await q.bumpAnnouncementEmail(a.id, false); }
    if (gapMs) await new Promise((res) => setTimeout(res, gapMs));
  }
  await q.finishAnnouncementEmail(a.id, ok > 0 || list.length === 0 ? "sent" : "error");
}
