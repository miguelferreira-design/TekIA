// Voz dos professores (ElevenLabs).
// Só funciona para quem tem plano que inclui voz. A chave fica só no Netlify:
//   ELEVENLABS_API_KEY -> chave do ElevenLabs (obrigatória)
//   VOZ_HOMEM          -> (opcional) ID da voz masculina. Se faltar, procura a voz "Leonardo"
//   VOZ_MULHER         -> (opcional) ID da voz feminina. Se faltar, procura a voz "Amanda"
//   VOZ_MODELO         -> (opcional) padrão: eleven_flash_v2_5 (mais barato e rápido)
//   VOZ_PLANOS         -> (opcional) planos com voz, separados por vírgula. Padrão: todos os planos

const SB_URL = process.env.SB_URL || "https://mvgqsrdwwivlnrprruxf.supabase.co";
const SB_KEY = process.env.SB_KEY || "sb_publishable_R0HggDLNBXmJFtSGxi5yuw_IufufXqV";
const PLANOS = (process.env.VOZ_PLANOS || "gratis,basica,experiente,familia").split(",").map((s) => s.trim());
const MULHERES = ["bia", "nina", "dani", "marina"];
const MODELO = process.env.VOZ_MODELO || "eleven_flash_v2_5";
const cache = {};

const resp = (status, obj) => ({
  statusCode: status,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(obj),
});

async function acharVoz(nome, idFixo) {
  if (idFixo) return idFixo;
  if (cache[nome]) return cache[nome];
  const r = await fetch("https://api.elevenlabs.io/v2/voices?page_size=100&search=" + encodeURIComponent(nome), {
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY },
  });
  if (!r.ok) throw new Error("voices " + r.status);
  const j = await r.json();
  const v = (j.voices || []).find((x) => String(x.name || "").toLowerCase().includes(nome.toLowerCase()));
  if (!v) throw new Error("voz_nao_encontrada:" + nome);
  cache[nome] = v.voice_id;
  return v.voice_id;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return resp(405, { erro: "metodo" });
  if (!process.env.ELEVENLABS_API_KEY) return resp(501, { erro: "sem_chave" });

  const h = event.headers || {};
  const auth = h.authorization || h.Authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return resp(401, { erro: "sem_login" });

  let uid;
  try {
    const r = await fetch(SB_URL + "/auth/v1/user", { headers: { apikey: SB_KEY, Authorization: "Bearer " + token } });
    if (!r.ok) return resp(401, { erro: "login_invalido" });
    uid = (await r.json()).id;
    if (!uid) return resp(401, { erro: "login_invalido" });
  } catch (e) {
    return resp(502, { erro: "supabase" });
  }

  let plano = "gratis";
  try {
    const r = await fetch(SB_URL + "/rest/v1/profiles?id=eq." + encodeURIComponent(uid) + "&select=plano", {
      headers: { apikey: SB_KEY, Authorization: "Bearer " + token },
    });
    if (r.ok) {
      const a = await r.json();
      if (a[0] && a[0].plano) plano = a[0].plano;
    }
  } catch (e) {}
  if (!PLANOS.includes(plano)) return resp(402, { erro: "sem_plano_voz" });

  let b;
  try { b = JSON.parse(event.body || "{}"); } catch (e) { return resp(400, { erro: "corpo" }); }
  const texto = String(b.text || "").replace(/\s+/g, " ").trim().slice(0, 700);
  const prof = String(b.prof || "").toLowerCase().slice(0, 40);
  if (!texto) return resp(400, { erro: "sem_texto" });

  try {
    const mulher = MULHERES.includes(prof);
    const id = await acharVoz(mulher ? "Amanda" : "Leonardo", mulher ? process.env.VOZ_MULHER : process.env.VOZ_HOMEM);
    const r = await fetch(
      "https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(id) + "?output_format=mp3_44100_64",
      {
        method: "POST",
        headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "content-type": "application/json" },
        body: JSON.stringify({ text: texto, model_id: MODELO, language_code: "pt" }),
        signal: AbortSignal.timeout(20000),
      }
    );
    if (!r.ok) {
      console.error("ElevenLabs", r.status, (await r.text()).slice(0, 300));
      return resp(502, { erro: "voz" });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    return resp(200, { audio: buf.toString("base64") });
  } catch (e) {
    console.error("voz", String(e).slice(0, 200));
    return resp(502, { erro: "voz" });
  }
};
