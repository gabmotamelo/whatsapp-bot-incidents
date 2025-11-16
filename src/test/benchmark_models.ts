import fs from "fs"
import path from "path"
import axios from "axios"
import OpenAI from "openai"
import { classifyNeighborhoodMessage as llamaLocal } from "../ai/classifyNeighborhood"
import Together from "together-ai"
const together = new Together({ apiKey: "d5ba67b3f7f60acb3529ff985e17856da348bdc60719b188467fac0ff3475cef" })

// 🧠 Tipos
interface Sample {
  text: string
  expectedCategory: string
}

interface ModelConfig {
  name: string
  type: "local" | "openai" | "togetherai"
  classify: (text: string) => Promise<string | null>
}

interface Result {
  model: string
  accuracy: string
  duration: string
  tested: number
}

// 📂 Caminhos
const datasetPath = path.resolve("./src/test/dataset_neighborhood.json")
const resultsPath = path.resolve("./src/test/benchmark_results.json")

// 📦 Lê dataset
const dataset: Sample[] = JSON.parse(fs.readFileSync(datasetPath, "utf-8"))

// ⚙️ Inicializa APIs externas
const openai = new OpenAI({ apiKey: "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" })

// 🔧 Modelos para testar
const MODELS: ModelConfig[] = [
  // {
  //   name: "LLaMA3_local",
  //   type: "local",
  //   classify: llamaLocal
  // },
  // {
  //   name: "GPT-4o-mini",
  //   type: "openai",
  //   classify: async (text: string): Promise<string> => {
  //     const prompt = `
  //     Classifique a mensagem a seguir em uma das categorias:
  //     [ROUBO_FURTO, ACIDENTE_TRANSITO, FALTA_ENERGIA, FALTA_AGUA, QUEDA_ARVORE, SEQUESTRO]
  //     Responda apenas com o nome da categoria. Mensagem: "${text}"
  //     `
  //     const res = await openai.chat.completions.create({
  //       model: "gpt-4o-mini",
  //       messages: [{ role: "user", content: prompt }],
  //       temperature: 0,
  //     })
  //     return res.choices[0].message.content?.trim().toUpperCase() || ""
  //   }
    // },
  {
    name: "Mixtral_TogetherAI",
    type: "togetherai",
    classify: async (text: string): Promise<string> => {
      const prompt = `
      Classifique a mensagem abaixo em uma das categorias:
      [ROUBO_FURTO, ACIDENTE_TRANSITO, FALTA_ENERGIA, FALTA_AGUA, QUEDA_ARVORE, SEQUESTRO]
      Responda somente com a categoria. Mensagem: "${text}"
      `
      const response = await together.chat.completions.create({
        model: "mistralai/Mixtral-8x7B-Instruct-v0.1",
        messages: [{ role: "user", content: prompt }],
        temperature: 0,
        max_tokens: 10,
      })
      return response.choices?.[0]?.message?.content?.trim()?.toUpperCase() || ""
    }
  }
]

// 🧮 Benchmark principal
async function benchmark(): Promise<void> {
  const samples = dataset.slice(0, 500)
  const summary: Result[] = []

  for (const model of MODELS) {
    console.log(`🚀 Testando ${model.name}...`)
    let acertos = 0
    const start = Date.now()

    for (const item of samples) {
      try {
        const predicted = (await model.classify(item.text)) || ""
        if (predicted === item.expectedCategory) acertos++
      } catch (err: any) {
        console.error(`❌ Erro ao classificar com ${model.name}:`, err.message)
      }
    }

    const duration = ((Date.now() - start) / 1000).toFixed(1)
    const accuracy = ((acertos / samples.length) * 100).toFixed(2)

    summary.push({
      model: model.name,
      accuracy,
      duration,
      tested: samples.length
    })

    console.log(`✅ ${model.name}: ${accuracy}% de acertos em ${duration}s\n`)
  }

  fs.writeFileSync(resultsPath, JSON.stringify(summary, null, 2))
  console.log("📊 Benchmark salvo em:", resultsPath)
}

// 🏁 Executa
benchmark().catch((err) => {
  console.error("❌ Erro ao executar benchmark:", err)
})
