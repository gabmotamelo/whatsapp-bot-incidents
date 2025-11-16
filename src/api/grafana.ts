import express from "express";
import { IncidentModel } from "../database/incidentModel";
import { MessageModel } from "../database/messageModel";
import { CONFIG } from "../config/config";

// ---------- helpers ----------
function parseMsOrISO(v?: string | string[]): Date | null {
  if (!v) return null;
  const s = Array.isArray(v) ? v[0] : v;
  if (!s) return null;
  // Grafana costuma mandar $__from / $__to em milissegundos (epoch ms)
  const n = Number(s);
  if (!Number.isNaN(n) && n > 0) return new Date(n);
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

// bucketiza por N minutos
function makeBucketDateExpr(field: string, minutes: number) {
  const ms = minutes * 60 * 1000;
  return {
    $toDate: {
      $subtract: [{ $toLong: `$${field}` }, { $mod: [{ $toLong: `$${field}` }, ms] }],
    },
  };
}

// formata série para o plugin JSON API: [{ target, datapoints:[[ts,val], ...] }]
function toSeries(byKey: Record<string, Array<[number, number]>>) {
  return Object.entries(byKey).map(([key, points]) => ({
    target: key,
    datapoints: points,
  }));
}

export const grafana = express.Router();

// ---------- auth simples por header ----------
grafana.use((req, res, next) => {
  const want = CONFIG.GRAFANA_API_KEY;
  if (!want) return next(); // sem chave → livre (dev)
  const got = req.header("x-api-key");
  if (got !== want) return res.status(401).json({ error: "unauthorized" });
  next();
});

// ---------- health ----------
grafana.get("/health", async (_req, res) => {
  res.json({ ok: true, service: "grafana-endpoints", time: Date.now() });
});

// ========== INCIDENTS ==========

// Série: incidentes por categoria (bucket por intervalo)
grafana.get("/incidents/series", async (req, res) => {
  try {
    const groupId = String(req.query.groupId || "");
    const from = parseMsOrISO(req.query.from as any) ?? new Date(Date.now() - 24 * 60 * 60 * 1000);
    const to = parseMsOrISO(req.query.to as any) ?? new Date();
    const intervalMin = Number(req.query.intervalMin || 60);

    const match: any = { lastMessageAt: { $gte: from, $lte: to } };
    if (groupId) match.groupId = groupId;

    const rows = await IncidentModel.aggregate([
      { $match: match },
      {
        $project: {
          category: 1,
          bucket: makeBucketDateExpr("lastMessageAt", intervalMin),
        },
      },
      {
        $group: {
          _id: { cat: "$category", t: "$bucket" },
          count: { $sum: 1 },
        },
      },
      {
        $project: { _id: 0, category: "$_id.cat", t: "$_id.t", count: 1 },
      },
      { $sort: { t: 1 } },
    ]);

    const byCat: Record<string, Array<[number, number]>> = {};
    for (const r of rows) {
      byCat[r.category] ??= [];
      byCat[r.category].push([new Date(r.t).getTime(), r.count]);
    }
    res.json(toSeries(byCat));
  } catch (e: any) {
    res.status(500).json({ error: e?.message || "incidents/series failed" });
  }
});

// Série: incidentes ativos (OPEN/CONFIRMED) por minuto
grafana.get("/incidents/active", async (req, res) => {
  try {
    const groupId = String(req.query.groupId || "");
    const from = parseMsOrISO(req.query.from as any) ?? new Date(Date.now() - 6 * 60 * 60 * 1000);
    const to = parseMsOrISO(req.query.to as any) ?? new Date();

    const match: any = {
      lastMessageAt: { $gte: from, $lte: to },
      status: { $in: ["OPEN", "CONFIRMED"] },
    };
    if (groupId) match.groupId = groupId;

    const rows = await IncidentModel.aggregate([
      { $match: match },
      {
        $project: { bucket: makeBucketDateExpr("lastMessageAt", 1) }, // 1 min
      },
      { $group: { _id: "$bucket", c: { $sum: 1 } } },
      { $project: { _id: 0, t: "$_id", c: 1 } },
      { $sort: { t: 1 } },
    ]);

    res.json([
      {
        target: "incidentes_ativos",
        datapoints: rows.map((r) => [new Date(r.t).getTime(), r.c]),
      },
    ]);
  } catch (e: any) {
    res.status(500).json({ error: e?.message || "incidents/active failed" });
  }
});

// Tabela: últimos incidentes (para painel Table)
grafana.get("/incidents/latest", async (req, res) => {
  try {
    const groupId = String(req.query.groupId || "");
    const limit = Number(req.query.limit || 100);
    const q: any = {};
    if (groupId) q.groupId = groupId;

    const docs = await IncidentModel.find(q)
      .sort({ lastMessageAt: -1 })
      .limit(limit)
      .lean();

    res.json({
      columns: [
        { text: "lastMessageAt", type: "time" },
        { text: "status", type: "string" },
        { text: "category", type: "string" },
        { text: "messageCount", type: "number" },
        { text: "uniqueSenders", type: "number" },
        { text: "groupId", type: "string" },
      ],
      rows: docs.map((d) => [
        new Date(d.lastMessageAt).getTime(),
        d.status,
        d.category,
        d.messageCount ?? d.windowMessageCount ?? 0,
        d.uniqueSenders ?? d.windowUniqueSenders ?? 0,
        d.groupId,
      ]),
      type: "table",
    });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || "incidents/latest failed" });
  }
});

