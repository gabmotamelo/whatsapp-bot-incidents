import { IncidentModel } from "../database/incidentModel";

export async function closeStaleIncidents() {
  const idleSince = new Date(Date.now() - 45 * 60 * 1000);
  await IncidentModel.updateMany(
    { status: { $in: ["OPEN", "CONFIRMED"] }, lastMessageAt: { $lt: idleSince } },
    { $set: { status: "CLOSED" } }
  );
}