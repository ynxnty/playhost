import type { RelinkCandidate } from "@playhost/contract";
import { apiClient } from "@/shared/api";

export async function fetchRelinkCandidates(): Promise<RelinkCandidate[]> {
  const response = await apiClient.api.library["relink-candidates"].$get();
  if (!response.ok) {
    return [];
  }
  const body = await response.json();
  return body.candidates;
}

export async function confirmRelink(options: {
  folderPath: string;
  gameId: string;
}): Promise<boolean> {
  const response = await apiClient.api.library.relink.$post({
    json: options,
  });
  return response.ok;
}
