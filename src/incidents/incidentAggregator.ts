import { IncidentModel } from "../database/incidentModel";
import { countHintsByCategory } from "../ai/hints";

// Configs de consenso (ajuste fino conforme comportamento do grupo)
const WINDOW_MS = 3 * 60 * 1000;        // 3 minutos de janela deslizante
const MAX_BUFFER = 200;                  // no máx. 200 msgs por grupo em memória
const MIN_UNIQUE_SENDERS = 3;            // pluralidade
const MIN_MESSAGES = 6;                  // densidade mínima
const MIN_VOTES_WINNER = 3;              // votos por categoria vencedora (perMessageCategory)
const MARGIN_VOTES = 2;                  // diferença p/ segunda colocada
const HINTS_THRESHOLD = 2;               // msgs com hints daquela categoria

export type IngestMessage = {
  groupId: string;
  messageId: string;
  sender: string;
  text: string;
  timestamp: number;        // epoch seconds
  category: string | null;  // classe por mensagem (seu classificador)
  date?: Date;
};

type BufferItem = IngestMessage & { dateObj: Date };

export class IncidentAggregator {
  // ... buffers iguais

  // evaluateWindow: (sem mudar os thresholds) — apenas acrescente campos no payload:
  private async evaluateWindow(groupId: string, buf: BufferItem[]) {
    if (!buf.length) return;

    const now = new Date();
    const windowStart = new Date(now.getTime() - WINDOW_MS);
    const windowMsgs = buf.filter(m => m.dateObj >= windowStart);
    if (windowMsgs.length < MIN_MESSAGES) return;

    const uniqueSenders = new Set(windowMsgs.map(m => m.sender)).size;
    if (uniqueSenders < MIN_UNIQUE_SENDERS) return;

    const votes: Record<string, number> = {};
    for (const m of windowMsgs) {
      const cat = (m.category ?? "NENHUM").toUpperCase();
      votes[cat] = (votes[cat] ?? 0) + 1;
    }

    const entries = Object.entries(votes).sort((a, b) => (b[1] - a[1]));
    const [winner, winnerCount] = entries[0] || ["NENHUM", 0];
    const runnerCount = entries[1]?.[1] ?? 0;

    const texts = windowMsgs.map(m => m.text || "");
    const hints = countHintsByCategory(texts);
    const hintsWinner = hints[winner] ?? 0;

    const votesOk = winner !== "NENHUM" && winnerCount >= MIN_VOTES_WINNER && (winnerCount - runnerCount) >= MARGIN_VOTES;
    const hintsOk = hintsWinner >= HINTS_THRESHOLD;
    if (!(votesOk || hintsOk)) return;

    const firstMessageAt = windowMsgs[0].dateObj;
    const lastMessageAt = windowMsgs[windowMsgs.length - 1].dateObj;
    const participants = Array.from(new Set(windowMsgs.map(m => m.sender)));
    const messageIds = windowMsgs.slice(-12).map(m => m.messageId);

    const confidence = clamp01(
      0.5 * Math.min(1, winnerCount / 10) +
      0.3 * Math.min(1, (winnerCount - runnerCount) / 5) +
      0.2 * Math.min(1, hintsWinner / 3)
    );

    await this.upsertIncident({
      groupId,
      category: winner,
      confidence,
      firstMessageAt,
      lastMessageAt,
      windowStart,
      windowEnd: now,

      // — janela atual —
      windowMessageCount: windowMsgs.length,
      windowUniqueSenders: participants.length,
      windowVotesByCategory: votes,
      windowHintsByCategory: hints,

      // — cumulativos iniciais (na criação começamos iguais à janela) —
      messageCount: windowMsgs.length,
      uniqueSenders: participants.length,
      participants,
      messageIds,
      votesByCategory: votes,
      hintsByCategory: hints,
    });
  }

  private async upsertIncident(payload: {
    groupId: string;
    category: string;
    confidence: number;
    firstMessageAt: Date;
    lastMessageAt: Date;
    windowStart: Date;
    windowEnd: Date;

    // janela
    windowMessageCount: number;
    windowUniqueSenders: number;
    windowVotesByCategory: Record<string, number>;
    windowHintsByCategory: Record<string, number>;

    // cumulativos
    messageCount: number;
    uniqueSenders: number;
    participants: string[];
    messageIds: string[];
    votesByCategory: Record<string, number>;
    hintsByCategory: Record<string, number>;
  }) {
    const { groupId, category, lastMessageAt } = payload;
    const since = new Date(Date.now() - 20 * 60 * 1000);

    const existing = await IncidentModel.findOne({
      groupId,
      category,
      status: { $in: ["OPEN", "CONFIRMED"] },
      lastMessageAt: { $gte: since }
    }).sort({ lastMessageAt: -1 });

    if (!existing) {
      await IncidentModel.create({
        groupId,
        status: payload.confidence >= 0.6 ? "CONFIRMED" : "OPEN",
        category: payload.category,
        confidence: payload.confidence,

        firstMessageAt: payload.firstMessageAt,
        lastMessageAt: payload.lastMessageAt,
        windowStart: payload.windowStart,
        windowEnd: payload.windowEnd,

        // janela (espelho da avaliação atual)
        windowMessageCount: payload.windowMessageCount,
        windowUniqueSenders: payload.windowUniqueSenders,
        windowVotesByCategory: payload.windowVotesByCategory,
        windowHintsByCategory: payload.windowHintsByCategory,

        // cumulativos (iniciam iguais à janela)
        messageCount: payload.messageCount,
        uniqueSenders: payload.uniqueSenders,
        participants: payload.participants,
        messageIds: payload.messageIds,
        votesByCategory: payload.votesByCategory,
        hintsByCategory: payload.hintsByCategory
      });
      return;
    }

    // — UPDATE (preserva o maior confidence) —
    existing.confidence = Math.max(existing.confidence ?? 0, payload.confidence);

    existing.lastMessageAt = lastMessageAt;
    existing.windowStart = new Date(Math.min(existing.windowStart.getTime(), payload.windowStart.getTime()));
    existing.windowEnd = payload.windowEnd;

    // — janela atual: sempre sobrescreve —
    existing.windowMessageCount = payload.windowMessageCount;
    existing.windowUniqueSenders = payload.windowUniqueSenders;
    existing.windowVotesByCategory = payload.windowVotesByCategory;
    existing.windowHintsByCategory = payload.windowHintsByCategory;

    // — cumulativos: merge/amplia —
    const newParticipants = Array.from(new Set([...existing.participants, ...payload.participants]));
    existing.participants = newParticipants;
    existing.uniqueSenders = newParticipants.length;

    // mantém apenas amostra recente de IDs
    existing.messageIds = existing.messageIds?.length
      ? Array.from(new Set([...(existing.messageIds || []), ...payload.messageIds])).slice(-50)
      : payload.messageIds;

    // "peak" de mensagens já vistas em uma janela
    existing.messageCount = Math.max(existing.messageCount || 0, payload.messageCount);

    existing.votesByCategory = mergeCounts(existing.votesByCategory, payload.votesByCategory);
    existing.hintsByCategory = mergeCounts(existing.hintsByCategory, payload.hintsByCategory);

    // promove se necessário
    if (existing.status === "OPEN" && existing.confidence >= 0.6) {
      existing.status = "CONFIRMED";
    }

    await existing.save();
  }
}

// helpers clamp01/mergeCounts iguais


function clamp01(x: number) { return Math.min(1, Math.max(0, x)); }
function mergeCounts(a: Record<string, number> = {}, b: Record<string, number> = {}) {
  const out: Record<string, number> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
  return out;
}
