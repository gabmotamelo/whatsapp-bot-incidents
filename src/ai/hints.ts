export const CATEGORY_HINTS: Record<string, string[]> = {
  ROUBO_FURTO: [
    "roubo","roubaram","assalto","assaltaram","furtaram","furto","ladrão","bandidos","arrombaram",
    "carro roubado","moto roubada","invadiram","casa arrombada","portão arrombado","sequestro relâmpago"
  ],
  ACIDENTE_TRANSITO: [
    "acidente","batida","colisão","capotou","capotamento","atropelamento","engavetamento","trânsito","samu","ambulância"
  ],
  FALTA_ENERGIA: [
    "queda de energia","sem luz","apagão","transformador","poste","curto","fio","fiação","luz piscando","oscilação"
  ],
  FALTA_AGUA: [
    "sem água","vazamento","cano estourado","hidrômetro","abastecimento","rede de água","torneira","pressão da água"
  ],
  QUEDA_ARVORE: [
    "árvore","galho","queda de árvore","muro caiu","desabou","ventania","galhada","tronco"
  ],
  SEQUESTRO: [
    "sequestro","sequestrar","tentaram pegar","puxar para o carro","rapto","raptar"
  ],
  NENHUM: []
};

export function countHintsByCategory(texts: string[]) {
  const lowerTexts = texts.map(t => (t || "").toLowerCase());
  const hints: Record<string, number> = {};
  for (const [cat, words] of Object.entries(CATEGORY_HINTS)) {
    if (cat === "NENHUM") continue;
    let c = 0;
    for (const t of lowerTexts) {
      for (const w of words) {
        if (t.includes(w)) { c++; break; } 
      }
    }
    hints[cat] = c;
  }
  return hints;
}
