// Recebe os avisos de pagamento da Kiwify e atualiza o plano do aluno.
// Segredos ficam só no Netlify (Environment variables), nunca no app:
//   KIWIFY_TOKEN    -> o "Token" que você coloca no webhook da Kiwify
//   SB_SERVICE_KEY  -> chave secreta do Supabase (service role / secret key)
const crypto = require("crypto");

const SB_URL = process.env.SB_URL || "https://mvgqsrdwwivlnrprruxf.supabase.co";

// ID de cada produto na Kiwify -> plano do TekAi
const PRODUTOS = {
  "359eb7e0-effb-11f1-840b-af7fa3de656d": "basica",
  "5788aa00-effb-11f1-9d28-bb34ae7e9bc5": "experiente",
  "687ae3f0-effb-11f1-99ac-311c0d5e1fe8": "familia",
};

const ATIVAR = ["order_approved", "compra_aprovada", "subscription_renewed", "subscription_renewal"];
const DESATIVAR = [
  "order_refunded", "compra_reembolsada", "refunded", "chargeback",
  "subscription_canceled", "subscription_late",
];

const resp = (status, obj) => ({
  statusCode: status,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(obj),
});

function assinaturaValida(raw, event) {
  const token = process.env.KIWIFY_TOKEN;
  if (!token) return false;
  const h = event.headers || {};
  const q = event.queryStringParameters || {};
  const recebida = String(q.signature || h["x-kiwify-signature"] || "").trim().toLowerCase();
  if (!recebida) return false;
  const esperada = crypto.createHmac("sha1", token).update(raw).digest("hex");
  const a = Buffer.from(recebida), b = Buffer.from(esperada);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function descobrirPlano(d) {
  const p = d.Product || d.product || {};
  const porId = PRODUTOS[String(p.product_id || p.id || d.product_id || "")];
  if (porId) return porId;
  const nome = String(p.product_name || p.name || d.product_name || "").toLowerCase();
  if (/fam[ií]lia/.test(nome)) return "familia";
  if (/experiente/.test(nome)) return "experiente";
  if (/b[aá]sica/.test(nome)) return "basica";
  return null;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return resp(405, { erro: "metodo" });
  if (!process.env.KIWIFY_TOKEN || !process.env.SB_SERVICE_KEY) return resp(500, { erro: "sem_config" });

  const raw = Buffer.from(event.body || "", event.isBase64Encoded ? "base64" : "utf8");
  if (!assinaturaValida(raw, event)) {
    console.error("Kiwify: assinatura inválida");
    return resp(401, { erro: "assinatura" });
  }

  let b;
  try { b = JSON.parse(raw.toString("utf8") || "{}"); } catch (e) { return resp(400, { erro: "corpo" }); }
  const d = b && typeof b.body === "object" && b.body ? b.body : b;

  const evento = String(d.webhook_event_type || d.event || d.trigger || "").toLowerCase();
  const cli = d.Customer || d.customer || {};
  const email = String(cli.email || d.customer_email || "").trim().toLowerCase();

  let plano;
  if (ATIVAR.includes(evento)) {
    const st = String(d.order_status || "paid").toLowerCase();
    if (evento === "order_approved" && st !== "paid" && st !== "approved") return resp(200, { ignorado: "status" });
    plano = descobrirPlano(d);
    if (!plano) {
      console.error("Kiwify: produto desconhecido", JSON.stringify(d.Product || {}).slice(0, 200));
      return resp(200, { ignorado: "produto_desconhecido" });
    }
  } else if (DESATIVAR.includes(evento)) {
    plano = "gratis";
  } else {
    return resp(200, { ignorado: "evento" });
  }

  if (!email || !email.includes("@")) {
    console.error("Kiwify: evento sem e-mail", evento);
    return resp(200, { ignorado: "sem_email" });
  }

  try {
    const r = await fetch(SB_URL + "/rest/v1/assinaturas?on_conflict=email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: process.env.SB_SERVICE_KEY,
        Authorization: "Bearer " + process.env.SB_SERVICE_KEY,
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({ email, plano, status: evento, updated_at: new Date().toISOString() }),
    });
    if (!r.ok) {
      console.error("Supabase", r.status, (await r.text()).slice(0, 300));
      return resp(500, { erro: "banco" }); // a Kiwify tenta de novo
    }
  } catch (e) {
    console.error(e);
    return resp(500, { erro: "banco" });
  }
  return resp(200, { ok: true, plano });
};
