import type { SupabaseClient } from "@supabase/supabase-js";
import { databaseError, WorkspaceError } from "@/lib/supabase/workspace";

/** Lab worksheet payload; mirrors backend/app/workspace/lab_reports.py. Validated in PostgreSQL. */
type Day = "0" | "7" | "14";
type Check = "Belum diverifikasi" | "Sesuai" | "Tidak sesuai";
export interface LabReportPayload {
  product: string; batch: string; document_no?: string; revision?: string; effective_date?: string;
  test_date?: string; trial_type?: string; lkt_no?: string; protocol: string; source: string;
  origin: "Pengujian internal" | "Transkripsi laporan sumber" | "Data contoh ilustratif";
  analyst: string; recorder?: string; reviewer?: string; background?: string; objectives?: string;
  batch_size?: string; criteria_reference?: string; conclusion?: string; notes?: string;
  materials?: { code?: string; name: string; active_pct?: string; density?: string; active_in_product?: string;
    weight_pct?: string; amount?: string; batch_no?: string; supplier?: string }[];
  equipment?: { category: "Pembuatan" | "Penyimpanan" | "Pengujian"; name: string; function?: string;
    spec?: string; calibration?: string }[];
  procedure?: { instruction: string; note?: string }[];
  trial_results?: { parameter: string; criterion?: string; result?: string }[];
  documents?: { kind: "Produksi" | "Analisa"; name: string; number?: string; verification?: Check }[];
  schedule?: { day: Day; date?: string; temperature?: string; rh?: string; verification?: Check }[];
  process?: { condition: string; day: Day; activity: string; verification?: Check }[];
  observations: { condition: string; group?: string; parameter: string; criterion?: string; day0?: string;
    day7?: string; day14?: string; assessment?: "Belum dinilai" | "Memenuhi" | "Tidak memenuhi" | "Perlu tinjauan" }[];
}
export const LAB_REPORT_FIELDS: (keyof LabReportPayload)[] = [
  "product", "batch", "document_no", "revision", "effective_date", "test_date", "trial_type", "lkt_no",
  "protocol", "source", "origin", "analyst", "recorder", "reviewer", "background", "objectives", "batch_size",
  "criteria_reference", "conclusion", "notes", "materials", "equipment", "procedure", "trial_results",
  "documents", "schedule", "process", "observations",
];
export const LAB_REPORT_MAX_BYTES = 131072;

export async function saveLabReport(client: SupabaseClient, organization: string,
  payload: Record<string, unknown>, recordId: string | null = null) {
  const { data, error } = await client.rpc("baylab_lab_report_save", {
    p_organization: organization, p_payload: payload, p_record_id: recordId,
  });
  if (error?.code === "PGRST202" || error?.code === "42883") {
    throw new WorkspaceError(503, "Lembar uji cloud belum aktif. Administrator perlu menjalankan SQL 202612210001_lab_reports.sql di Supabase.");
  }
  if (error) databaseError(error);
  return data as LabReportPayload & { id: string; created: number };
}
