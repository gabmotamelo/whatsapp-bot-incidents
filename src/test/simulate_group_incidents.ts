import "dotenv/config";
import { connectMongo } from "../database/mongo";
import { MessageModel } from "../database/messageModel";
import { IncidentAggregator } from "../incidents/incidentAggregator";

// util
const nowSec = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function main() {
  await connectMongo();

  const groupId = "120363404180064625@g.us";
  const senders = [
    "5511990001111@lid", "5511990002222@lid", "5511990003333@lid",
    "5511990004444@lid", "5511990005555@lid"
  ];

  // 1) “Barulho” inicial (NENHUM)
  const chatter = [
    "bom dia pessoal ☀️",
    "alguém viu meu gato?",
    "kkk boa 😂",
    "quem vai no churrasco amanhã?",
  ];

  // 2) Incidente (ex.: FALTA_ENERGIA)
  const blackout = [
    "acabou a energia aqui na rua",
    "sem luz desde cedo",
    "transformador estourou agora",
    "luz piscando toda hora",
    "apagão no bairro inteiro",
  ];

  // 3) Mensagens neutras no meio
  const neutral = [
    "alguém tem furadeira pra emprestar?",
    "boa tarde grupo!",
    "valeu pela ajuda 👏",
  ];

  let ts = nowSec();

  // helper pra registrar mensagem como se viesse do bot/whatsapp
  async function push(text: string, category: string | null, senderIdx = 0, addSec = 5) {
    ts += addSec;
    const msgId = `${ts}-${Math.random().toString(36).slice(2, 8)}`;
    const sender = senders[senderIdx % senders.length];
    const date = new Date(ts * 1000);

    // salva na collection messages
    await MessageModel.create({
      messageId: msgId,
      groupId,
      sender,
      text,
      category: category ?? "NENHUM", // mantenha coerência com seu histórico
      timestamp: ts,
      date,
      source: "simulator",
    });

    // alimenta o agregador (é isso que seu bot fará no fluxo real)
    await IncidentAggregator.instance().ingest({
      groupId,
      messageId: msgId,
      sender,
      text,
      timestamp: ts,
      category,
    });
  }

  // Simula conversa:
  // 1) barulho
  for (let i = 0; i < chatter.length; i++) {
    await push(chatter[i], null, i);
  }

  // 2) começo do incidente (pessoas diferentes falando de energia)
  for (let i = 0; i < blackout.length; i++) {
    await push(blackout[i], "FALTA_ENERGIA", i, 10);
  }

  // 3) neutral no meio
  for (let i = 0; i < neutral.length; i++) {
    await push(neutral[i], null, i, 6);
  }

  // 4) reforço do incidente
  await push("fios caídos perto do mercado", "FALTA_ENERGIA", 2, 8);
  await push("poste pegando fogo 😱", "FALTA_ENERGIA", 3, 6);

  console.log("✅ Simulação concluída. Confira a coleção `incidents`.");
  process.exit(0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