// KPI simples: contagem por status e categoria
grafana.get("/incidents/stats", async (req, res) => {
  try {
    const groupId = String(req.query.groupId || "");
    const match: any = {};
    if (groupId) match.groupId = groupId;

    const rows = await IncidentModel.aggregate([
      { $match: match },
      {
        $group: {
          _id: { status: "$status", category: "$category" },
          count: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          status: "$_id.status",
          category: "$_id.category",
          count: 1,
        },
      },
      { $sort: { status: 1, category: 1 } },
    ]);

    // retorna como tabela (fica fácil de usar em Stat/Bar via transform)
    res.json({
      columns: [
        { text: "status", type: "string" },
        { text: "category", type: "string" },
        { text: "count", type: "number" },
      ],
      rows: rows.map((r) => [r.status, r.category, r.count]),
      type: "table",
    });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || "incidents/stats failed" });
  }
});

// ========== MESSAGES ==========

// Série: mensagens por categoria (bucket por intervalo)
grafana.get("/messages/series", async (req, res) => {
  try {
    const groupId = String(req.query.groupId || "");
    const from = parseMsOrISO(req.query.from as any) ?? new Date(Date.now() - 24 * 60 * 60 * 1000);
    const to = parseMsOrISO(req.query.to as any) ?? new Date();
    const intervalMin = Number(req.query.intervalMin || 60);

    const match: any = { date: { $gte: from, $lte: to } };
    if (groupId) match.groupId = groupId;

    const rows = await MessageModel.aggregate([
      { $match: match },
      {
        $project: {
          category: 1,
          bucket: makeBucketDateExpr("date", intervalMin),
        },
      },
      {
        $group: {
          _id: { cat: "$category", t: "$bucket" },
          c: { $sum: 1 },
        },
      },
      { $project: { _id: 0, category: "$_id.cat", t: "$_id.t", c: 1 } },
      { $sort: { t: 1 } },
    ]);

    const byCat: Record<string, Array<[number, number]>> = {};
    for (const r of rows) {
      byCat[r.category] ??= [];
      byCat[r.category].push([new Date(r.t).getTime(), r.c]);
    }
    res.json(toSeries(byCat));
  } catch (e: any) {
    res.status(500).json({ error: e?.message || "messages/series failed" });
  }
});

// Tabela: últimas mensagens (útil para inspeção)
grafana.get("/messages/latest", async (req, res) => {
  try {
    const groupId = String(req.query.groupId || "");
    const limit = Number(req.query.limit || 100);
    const q: any = {};
    if (groupId) q.groupId = groupId;

    const docs = await MessageModel.find(q).sort({ date: -1 }).limit(limit).lean();

    res.json({
      columns: [
        { text: "date", type: "time" },
        { text: "category", type: "string" },
        { text: "sender", type: "string" },
        { text: "text", type: "string" },
        { text: "groupId", type: "string" },
      ],
      rows: docs.map((d) => [
        new Date(d.date).getTime(),
        d.category,
        d.sender,
        d.text,
        d.groupId,
      ]),
      type: "table",
    });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || "messages/latest failed" });
  }
});
