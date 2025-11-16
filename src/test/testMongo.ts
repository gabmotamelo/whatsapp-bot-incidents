import { connectMongo } from "../database/mongo"

connectMongo().then(() => {
  console.log("Conectado com sucesso!")
  process.exit(0)
})
