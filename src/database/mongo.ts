import mongoose from "mongoose"
import { logger } from "../utils/logger"
import { CONFIG } from "../config/config";

const MONGO_URI = CONFIG.MONGO_URI || ""

export async function connectMongo() {
  try {
    if (!MONGO_URI) throw new Error("❌ MONGO_URI não definida no .env")

    await mongoose.connect(MONGO_URI, {
      serverSelectionTimeoutMS: 5000,
    })

    logger.info("✅ Conectado ao MongoDB Atlas com sucesso!")
  } catch (err: any) {
    logger.error({ err }, "❌ Erro ao conectar ao MongoDB")
    process.exit(1)
  }
}
