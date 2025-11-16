import "dotenv/config";
import { CONFIG } from "../config/config";
import { connectMongo } from "../database/mongo";
import { MessageModel } from "../database/messageModel";
import { IncidentModel } from "../database/incidentModel";
import { IncidentAggregator } from "../incidents/incidentAggregator";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

async function main() {
  await connectMongo();

  const groupId = CONFIG.TEST_GROUP_ID ?? "120363404180064625@g.us";
  const senders = [
    "5511990001111@lid", "5511990002222@lid", "5511990003333@lid",
    "5511990004444@lid", "5511990005555@lid"
  ];

  // Limpeza opcional do que foi gerado por este sandbox (comente se não quiser)
  await MessageModel.deleteMany({ source: "sandbox" });
  // Não apaga seus incidentes reais; apenas os desta sessão, se quiser:
  // await IncidentModel.deleteMany({ groupId });

  // 1) “barulho” (nenhum incidente)
  const chatter = [
    "bom dia pessoal ☀️",
    "alguém viu meu gato?",
    "kkk boa 😂",
    "quem vai no churrasco amanhã?",
  ];

  // 2) segmento de FALTA_ENERGIA
  const blackout = [
    "acabou a energia aqui na rua",
    "sem luz desde cedo",
    "transformador estourou agora",
    "luz piscando toda hora",
    "apagão no bairro inteiro",
    "fios caídos perto do mercado",
    "poste pegando fogo 😱"
  ];

  // 3) outro segmento (ACIDENTE_TRANSITO) para validar múltiplos incidentes
  const traffic = [
    "acidente na avenida central",
    "moto caiu perto da escola",
    "ambulância no cruzamento",
    "trânsito parado por batida",
    "carro bateu no poste"
  ];

  let ts = nowSec();

  // helper para registrar mensagem + alimentar agregador
  async function push(text: string, category: string | null, senderIdx = 0, addSec = 5) {
    ts += addSec;
    const msgId = `${ts}-${Math.random().toString(36).slice(2, 8)}`;
    const sender = senders[senderIdx % senders.length];
    const date = new Date(ts * 1000);

    await MessageModel.create({
      messageId: msgId,
      groupId,
      sender,
      text,
      category: category ?? "NENHUM",
      timestamp: ts,
      date,
      source: "sandbox",
    });

    await IncidentAggregator.instance().ingest({
      groupId,
      messageId: msgId,
      sender,
      text,
      timestamp: ts,
      category,
    });
  }

  // Simula conversa
  for (let i = 0; i < chatter.length; i++) {
    await push(chatter[i], null, i, 3);
  }

  for (let i = 0; i < blackout.length; i++) {
    await push(blackout[i], "FALTA_ENERGIA", i, 8);
  }

  for (let i = 0; i < 3; i++) {
    await push("alguém tem furadeira?", null, i, 6);
  }

  for (let i = 0; i < traffic.length; i++) {
    await push(traffic[i], "ACIDENTE_TRANSITO", i, 7);
  }

  // pequena espera para qualquer operação assíncrona pendente
  await sleep(300);

  // Mostra os últimos incidentes identificados
  const last = await IncidentModel.find({ groupId })
    .sort({ lastMessageAt: -1 })
    .limit(5)
    .lean();

  console.log("\n===== INCIDENTES RECENTES =====");
  for (const inc of last) {
    console.log({
      status: inc.status,
      category: inc.category,
      confidence: inc.confidence,
      firstMessageAt: inc.firstMessageAt,
      lastMessageAt: inc.lastMessageAt,
      messageCount: inc.messageCount,
      uniqueSenders: inc.uniqueSenders,
      votesByCategory: inc.votesByCategory,
      hintsByCategory: inc.hintsByCategory,
    });
  }

  process.exit(0);
}

main().catch(err => {
  console.error("❌ Sandbox falhou:", err);
  process.exit(1);
});
