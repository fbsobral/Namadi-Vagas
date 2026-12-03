// Rascunhos de novidades escritos junto com o código. Entram no banco como RASCUNHO (uma vez, pelo id);
// nada aparece para ninguém nem é enviado por e-mail até o admin revisar e publicar em /admin/novidades.
import type { NewsSlide } from "./news-shared";

export const NEWS_DRAFTS: { id: string; title: string; summary: string; slides: NewsSlide[] }[] = [
  {
    id: "2026-11-nina",
    title: "Conheça a Nina, sua estrategista de carreira",
    summary: "Agora dá para usar o Namadi conversando: a Nina conhece suas buscas, vagas, currículos e seu LinkedIn, e resolve as coisas por você.",
    slides: [
      {
        title: "Pergunte qualquer coisa",
        body: "“Quais vagas têm mais a ver comigo?”, “o que falta no meu currículo para Head de Produto?”, “como estão minhas candidaturas?”. A Nina olha seus dados e responde com estratégia, não com texto genérico.",
        bullets: ["Mostra as vagas como cartões clicáveis", "Sugere o próximo passo ao final de cada resposta"],
        visual: null,
        cta: null,
      },
      {
        title: "Peça e ela faz",
        body: "Criar uma busca, guardar uma vaga em Minhas candidaturas, mudar a etapa, checar a compatibilidade, escrever a carta de apresentação, trocar o currículo de uma busca ou te levar para a tela certa.",
        bullets: ["Atalho Ctrl/⌘ K em qualquer tela", "A conversa continua quando você troca de tela"],
        visual: "kanbanMove",
        cta: null,
      },
      {
        title: "Fale em vez de digitar",
        body: "Toque no microfone e fale: o próprio navegador transcreve. Você revisa o texto e envia.",
        bullets: [],
        visual: null,
        cta: { label: "Abrir o painel", href: "/dashboard" },
      },
    ],
  },
  {
    id: "2026-11-perfil-e-compatibilidade",
    title: "Seu perfil profissional chegou ao Namadi",
    summary: "O Namadi deixou de ser só um radar de vagas: agora ele também cuida do seu currículo, do seu LinkedIn e mostra o quanto cada vaga combina com você.",
    slides: [
      {
        title: "Um currículo para cada objetivo",
        body: "Você escolhe o cargo-alvo e o especialista analisa o currículo pensando nele: nota, pontos fortes e sugestões que você aceita, edita ou ignora.",
        bullets: ["Até 5 currículos, um para cada cargo-alvo", "“Adaptar um existente” cria uma versão nova a partir de outro", "“Refinar com a IA”: comente uma sugestão e receba uma versão nova"],
        visual: "cvTabs",
        cta: { label: "Ver meus currículos", href: "/dashboard/curriculo" },
      },
      {
        title: "Compatibilidade em cada vaga",
        body: "Toda vaga nova já chega com a porcentagem de compatibilidade com o currículo da busca. Dá para ordenar e filtrar por ela.",
        bullets: ["Verifique uma vaga ou várias de uma vez", "Cada busca usa o currículo que você escolher", "Na vaga, compare com outro currículo e gere a carta de apresentação"],
        visual: "fitBulk",
        cta: { label: "Ver vagas por compatibilidade", href: "/dashboard?o=fit" },
      },
      {
        title: "Seu LinkedIn, revisado",
        body: "Envie o PDF do perfil (ou cole o texto) e receba nota, títulos sugeridos, um “Sobre” reescrito, palavras-chave e um checklist para o cargo que você quer.",
        bullets: [],
        visual: "linkedinHeadline",
        cta: { label: "Analisar meu LinkedIn", href: "/dashboard/linkedin" },
      },
      {
        title: "Buscas mais certeiras e compartilháveis",
        body: "Filtre as empresas por modelo (B2B, B2C), porte e setor, e escolha o que cada pessoa pode fazer quando você compartilha uma busca.",
        bullets: ["Pode ver, pode editar ou pode gerenciar", "Reenvie o convite quando precisar", "Análises longas continuam em segundo plano enquanto você navega"],
        visual: "segments",
        cta: null,
      },
    ],
  },
];
