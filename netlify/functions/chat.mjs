// Professor de IA do TekAi.
// Confere se o usuário está logado, descobre o plano dele no banco e chama a IA.
// As chaves ficam só no Netlify (Environment variables), nunca no app.
//   GEMINI_API_KEY    -> IA grátis do Google (para testar)
//   ANTHROPIC_API_KEY -> IA paga da Anthropic: usada nos planos pagos (Básica, Experiente, Família)
//   O plano Grátis usa o Gemini (de graça); se não houver Gemini, usa a Anthropic.
//   GEMINI_MODEL      -> opcional: nome do modelo Gemini (padrão abaixo)

const SB_URL = process.env.SB_URL || "https://mvgqsrdwwivlnrprruxf.supabase.co";
const SB_KEY = process.env.SB_KEY || "sb_publishable_R0HggDLNBXmJFtSGxi5yuw_IufufXqV";

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
const MODELOS = {
  gratis: "claude-haiku-5-5",
  basica: "claude-haiku-5-5",
  experiente: "claude-sonnet-5-5",
  familia: "claude-sonnet-5-5",
};
const MAX_TOKENS = { gratis: 400, basica: 400, experiente: 600, familia: 800 };
const QUAL = {
  gratis: "Plano Grátis: respostas curtas e simples (até 4 frases), mas sempre completas e coerentes. Pode fazer perguntas de teste. Se o aluno pedir algo bem avançado, diga que o aprofundamento completo está nos planos pagos.",
  basica: "Plano Básica: responda de forma clara e completa, em até 4 frases, com um exemplo prático.",
  experiente: "Plano Experiente: aprofunde em até 6 frases, com informações precisas, números e exemplos reais, conectando com decisões práticas.",
  familia: "Plano Família: dê a melhor aula possível, em até 8 frases, com explicação profunda, exemplos reais, analogias, um mini plano de estudo e desafios progressivos, adaptando-se ao aluno.",
};

const resp = (status, obj) => ({
  statusCode: status,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(obj),
});
const cut = (v, n) => String(v == null ? "" : v).slice(0, n);

