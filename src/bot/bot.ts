import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  DisconnectReason
} from "@whiskeysockets/baileys"
import qrcode from "qrcode-terminal"
import fs from "fs"
import { Boom } from "@hapi/boom"
import { logger } from "../utils/logger"
import { classifyNeighborhoodMessage } from "../ai/classifyNeighborhood"
import { connectMongo } from "../database/mongo"
import { MessageModel } from "../database/messageModel"
import { IncidentAggregator } from "../incidents/incidentAggregator";
import { closeStaleIncidents } from "../incidents/incidentCloser";

import { CONFIG } from "../config/config"

const AUTH_DIR = CONFIG.AUTH_DIR
const RESTART_DELAY_MS = 2000
const TARGET_GROUP_ID = CONFIG.TARGET_GROUP_IDS[0] ?? "120363404180064625@g.us"

async function start() {
  await connectMongo()
  
  closeStaleIncidents().catch((e) => console.warn("closeStaleIncidents (boot) falhou:", e?.message));

  setInterval(() => {
    closeStaleIncidents().catch((e) =>
      console.warn("closeStaleIncidents (interval) falhou:", e?.message)
    );
  }, 5 * 60 * 1000);

  if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true })

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR)
  const { version } = await fetchLatestBaileysVersion()

  const sock = makeWASocket({
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    version,
    logger,
    printQRInTerminal: false,
    syncFullHistory: false,
    browser: ["MacOS", "Chrome", "123.0.0"],
  })

  sock.ev.on("creds.update", saveCreds)

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update

    if (qr) {
      console.clear()
      logger.info("📲 Escaneie o QR abaixo no WhatsApp:")
      qrcode.generate(qr, { small: true })
    }

    if (connection === "open") {
      logger.info("✅ Conectado ao WhatsApp com sucesso!")
    }

    if (connection === "close") {
      const reason = (lastDisconnect?.error as Boom)?.output?.statusCode
      const loggedOut = reason === DisconnectReason.loggedOut || reason === 401 || reason === 403

      logger.warn(`⚠️ Conexão fechada (${reason}), loggedOut=${loggedOut}`)

      if (loggedOut) {
        logger.info("Logout detectado — apagando auth e saindo.")
        try {
          fs.rmSync(AUTH_DIR, { recursive: true, force: true })
        } catch (e) { /* ignore */ }
        process.exit(0)
      } else {
        setTimeout(() => start(), RESTART_DELAY_MS)
      }
    }
  })

  sock.ev.on("messaging-history.set", (data) => {
    logger.info("🕓 Histórico recebido:")
    logger.info(JSON.stringify(data, null, 2))
  })

  sock.ev.on("messages.upsert", async (m) => {
    for (const msg of m.messages) {
      const from = msg.key.remoteJid || ""
      if (from !== TARGET_GROUP_ID) continue

      const text =
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        msg.message?.imageMessage?.caption ||
        msg.message?.documentMessage?.caption ||
        ""

      if (!text) continue

      logger.info({ from, text }, "📩 Mensagem recebida")

      try {
        console.log("Classificando mensagem:", text)
        const category = await classifyNeighborhoodMessage(text)
        if (!category) {
          logger.info("🟡 Mensagem ignorada (não é incidente).")
          continue
        }
        logger.info({ text, category }, "🤖 Categoria detectada automaticamente")

        const messageId = msg.key.id || ""
        const sender = msg.key.participant || ""
        const timestamp = Number(msg.messageTimestamp)
        const date = new Date(timestamp * 1000)

        const exists = await MessageModel.exists({ messageId })
        if (exists) {
          logger.info(`⚪ Mensagem duplicada ignorada (${messageId}).`)
          continue
        }

        await MessageModel.create({
          messageId,
          groupId: from,
          sender,
          text,
          category,
          timestamp,
          date,
          source: "whatsapp",
        })

        logger.info("✅ Mensagem salva no MongoDB com sucesso.")

        await IncidentAggregator.instance().ingest({
          groupId: from,
          messageId,
          sender,
          text,
          timestamp,                 // em segundos
          category: category ?? null // pode ser null; o agregador trata como "NENHUM"
        })

      } catch (err: any) {
        logger.error({ err }, "❌ Erro ao processar ou salvar mensagem")
      }
    }
  })
}

process.on("SIGINT", () => {
  console.log("Encerrando... (SIGINT)");
  process.exit(0);
});

process.on("SIGTERM", () => {
  console.log("Encerrando... (SIGTERM)");
  process.exit(0);
});

start().catch((err) => {
  logger.error({ err }, "❌ Erro no start do bot")
  process.exit(1)
})