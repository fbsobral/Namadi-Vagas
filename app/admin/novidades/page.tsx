import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getUserId, getViewer, isAdminViewer } from "@/lib/auth";
import { listAnnouncements } from "@/lib/db";
import { ensureNewsDrafts } from "@/lib/news";
import { mailConfigured } from "@/lib/mailer";
import { Logo } from "@/components/logo";
import { NewsAdmin } from "@/components/news-admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Novidades — Namadi Vagas", robots: { index: false } };

export default async function AdminNewsPage() {
  if (!(await getUserId())) redirect("/sign-in");
  const viewer = await getViewer();
  if (!isAdminViewer(viewer)) notFound();
  await ensureNewsDrafts();
  const items = await listAnnouncements();

  return (
    <div className="relative z-10 min-h-dvh">
      <header className="pt-safe sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <Link href="/dashboard" className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-2 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="size-4" /> Painel</Link>
          <nav className="flex gap-1 text-sm sm:ml-2">
            <Link href="/admin" className="rounded-full px-3 py-1.5 text-ink-3 hover:text-ink">IA</Link>
            <span className="rounded-full bg-ink px-3 py-1.5 text-bg">Novidades</span>
          </nav>
          <span className="ml-auto"><Logo size={24} /></span>
        </div>
      </header>
      <main className="pb-safe mx-auto max-w-6xl px-4 pt-6 pb-24 sm:px-6 sm:pt-10">
        <p className="text-xs font-medium tracking-wider text-accent uppercase">Administração</p>
        <h1 className="font-display mt-1 text-4xl leading-none sm:text-6xl">Novidades</h1>
        <p className="mt-3 max-w-2xl text-ink-2">Os rascunhos ficam só aqui. Ao publicar, quem entrar no painel vê o slider de novidades uma vez. O e-mail para todos é um passo separado, enviado uma única vez por novidade.</p>
        <NewsAdmin initial={items} mailReady={mailConfigured()} adminEmail={viewer?.email ?? null} />
      </main>
    </div>
  );
}