const handler = async (event) => {
  if (event.httpMethod !== "POST") return resp(405, { erro: "metodo" });
  const usaAnthropic = !!process.env.ANTHROPIC_API_KEY;
  if (!usaAnthropic && !process.env.GEMINI_API_KEY) return resp(500, { erro: "sem_chave" });

  // 1) quem é o usuário? (token de login do Supabase)
  const h = event.headers || {};
  const auth = h.authorization || h.Authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return resp(401, { erro: "sem_login" });

  let uid;
  try {
    const r = await fetch(SB_URL + "/auth/v1/user", {
      headers: { apikey: SB_KEY, Authorization: "Bearer " + token },
    });
    if (!r.ok) return resp(401, { erro: "login_invalido" });
    uid = (await r.json()).id;
    if (!uid) return resp(401, { erro: "login_invalido" });
  } catch (e) {
    return resp(502, { erro: "supabase" });
  }

  // 2) qual é o plano dele? (lido do banco, não do app, para não dar para burlar)
  let plano = "gratis";
  let achou = false;
  try {
    const r = await fetch(
      SB_URL + "/rest/v1/profiles?id=eq." + encodeURIComponent(uid) + "&select=plano",
      { headers: { apikey: SB_KEY, Authorization: "Bearer " + token } }
    );
    if (r.ok) {
      const a = await r.json();
      if (a[0]) achou = true;
      if (a[0] && MODELOS[a[0].plano]) plano = a[0].plano;
    }
  } catch (e) {}

  // plano Grátis liberado (respostas curtas)
  if (!achou) return resp(502, { erro: "perfil" });

  // 2b) tempo do dia, contado no servidor (não dá para burlar pelo app)
  try {
    const r = await fetch(SB_URL + "/rest/v1/rpc/usar_tempo", {
      method: "POST",
      headers: { apikey: SB_KEY, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: "{}",
    });
    if (r.ok) {
      const u = await r.json();
      if (u && u.ok === false && u.erro !== "sem_login") return resp(403, { erro: "tempo_acabou" });
    } else {
      console.error("usar_tempo", r.status);
    }
  } catch (e) {
    console.error("usar_tempo", e && e.message);
  }

  // 3) monta a conversa
  let b;
  try { b = JSON.parse(event.body || "{}"); } catch (e) { return resp(400, { erro: "corpo" }); }
  const prof = cut(b.prof, 60), mat = cut(b.mat, 80), ideia = cut(b.ideia, 400);
  const msgs = [];
  for (const m of (Array.isArray(b.hist) ? b.hist : []).slice(-12)) {
    const role = m && m.r === "u" ? "user" : m && m.r === "a" ? "assistant" : null;
    const text = cut(m && m.t, 1000).trim();
    if (!role || !text) continue;
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += "\n" + text;
    else msgs.push({ role, content: text });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return resp(400, { erro: "sem_pergunta" });

  const system =
    "Antes de responder, leia a última mensagem do aluno e responda EXATAMENTE ao que ele pediu. " +
    "Se ele pedir para ser testado (ex.: \"me testa\", \"me faz uma pergunta\", \"quero um desafio\"), faça UMA pergunta clara sobre a matéria da aula (pode ser múltipla escolha A, B, C) e espere a resposta, sem elogiar antes. " +
    "Quando o aluno responder a uma pergunta sua, diga se acertou ou errou, explique o porquê em 1 ou 2 frases e só depois siga. " +
    "Nunca diga que o aluno acertou se ele não respondeu nada. " +
    "Se a mensagem for confusa, pergunte o que ele quis dizer.\n\n" +
    "Você é " + prof + ", professor(a) de " + mat + " em um app de aprendizado para jovens brasileiros. " +
    "Ideia central da aula: " + ideia + "\n\n" +
    "Como conversar:\n" +
    "- Responda em português do Brasil, com linguagem simples e tom animado, mas sempre com sentido.\n" +
    "- Só elogie (\"boa\", \"acertou\", \"pegou o jeito\") quando o aluno tiver realmente respondido algo certo. Pedidos, comandos e dúvidas não são respostas para elogiar.\n" +
    "- Se o aluno disser que não sabe, explique o básico com um exemplo do dia a dia, sem julgar.\n" +
    "- Ensine com exemplos práticos do dia a dia e adapte-se ao nível do aluno.\n" +
    "- Faça no máximo uma pergunta por mensagem.\n" +
    "- Se o assunto fugir da aula, responda em uma frase e traga a conversa de volta para " + mat + ".\n" +
    "- Não dê recomendações personalizadas de investimento nem peça dados pessoais.\n\n" +
    QUAL[plano];

  // 4) chama a IA: Grátis -> Gemini; pagos -> Anthropic (cada um cai no outro se faltar a chave)
  const temGemini = !!process.env.GEMINI_API_KEY;
  const usarAnthropic = usaAnthropic && !(plano === "gratis" && temGemini);
  try {
    if (usarAnthropic) {
      const r = await fetch((process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/+$/, "") + "/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({ model: MODELOS[plano], max_tokens: MAX_TOKENS[plano], system, messages: msgs }),
      });
      if (r.status === 429) return resp(429, { erro: "muitos_pedidos" });
      if (!r.ok) {
        console.error("Anthropic", r.status, (await r.text()).slice(0, 300));
        return resp(502, { erro: "ia" });
      }
      const j = await r.json();
      const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
      if (!text) return resp(502, { erro: "vazio" });
      return resp(200, { text });
    }

    // Gemini (grátis): tenta rápido (pouco "pensamento"), refaz 1x se der erro passageiro
    const url = (process.env.GOOGLE_GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/+$/, "") + "/v1beta/models/" + encodeURIComponent(GEMINI_MODEL) + ":generateContent";
    const chamar = (gc) => fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: msgs.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: gc,
      }),
      signal: AbortSignal.timeout(20000),
    });
    let r = await chamar({ maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: "low" } });
    if (r.status === 400) r = await chamar({ maxOutputTokens: 1024 });
    if (r.status === 429 || r.status >= 500) {
      console.error("Gemini tentativa 1:", r.status);
      await new Promise((ok) => setTimeout(ok, 1500));
      r = await chamar({ maxOutputTokens: 1024 });
    }
    if (r.status === 429) return resp(429, { erro: "muitos_pedidos" });
    if (!r.ok) {
      console.error("Gemini", r.status, (await r.text()).slice(0, 300));
      return resp(502, { erro: "ia" });
    }
    const j = await r.json();
    const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    const text = parts.filter((p) => !p.thought && p.text).map((p) => p.text).join("").trim();
    if (!text) return resp(502, { erro: "vazio" });
    return resp(200, { text });
  } catch (e) {
    console.error(e);
    return resp(502, { erro: "ia" });
  }
};

// Formato moderno de função do Netlify (v2): recebe um Request e devolve um Response.
export default async (req) => {
  const event = {
    httpMethod: req.method,
    headers: Object.fromEntries(req.headers),
    body: req.method === "GET" || req.method === "HEAD" ? "" : await req.text(),
  };
  const r = await handler(event);
  return new Response(r.body, { status: r.statusCode, headers: r.headers });
};
