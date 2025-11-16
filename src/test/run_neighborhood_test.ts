import fs from "fs";
import path from "path";
import { classifyNeighborhoodMessage } from "../ai/classifyNeighborhood";

const datasetPath = path.resolve("./src/test/dataset_neighborhood.json");
const resultsPath = path.resolve("./src/test/results_neighborhood.json");
const checkpointPath = path.resolve("./src/test/results_neighborhood.tmp.json");

const SAMPLE_LIMIT = 10000;             
const BATCH_SIZE = 10;                  
const DELAY_BETWEEN_BATCH_MS = 1200;    
const SHOW_PROGRESS_EVERY = 100;        
const CHECKPOINT_EVERY = 500;           
const MAX_RETRIES = 5;                  
const BASE_BACKOFF_MS = 800;            
const JITTER_MS = 250;                  


const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));


function isRetryable(err: any): boolean {
  const msg = String(err?.message || "").toLowerCase();
  const status = err?.status || err?.response?.status;
  const bodyMsg = String(err?.response?.data?.error?.message || "").toLowerCase();

  if (status === 429) return true; 
  if (bodyMsg.includes("rate limit")) return true;
  if (msg.includes("rate limit")) return true;

  
  const transient = ["timeout", "timed out", "socket hang up", "econnreset", "etimedout", "eai_again", "fetch failed", "network"];
  if (transient.some(k => msg.includes(k))) return true;

  return false;
}


async function classifyWithRetry(text: string): Promise<string | null> {
  let attempt = 0;
  while (true) {
    try {
      return await classifyNeighborhoodMessage(text);
    } catch (err: any) {
      attempt++;
      if (attempt > MAX_RETRIES || !isRetryable(err)) {
        
        throw err;
      }
      const backoff = BASE_BACKOFF_MS * Math.pow(2, attempt - 1) + Math.floor(Math.random() * JITTER_MS);
      console.warn(`⏳ Retry ${attempt}/${MAX_RETRIES} em ${backoff}ms (motivo: ${(err?.response?.status || err?.message || "erro")})`);
      await sleep(backoff);
    }
  }
}


const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf-8"));

async function processBatch(batch: any[]) {
  const results: any[] = [];
  for (const sample of batch) {
    try {
      const predicted = await classifyWithRetry(sample.text);
      const correct = predicted === sample.expectedCategory;
      results.push({
        text: sample.text,
        expectedCategory: sample.expectedCategory,
        predicted,
        correct,
      });
    } catch (err: any) {
      console.error("⚠️ Erro ao classificar:", err?.response?.status || err?.message || err);
      results.push({
        text: sample.text,
        expectedCategory: sample.expectedCategory,
        predicted: null,
        correct: false,
        error: err?.response?.data?.error?.message || err?.message || "erro",
      });
    }
  }
  return results;
}

async function main() {
  const subset = dataset.slice(0, SAMPLE_LIMIT);
  const resultados: any[] = [];

  let total = 0;
  let acertos = 0;

  console.log(`🚀 Iniciando teste com ${subset.length} mensagens (batch ${BATCH_SIZE})...\n`);

  const flushCheckpoint = () => {
    try {
      const acc = total ? ((acertos / total) * 100).toFixed(2) : "0.00";
      fs.writeFileSync(
        checkpointPath,
        JSON.stringify({ accuracy: acc, total, acertos, resultados }, null, 2),
        "utf-8"
      );
      console.log(`💾 Checkpoint salvo em: ${checkpointPath}`);
    } catch (e) {
      console.warn("⚠️ Falha ao salvar checkpoint:", (e as any)?.message);
    }
  };
  process.on("SIGINT", () => {
    console.warn("\n🛑 Interrompido por SIGINT. Salvando checkpoint...");
    flushCheckpoint();
    process.exit(1);
  });

  for (let i = 0; i < subset.length; i += BATCH_SIZE) {
    const batch = subset.slice(i, i + BATCH_SIZE);

    const results = await processBatch(batch);

    resultados.push(...results);
    total += results.length;
    acertos += results.filter((r) => r.correct).length;

    if (total % SHOW_PROGRESS_EVERY === 0 || total === subset.length) {
      const acc = ((acertos / total) * 100).toFixed(2);
      console.log(`📊 ${total}/${subset.length} | Precisão parcial: ${acc}%`);
    }
    if (total % CHECKPOINT_EVERY === 0) {
      flushCheckpoint();
    }

    if (i + BATCH_SIZE < subset.length) {
      await sleep(DELAY_BETWEEN_BATCH_MS);
    }
  }

  const accuracy = ((acertos / total) * 100).toFixed(2);
  console.log(`\n✅ Precisão final: ${accuracy}% (${acertos}/${total})`);

  fs.writeFileSync(
    resultsPath,
    JSON.stringify({ accuracy, total, acertos, resultados }, null, 2),
    "utf-8"
  );

  console.log(`🧾 Resultados salvos em: ${resultsPath}`);
  try { if (fs.existsSync(checkpointPath)) fs.rmSync(checkpointPath); } catch {}
}

main().catch((err) => {
  console.error("❌ Erro no teste:", err);
  process.exit(1);
});
