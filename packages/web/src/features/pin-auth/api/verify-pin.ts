import { apiClient } from "@/shared/api";

export type VerifyPinOutcome =
  | { status: "ok" }
  | { status: "invalid" }
  | { status: "locked"; retryAfterSeconds: number }
  | { status: "error"; message: string };

export async function verifyPin(pin: string): Promise<VerifyPinOutcome> {
  const response = await apiClient.api.access.verify.$post({
    json: { pin },
  });

  if (response.ok) {
    return { status: "ok" };
  }

  const status: number = response.status;
  if (status === 429) {
    const body = await response.json().catch(() => null);
    const retryAfterSeconds =
      body &&
      "retryAfterSeconds" in body &&
      typeof body.retryAfterSeconds === "number"
        ? body.retryAfterSeconds
        : 60;
    return { status: "locked", retryAfterSeconds };
  }

  if (status === 400 || status === 401) {
    return { status: "invalid" };
  }

  return {
    status: "error",
    message: `PIN の確認に失敗しました (${status})`,
  };
}
