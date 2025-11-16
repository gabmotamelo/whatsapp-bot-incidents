import { CONFIG } from "../config/config";
import { connectMongo } from "../database/mongo";
import { MessageModel } from "../database/messageModel";
import { IncidentAggregator } from "../incidents/incidentAggregator";

// ==================== Config por CLI/ENV ====================
const arg = (name: string, def?: string) => {
  const key = process.argv.find(a => a.startsWith(`--${name}=`));
  if (key) return key.split("=")[1];
  return process.env[name.toUpperCase()] ?? def;
};

// nº de “robôs” virtuais (senders)
const BOTS = parseInt(arg("bots", "20")!, 10);
// msgs por segundo global (distribui entre bots)
const QPS = parseFloat(arg("qps", "3")!);
// duração total (segundos)
const DURATION_SEC = parseInt(arg("duration", "180")!, 10);
// grupos de destino (vírgula-separado)
const defaultGroups = CONFIG.TARGET_GROUP_IDS.length
  ? CONFIG.TARGET_GROUP_IDS.join(",")
  : "120363404180064625@g.us";

const GROUPS = (arg("groups", defaultGroups)!)
  .split(",").map(s => s.trim()).filter(Boolean);

// probabilidade global de gerar um “incidente” (onda)
const INCIDENT_PROB_PER_TICK = parseFloat(arg("incidentProb", "0.18")!);
// tamanho médio de onda (mensagens)
const INCIDENT_WAVE_MEAN = parseInt(arg("incidentWaveMean", "8")!, 10);

// ==================== Fonts de texto ====================
const neutral = [
  "bom dia pessoal", "alguém viu meu gato?", "kkk boa", "valeu!", "boa tarde",
  "alguém tem furadeira pra emprestar?", "que calor hoje", "onde compro barato?",
  "show", "ok", "blz", "partiu jogo", "alguém indica encanador?", "pizza hoje?"
];

const ROUBO_FURTO = [
  "fui assaltado perto de casa", "roubaram meu carro ontem",
  "portão arrombado no condomínio", "bandidos levaram o celular do rapaz",
  "tentaram me assaltar na esquina", "suspeito rondando os carros"
];

const ACIDENTE_TRANSITO = [
  "acidente na avenida central", "moto caiu perto da escola",
  "ambulância no cruzamento", "trânsito parado por batida",
  "carro bateu no poste", "engavetamento na marginal"
];

const FALTA_ENERGIA = [
  "acabou a energia aqui na rua", "sem luz desde cedo",
  "transformador estourou agora", "luz piscando toda hora",
  "apagão no bairro inteiro", "fios caídos perto do mercado", "poste pegando fogo"
];

const FALTA_AGUA = [
  "sem água desde ontem", "cano estourado na esquina",
  "vazamento forte na calçada", "hidrômetro vazando", "abastecimento interrompido"
];

const QUEDA_ARVORE = [
  "árvore caiu na frente de casa", "galho enorme caiu no carro",
  "queda de árvore na rua principal", "árvore tombou em cima do poste",
  "galhada grande no meio da pista"
];

const SEQUESTRO = [
  "tentaram sequestrar uma moça", "sequestro relâmpago na avenida",
  "puxaram a pessoa pro carro", "suspeita de rapto aqui perto"
];

type Cat = "NENHUM" | "ROUBO_FURTO" | "ACIDENTE_TRANSITO" | "FALTA_ENERGIA" | "FALTA_AGUA" | "QUEDA_ARVORE" | "SEQUESTRO";

const catPhrases: Record<Cat, string[]> = {
  NENHUM: neutral,
  ROUBO_FURTO,
  ACIDENTE_TRANSITO,
  FALTA_ENERGIA,
  FALTA_AGUA,
  QUEDA_ARVORE,
  SEQUESTRO
};

// pesos globais para categorias quando gerar incidente
const incidentWeights: [Cat, number][] = [
  ["FALTA_ENERGIA", 3],
  ["ACIDENTE_TRANSITO", 3],
  ["ROUBO_FURTO", 2],
  ["FALTA_AGUA", 1.5],
  ["QUEDA_ARVORE", 1.2],
  ["SEQUESTRO", 0.5],
];

