import mongoose from "mongoose";

const messageSchema = new mongoose.Schema({
  messageId: { type: String, required: true, unique: true },
  groupId:   { type: String, required: true },

  sender:    { type: String },                
  text:      { type: String, required: true },

  category:  { type: String, required: true },
  timestamp: { type: Number, required: true },
  date:      { type: Date,   required: true },
  source:    { type: String, default: "whatsapp" },
});

// índices pra facilitar consulta
messageSchema.index({ date: 1 });
messageSchema.index({ category: 1 });
messageSchema.index({ groupId: 1, category: 1, date: 1 });

// se quiser TTL no futuro, seria algo assim (só 1 vez, sem duplicar):
// messageSchema.index({ date: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export const MessageModel = mongoose.model("Message", messageSchema);
