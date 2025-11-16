import mongoose, { Schema, Document, Model } from "mongoose";

export type IncidentStatus = "OPEN" | "CONFIRMED" | "STALE" | "CLOSED";

export interface IncidentDoc extends Document {
  groupId: string;
  status: "OPEN" | "CONFIRMED" | "STALE" | "CLOSED";
  category: string;
  confidence?: number;

  firstMessageAt: Date;
  lastMessageAt: Date;
  windowStart: Date;
  windowEnd: Date;

  // — janela atual (substitui a cada avaliação) —
  windowMessageCount: number;
  windowUniqueSenders: number;
  windowVotesByCategory: Record<string, number>;
  windowHintsByCategory: Record<string, number>;

  // — cumulativos / consolidados —
  messageCount: number;                     // mantenho como "máximo" (peak) da janela vista
  uniqueSenders: number;                    // total distinto consolidado
  participants: string[];
  messageIds?: string[];
  votesByCategory: Record<string, number>;  // cumulativo (merge)
  hintsByCategory: Record<string, number>;  // cumulativo (merge)

  summary?: string;
  keyPhrases?: string[];
  locationTokens?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const IncidentSchema = new Schema<IncidentDoc>(
  {
    groupId: { type: String, index: true, required: true },
    status: { type: String, enum: ["OPEN", "CONFIRMED", "STALE", "CLOSED"], default: "OPEN" },
    category: { type: String, index: true, required: true },
    confidence: { type: Number },

    firstMessageAt: { type: Date, required: true },
    lastMessageAt: { type: Date, required: true },
    windowStart: { type: Date, required: true },
    windowEnd: { type: Date, required: true },

    // janela atual
    windowMessageCount: { type: Number, default: 0 },
    windowUniqueSenders: { type: Number, default: 0 },
    windowVotesByCategory: { type: Schema.Types.Mixed, default: {} },
    windowHintsByCategory: { type: Schema.Types.Mixed, default: {} },

    // cumulativos
    messageCount: { type: Number, default: 0 },
    uniqueSenders: { type: Number, default: 0 },
    participants: { type: [String], default: [] },
    messageIds: { type: [String], default: [] },
    votesByCategory: { type: Schema.Types.Mixed, default: {} },
    hintsByCategory: { type: Schema.Types.Mixed, default: {} },

    summary: { type: String },
    keyPhrases: { type: [String], default: [] },
    locationTokens: { type: [String], default: [] },
  },
  { timestamps: true }
);

// índices (sem mudança)
IncidentSchema.index({ groupId: 1, lastMessageAt: -1 });
IncidentSchema.index({ groupId: 1, status: 1, lastMessageAt: -1 });
IncidentSchema.index({ groupId: 1, category: 1, lastMessageAt: -1 });

export const IncidentModel =
  mongoose.models.Incident || mongoose.model<IncidentDoc>("Incident", IncidentSchema);
