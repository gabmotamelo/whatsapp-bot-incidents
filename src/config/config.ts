import "dotenv/config";

const requireEnv = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing env: ${k}`);
  return v;
};

export const CONFIG = {
  NODE_ENV: process.env.NODE_ENV ?? "production",
  PORT: Number(process.env.PORT ?? 3000),

  // optional runtime flags
  LOG_LEVEL: process.env.LOG_LEVEL ?? "info",

  MONGO_URI: requireEnv("MONGO_URI"),
  GRAFANA_API_KEY: requireEnv("GRAFANA_API_KEY"),
  TOGETHER_API_KEY: requireEnv("TOGETHER_API_KEY"),
  TOGETHER_MODEL: "meta-llama/Llama-3-70b-chat-hf",          // hardcoded default

  TARGET_GROUP_IDS: (process.env.TARGET_GROUP_IDS ?? "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean),

  // optional test helper: if set, some tests/sandboxes may use this
  TEST_GROUP_ID: process.env.TEST_GROUP_ID,

  AUTH_DIR: process.env.AUTH_DIR ?? "./auth",
};
