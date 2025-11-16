import pino from "pino"
import { CONFIG } from "../config/config"

export const logger = pino({
  level: CONFIG.LOG_LEVEL || "info",
  transport: {
    target: "pino-pretty",
    options: { colorize: true }
  }
})
