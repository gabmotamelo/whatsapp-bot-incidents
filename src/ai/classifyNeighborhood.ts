import { CONFIG } from "../config/config";
import Together from "together-ai";
import { logger } from "../utils/logger";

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

// 🔹 palavras que indicam que POSSIVELMENTE existe incidente
const INCIDENT_KEYWORDS = [
  // roubo / furto / sequestro
  "roubo", "roubaram", "roubaram", "assalto", "assaltaram",
  "furt", "ladrao", "ladrão", "bandido", "arma", "armado",
  "sequestro", "sequestraram", "sequestrado", "carro foi levado",
  "levaram meu carro", "levaram o carro", "invadiram minha casa",
  "invasao", "invasão", "arrombaram", "arrombamento",

  // acidente de trânsito
  "acidente", "batida", "bateram o carro", "colisao", "colisão",
  "capotou", "capotamento", "atropelamento", "atropelaram", "engavetamento",

  // energia
  "apagao", "apagão", "sem luz", "sem energia",
  "queda de energia", "luz caiu", "energia acabou",

  // água
  "sem agua", "sem água", "falta agua", "falta de agua",
  "vazamento de agua", "cano estourado",

  // árvore
  "arvore caiu", "árvore caiu", "galho caiu", "arvore no meio da rua",
];

// ✅ se não tiver nenhuma palavra minimamente ligada a incidente → NENHUM
function hasIncidentKeyword(cleaned: string): boolean {
  return INCIDENT_KEYWORDS.some((kw) => cleaned.includes(kw));
}

export async function classifyNeighborhoodMessage(
  text: string
): Promise<Category | null> {
  const cleaned = cleanText(text);

  // se não tem nenhuma palavra de risco, não faz sentido forçar categoria
  if (!hasIncidentKeyword(cleaned)) {
    return "NENHUM";
  }

  // regra rápida pra roubo/furto (mantida)
  if (
    cleaned.includes("roubo") ||
    cleaned.includes("assalto") ||
    cleaned.includes("furt")
  ) {
    return "ROUBO_FURTO";
  }

  const prompt = `
Você é um classificador automático de mensagens de bairro.
Sua única função é devolver uma resposta JSON com o campo "category"
representando o tipo de incidente da mensagem abaixo.

Categorias possíveis:
- ROUBO_FURTO → roubo, assalto, furto, invasão, arrombamento, ladrão, bandido, sequestro relâmpago ligado a roubo de bens
- ACIDENTE_TRANSITO → colisão, batida, capotamento, atropelamento, engavetamento, trânsito parado por acidente
- FALTA_ENERGIA → queda de energia, apagão, poste caído, curto em transformador, bairro sem luz
- FALTA_AGUA → vazamento grande, cano estourado, região sem água, abastecimento interrompido
- QUEDA_ARVORE → árvore ou galho caído na rua, sobre carro, sobre fiação, risco estrutural
- SEQUESTRO → sequestro ou tentativa de sequestro de pessoa (não apenas roubo de objeto)
- NENHUM → qualquer outra coisa que não se encaixe claramente nas categorias acima

⚠️ Regras IMPORTANTES:
1. SE HOUVER QUALQUER DÚVIDA, responda SEMPRE {"category": "NENHUM"}.
2. NÃO tente "adivinhar". Só marque incidente se a mensagem falar CLARAMENTE de roubo, acidente, falta de energia, falta de água, queda de árvore ou sequestro.
3. Mensagens neutras, barulhos genéricos, cheiro estranho, reclamações vagas, problemas de garagem, cachorro, wi-fi, etc. DEVEM ser classificadas como {"category": "NENHUM"}.

Exemplos que DEVEM ser NENHUM:
- "ta um cheiro forte de queimado vindo da rua, alguem mais sentiu?"
→ {"category": "NENHUM"}

- "to ouvindo um barulho estranho no telhado, sera que e gato de novo?"
→ {"category": "NENHUM"}

- "tem alguem com carro parado na frente da minha garagem, nao consigo sair"
→ {"category": "NENHUM"}

- "to ouvindo fogos e gritaria, alguma festa?"
→ {"category": "NENHUM"}

- "cachorro latindo a noite inteira, nao consigo dormir"
→ {"category": "NENHUM"}

Exemplos de cada categoria:

- "fui roubado perto de casa, levaram meu celular"
→ {"category": "ROUBO_FURTO"}

- "acabou a energia na rua principal, ta tudo no escuro aqui"
→ {"category": "FALTA_ENERGIA"}

- "um carro bateu numa moto aqui na esquina, o motociclista ta caido"
→ {"category": "ACIDENTE_TRANSITO"}

- "a rua toda esta sem agua desde cedo, nao sai nada da torneira"
→ {"category": "FALTA_AGUA"}

- "uma arvore caiu em cima de um carro aqui na rua da escola"
→ {"category": "QUEDA_ARVORE"}

- "tentaram sequestrar uma menina na saida da escola, colocaram ela num carro"
→ {"category": "SEQUESTRO"}

⚠️ Saída obrigatória:
Responda SOMENTE com um JSON válido e nada mais.
Formato exato: {"category": "NOME_DA_CATEGORIA"}

Mensagem a classificar: "${cleaned}"
`;

  try {
    const response = await together.chat.completions.create({
      model: "meta-llama/Llama-3-70b-chat-hf",
      messages: [{ role: "user", content: prompt }],
      temperature: 0,
      max_tokens: 32,
    });

    const raw = response.choices[0]?.message?.content ?? "";
    console.log("Resposta bruta:", response.choices);

    const match = raw.match(/"category"\s*:\s*"([^"]+)"/i);
    const category =
      match?.[1]?.toUpperCase()?.replace(/\s+/g, "_") ?? "NENHUM";

    const valid: Category[] = [
      "ROUBO_FURTO",
      "ACIDENTE_TRANSITO",
      "FALTA_ENERGIA",
      "FALTA_AGUA",
      "QUEDA_ARVORE",
      "SEQUESTRO",
      "NENHUM",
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
