import mongoose from "mongoose"

const messageSchema = new mongoose.Schema({
  messageId: { type: String, required: true, unique: true },
  groupId: { type: String, required: true },
  sender: { type: String },
  text: { type: String, required: true },
  category: { type: String, required: true },
  timestamp: { type: Number, required: true },
  date: { type: Date, required: true },
  source: { type: String, default: "whatsapp" },
})

messageSchema.index({ date: 1 })
messageSchema.index({ category: 1 }) 

export const MessageModel = mongoose.model("Message", messageSchema)
