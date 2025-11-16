import { CONFIG } from "../config/config";
import Together from "together-ai";

export type Category =
  | "ROUBO_FURTO"
  | "ACIDENTE_TRANSITO"
  | "FALTA_ENERGIA"
  | "FALTA_AGUA"
  | "QUEDA_ARVORE"
  | "SEQUESTRO"
  | "NENHUM";

function cleanText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[0-9@#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
const together = new Together({
  apiKey: CONFIG.TOGETHER_API_KEY,
});

export async function classifyNeighborhoodMessage(text: string): Promise<Category | null> {
  const cleaned = cleanText(text);

  if (cleaned.includes("roubo") || cleaned.includes("assalto") || cleaned.includes("furt")) {
    return "ROUBO_FURTO";
  }

  const prompt = `
Você é um classificador automático de mensagens de bairro. 
Sua única função é devolver uma resposta JSON com o campo "category" 
representando o tipo de incidente da mensagem abaixo.

Mensagens e categorias possíveis:
- ROUBO_FURTO → roubo, assalto, furto, invasão, arrombamento, suspeito, ladrão, bandido
- ACIDENTE_TRANSITO → colisão, batida, capotamento, atropelamento, engavetamento, trânsito parado
- FALTA_ENERGIA → queda de energia, apagão, poste, curto, transformador, sem luz
- FALTA_AGUA → vazamento, cano estourado, sem água, hidrômetro, abastecimento interrompido
- QUEDA_ARVORE → árvore ou galho caído, desabamento, ventania, muro desabou
- SEQUESTRO → sequestro, tentativa de sequestro, pessoa levada

⚠️ Saída obrigatória:
Responda **somente** com um JSON válido e nada mais.
Formato: {"category": "NOME_DA_CATEGORIA"}

Se não se encaixar claramente em nenhuma categoria, responda:
{"category": "NENHUM"}

Exemplo 1:
Mensagem: "fui roubado perto de casa"
→ {"category": "ROUBO_FURTO"}

Exemplo 2:
Mensagem: "acabou a energia na rua principal"
→ {"category": "FALTA_ENERGIA"}

Mensagem a classificar: "${cleaned}"
`;

  try {
    const response = await together.chat.completions.create({
      model: "meta-llama/Llama-3-70b-chat-hf",
      messages: [{ role: "user", content: prompt }],
      temperature: 0,
      max_tokens: 32,
    });

    const raw = response.choices?.[0]?.message?.content ?? "";
    console.log("💬 Resposta bruta:", raw);

    const match = raw.match(/"category"\s*:\s*"([^"]+)"/i);
    const category = match?.[1]?.toUpperCase()?.replace(/\s+/g, "_") ?? "NENHUM";

    const valid: Category[] = [
      "ROUBO_FURTO",
      "ACIDENTE_TRANSITO",
      "FALTA_ENERGIA",
      "FALTA_AGUA",
      "QUEDA_ARVORE",
      "SEQUESTRO",
      "ACIDENTE_TRANSITO"
    ];

    if (!valid.includes(category as Category)) {
      console.warn("⚪ Categoria inválida, resposta:", raw);
      return "NENHUM";
    }

    return category as Category;
  } catch (err: any) {
    console.error("❌ Erro ao classificar:", err.message);
    return null;
  }
}

