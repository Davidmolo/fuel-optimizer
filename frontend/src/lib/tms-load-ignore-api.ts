import { apiRequest } from "@/lib/api";

export async function ignoreTmsLoad(loadId: string, note: string) {
  return apiRequest(`/api/v1/tms/loads/${loadId}/ignore`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export async function restoreIgnoredTmsLoad(loadId: string, note?: string) {
  return apiRequest(`/api/v1/tms/loads/${loadId}/ignore/restore`, {
    method: "POST",
    body: JSON.stringify({ note: note?.trim() || undefined }),
  });
}