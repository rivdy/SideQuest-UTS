import type { SupabaseClient } from "@supabase/supabase-js";
import { databaseError, WorkspaceError } from "./workspace";

/** Cloud supply chain and warehouse (migration 202612210003); mirrors the local FastAPI responses. */
export type SupplyAction = "create_request" | "save_stock" | "save_profile" | "set_status";
export const WAREHOUSE_ROLES = ["admin", "warehouse"];
export const STOCK_FIELDS = ["code", "name", "cas", "category", "location", "unit", "stock", "minimum", "batches"];
export const PROFILE_FIELDS = ["name", "address", "person_in_charge", "contact", "operating_hours", "storage_notes"];
export const REQUEST_FIELDS = ["type", "items", "purpose", "needed_by", "priority", "destination", "note"];
export const STATUS_FIELDS = ["status", "note"];

interface SupplyRow { id: string; data: Record<string, unknown>; created_at: string; created_by: string }

const missing = (code?: string) => code === "PGRST202" || code === "42883";
const NOT_READY = "Supply chain dan Gudang cloud belum aktif. Administrator perlu menjalankan SQL 202612210003_supply_warehouse.sql.";

export async function supplyAction(client: SupabaseClient, organization: string, operation: SupplyAction,
  payload: Record<string, unknown>, recordId: string | null = null) {
  const { data, error } = await client.rpc("baylab_supply_action", {
    p_organization: organization, p_action: operation, p_payload: payload, p_record_id: recordId,
  });
  if (missing(error?.code)) throw new WorkspaceError(503, NOT_READY);
  if (error?.code === "BL409") throw new WorkspaceError(409, error.message);
  if (error) databaseError(error);
  return data as Record<string, unknown>;
}

async function rows(client: SupabaseClient, organization: string, kind: string, createdBy?: string) {
  let query = client.from("baylab_records").select("id,data,created_at,created_by")
    .eq("organization_slug", organization).eq("kind", kind).eq("archived", false);
  if (createdBy) query = query.eq("created_by", createdBy);
  const { data, error } = await query
    .order("created_at", { ascending: false }).order("id", { ascending: true }).limit(2000);
  if (error) databaseError(error);
  return (data || []) as SupplyRow[];
}

const stockOut = (row: SupplyRow): Record<string, unknown> => ({ ...row.data, id: row.id });
const requestOut = (row: SupplyRow) => ({
  ...row.data, id: row.id, history: row.data.history ?? [], created_at: row.created_at,
  requester: typeof row.data.requester === "string" && row.data.requester ? row.data.requester : "Anggota organisasi",
});

export async function stockList(client: SupabaseClient, organization: string) {
  return (await rows(client, organization, "supply_stock")).reverse().map(stockOut);
}
export async function catalog(client: SupabaseClient, organization: string) {
  const items = (await rows(client, organization, "supply_stock")).map(stockOut)
    .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""), "id-ID"));
  return { items, illustrative: false };
}
export async function ownRequests(client: SupabaseClient, organization: string, userId: string) {
  return { items: (await rows(client, organization, "supply_request", userId)).map(requestOut), illustrative: false };
}
export async function requestQueue(client: SupabaseClient, organization: string) {
  return (await rows(client, organization, "supply_request")).map(requestOut);
}
export async function warehouseProfile(client: SupabaseClient, organization: string) {
  const found = await rows(client, organization, "warehouse_profile");
  const first = found[found.length - 1];
  return first ? stockOut(first) : null;
}
export async function saveRequest(client: SupabaseClient, organization: string, payload: Record<string, unknown>) {
  const saved = await supplyAction(client, organization, "create_request", payload);
  return { ...saved, history: saved.history ?? [] };
}
