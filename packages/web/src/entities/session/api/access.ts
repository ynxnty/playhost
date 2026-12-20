import { apiClient } from "@/shared/api";

export interface AccessStatus {
  authenticated: boolean;
  isLoopback: boolean;
}

export async function fetchAccessStatus(): Promise<AccessStatus> {
  const response = await apiClient.api.access.status.$get();
  if (!response.ok) {
    throw new Error(`アクセス状態を取得できませんでした (${response.status})`);
  }
  return response.json();
}