function pickWeighted<T>(pairs: [T, number][]): T {
  const sum = pairs.reduce((a, [,w]) => a + w, 0);
  let r = Math.random() * sum;
  for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; }
  return pairs[0][0];
}

function pick<T>(arr: T[]) { return arr[Math.floor(Math.random() * arr.length)]; }
function nowSec() { return Math.floor(Date.now() / 1000); }

// ==================== Estado dos “robôs” ====================
type BotState = {
  sender: string;
  // onda de incidente em andamento?
  wave?: {
    groupId: string;
    category: Exclude<Cat, "NENHUM">;
    remaining: number;
    spacingSec: number; // intervalo curto dentro da onda
    nextAt: number;     // epoch sec
  };
  nextAt: number; // próximo envio livre
};

const bots: BotState[] = [];

// ==================== Persistência ====================
async function postMessage(groupId: string, sender: string, text: string, category: Cat | null, ts: number) {
  const messageId = `${ts}-${Math.random().toString(36).slice(2, 8)}`;
  const date = new Date(ts * 1000);

  await MessageModel.create({
    messageId,
    groupId,
    sender,
    text,
    category: category ?? "NENHUM",
    timestamp: ts,
    date,
    source: "traffic-gen",
  });

  await IncidentAggregator.instance().ingest({
    groupId,
    messageId,
    sender,
    text,
    timestamp: ts,
    category,
  });
}

// ==================== Loop principal ====================
async function main() {
  await connectMongo();

  // inicializa N bots
  for (let i = 0; i < BOTS; i++) {
    bots.push({
      sender: `5511999${(100000 + i).toString().slice(1)}@lid`,
      nextAt: nowSec()
    });
  }

  console.log(`🚦 Traffic Generator iniciado:
  - Bots: ${BOTS}
  - QPS: ${QPS} (aprox.)
  - Duração: ${DURATION_SEC}s
  - Grupos: ${GROUPS.join(", ")}
  - Prob. de incidente por tick: ${INCIDENT_PROB_PER_TICK}
  `);

  const start = Date.now();
  const endAt = start + DURATION_SEC * 1000;

  // tick a cada ~100ms; envia ~QPS msgs/s (distribuídas)
  const TICK_MS = 100;
  const MSGS_PER_TICK = QPS / (1000 / TICK_MS);

  let backlog = 0;
  let sent = 0;

  const timer = setInterval(async () => {
    const now = Date.now();
    if (now >= endAt) {
      clearInterval(timer);
      console.log(`✅ Encerrado. Mensagens enviadas: ${sent}`);
      process.exit(0);
    }

    backlog += MSGS_PER_TICK;

    // chance de iniciar uma “onda de incidente”
    if (Math.random() < INCIDENT_PROB_PER_TICK) {
      const bot = pick(bots);
      if (!bot.wave) {
        bot.wave = {
          groupId: pick(GROUPS),
          category: pickWeighted(incidentWeights),
          remaining: Math.max(5, Math.round(INCIDENT_WAVE_MEAN + (Math.random() * 4 - 2))), // ~8 ± 2
          spacingSec: 5 + Math.floor(Math.random() * 4), // 5–8s
          nextAt: nowSec() + 1
        };
      }
    }

    while (backlog >= 1) {
      backlog -= 1;
      const bot = pick(bots);
      const ts = nowSec();

      // se tem onda em andamento e está na hora, manda msg da onda
      if (bot.wave && ts >= bot.wave.nextAt && bot.wave.remaining > 0) {
        const cat = bot.wave.category;
        const text = pick(catPhrases[cat]);
        await postMessage(bot.wave.groupId, bot.sender, text, cat, ts);
        sent++;

        bot.wave.remaining -= 1;
        bot.wave.nextAt = ts + bot.wave.spacingSec;

        if (bot.wave.remaining <= 0) bot.wave = undefined;
        continue;
      }

      // caso contrário, manda “barulho” aleatório
      const groupId = pick(GROUPS);
      const text = pick(neutral);
      await postMessage(groupId, bot.sender, text, "NENHUM", ts);
      sent++;
    }
  }, TICK_MS);
}

main().catch((e) => {
  console.error("❌ Traffic generator falhou:", e);
  process.exit(1);
});
