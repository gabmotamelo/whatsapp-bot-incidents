import { IncidentModel } from "../database/incidentModel";
import { countHintsByCategory } from "../ai/hints";

const WINDOW_MS = 1 * 60 * 1000;         
const MAX_BUFFER = 200;                  
const MIN_UNIQUE_SENDERS = 1;            
const MIN_MESSAGES = 3;                  
const MIN_VOTES_WINNER = 3;              
const MARGIN_VOTES = 2;                  
const HINTS_THRESHOLD = 2;               

export type IngestMessage = {
  groupId: string;
  messageId: string;
  sender: string;
  text: string;
  timestamp: number;        
  category: string | null;  
  date?: Date;
};

type BufferItem = IngestMessage & { dateObj: Date };

export class IncidentAggregator {
  private buffers: Map<string, BufferItem[]> = new Map();
  private timer?: NodeJS.Timeout;

  private constructor() {
    this.timer = setInterval(() => {
      for (const [groupId, buf] of this.buffers.entries()) {
        this.evaluateWindow(groupId, buf).catch(() => {});
      }
    }, 1000);
  }

  private static _instance: IncidentAggregator | null = null;
  public static instance(): IncidentAggregator {
    if (!IncidentAggregator._instance) IncidentAggregator._instance = new IncidentAggregator();
    return IncidentAggregator._instance;
  }

  public async ingest(msg: IngestMessage) {
    const dateObj = msg.date ?? new Date(msg.timestamp * 1000);
    const item: BufferItem = { ...msg, dateObj };
    const buf = this.buffers.get(msg.groupId) || [];
    buf.push(item);
    if (buf.length > MAX_BUFFER) buf.splice(0, buf.length - MAX_BUFFER);
    this.buffers.set(msg.groupId, buf);
    void this.evaluateWindow(msg.groupId, buf);
  }

  private async evaluateWindow(groupId: string, buf: BufferItem[]) {
    if (!buf.length) return;

    const now = new Date();
    const windowStart = new Date(now.getTime() - WINDOW_MS);
    const windowMsgs = buf.filter((m) => m.dateObj >= windowStart);
    if (windowMsgs.length < MIN_MESSAGES) return;

    const uniqueSenders = new Set(windowMsgs.map((m) => m.sender)).size;
    if (uniqueSenders < MIN_UNIQUE_SENDERS) return;

    // 1) votos por categoria, no máximo 1 voto por sender por categoria
    const votesBySender: Record<string, Set<string>> = {};
    const votes: Record<string, number> = {};

    for (const m of windowMsgs) {
      const rawCat = (m.category ?? "NENHUM").toUpperCase();
      if (!rawCat || rawCat === "NENHUM") continue;

      const sender = m.sender || "UNKNOWN";

      if (!votesBySender[sender]) {
        votesBySender[sender] = new Set();
      }

      // se esse sender já votou nessa categoria, ignora
      if (votesBySender[sender].has(rawCat)) continue;

      votesBySender[sender].add(rawCat);
      votes[rawCat] = (votes[rawCat] ?? 0) + 1;
    }

    if (!Object.keys(votes).length) return;

    const entries = Object.entries(votes).sort((a, b) => b[1] - a[1]);
    const [winner, winnerCount] = entries[0] || ["NENHUM", 0];
    const runnerCount = entries[1]?.[1] ?? 0;

    const seenTexts = new Set<string>();
    const textsForHints: string[] = [];

    for (const m of windowMsgs) {
      const tNorm = (m.text || "").trim().toLowerCase();
      if (!tNorm) continue;
      if (seenTexts.has(tNorm)) continue;
      seenTexts.add(tNorm);

      textsForHints.push(m.text || "");
    }

    const hints = countHintsByCategory(textsForHints);
    const hintsWinner = hints[winner] ?? 0;

    const votesOk =
      winner !== "NENHUM" &&
      winnerCount >= MIN_VOTES_WINNER &&
      winnerCount - runnerCount >= MARGIN_VOTES;

    const hintsOk = hintsWinner >= HINTS_THRESHOLD;

    if (!(votesOk || hintsOk)) return;

    const firstMessageAt = windowMsgs[0].dateObj;
    const lastMessageAt = windowMsgs[windowMsgs.length - 1].dateObj;
    const participants = Array.from(new Set(windowMsgs.map((m) => m.sender)));
    const messageIds = windowMsgs.slice(-12).map((m) => m.messageId);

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

      windowMessageCount: windowMsgs.length,
      windowUniqueSenders: participants.length,
      windowVotesByCategory: votes,
      windowHintsByCategory: hints,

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

    windowMessageCount: number;
    windowUniqueSenders: number;
    windowVotesByCategory: Record<string, number>;
    windowHintsByCategory: Record<string, number>;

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

        windowMessageCount: payload.windowMessageCount,
        windowUniqueSenders: payload.windowUniqueSenders,
        windowVotesByCategory: payload.windowVotesByCategory,
        windowHintsByCategory: payload.windowHintsByCategory,

        messageCount: payload.messageCount,
        uniqueSenders: payload.uniqueSenders,
        participants: payload.participants,
        messageIds: payload.messageIds,
        votesByCategory: payload.votesByCategory,
        hintsByCategory: payload.hintsByCategory
      });
      return;
    }

    existing.confidence = Math.max(existing.confidence ?? 0, payload.confidence);

    existing.lastMessageAt = lastMessageAt;
    existing.windowStart = new Date(Math.min(existing.windowStart.getTime(), payload.windowStart.getTime()));
    existing.windowEnd = payload.windowEnd;

    existing.windowMessageCount = payload.windowMessageCount;
    existing.windowUniqueSenders = payload.windowUniqueSenders;
    existing.windowVotesByCategory = payload.windowVotesByCategory;
    existing.windowHintsByCategory = payload.windowHintsByCategory;

    const newParticipants = Array.from(new Set([...existing.participants, ...payload.participants]));
    existing.participants = newParticipants;
    existing.uniqueSenders = newParticipants.length;

    existing.messageIds = existing.messageIds?.length
      ? Array.from(new Set([...(existing.messageIds || []), ...payload.messageIds])).slice(-50)
      : payload.messageIds;

    existing.messageCount = Math.max(existing.messageCount || 0, payload.messageCount);

    existing.votesByCategory = mergeCounts(existing.votesByCategory, payload.votesByCategory);
    existing.hintsByCategory = mergeCounts(existing.hintsByCategory, payload.hintsByCategory);

    if (existing.status === "OPEN" && existing.confidence >= 0.6) {
      existing.status = "CONFIRMED";
    }

    await existing.save();
  }
}

function clamp01(x: number) { return Math.min(1, Math.max(0, x)); }
function mergeCounts(a: Record<string, number> = {}, b: Record<string, number> = {}) {
  const out: Record<string, number> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
  return out;
}
