import {
  type HostDiscoveryResponse,
  HostDiscoveryResponseSchema,
} from "@playhost/contract";
import { apiClient } from "@/shared/api";

export async function fetchHostDiscovery(): Promise<HostDiscoveryResponse | null> {
  const response = await apiClient.api.discovery.$get();
  if (!response.ok) {
    return null;
  }
  const body = await response.json().catch(() => null);
  const parsed = HostDiscoveryResponseSchema.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}
