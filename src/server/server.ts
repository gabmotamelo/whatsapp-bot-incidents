import express from "express";
import cors from "cors";
import { connectMongo } from "../database/mongo";
import { grafana } from "../api/grafana";
import { CONFIG } from "../config/config";

async function main() {
  await connectMongo();

  const app = express();
  app.use(cors()); // necessário se o Grafana estiver em outro host
  app.use(express.json());

  app.use("/api", grafana);

  const port = Number(CONFIG.PORT || 3000);
  app.listen(port, () => {
    console.log(`✅ HTTP up on :${port} (Grafana endpoints em /api)`);
  });
}

main().catch((err) => {
  console.error("❌ server bootstrap failed:", err);
  process.exit(1);
});
