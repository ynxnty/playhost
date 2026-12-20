import { type FormEvent, useState } from "react";
import { Alert, AlertDescription, Button, Input } from "@/shared/ui";
import { verifyPin } from "../api/verify-pin";

export interface PinFormProps {
  onVerified: () => void;
}

export function PinForm({ onVerified }: PinFormProps) {
  const [pin, setPin] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = pin.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setErrorMessage("6桁の数字の PIN を入力してください。");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const outcome = await verifyPin(trimmed);
      if (outcome.status === "ok") {
        onVerified();
        return;
      }
      if (outcome.status === "locked") {
        const minutes = Math.max(1, Math.ceil(outcome.retryAfterSeconds / 60));
        setErrorMessage(
          `失敗が続いたため一時的にロックされています。約${minutes}分後に再度お試しください。`,
        );
        return;
      }
      if (outcome.status === "invalid") {
        setErrorMessage("PIN が正しくありません。");
        return;
      }
      setErrorMessage(outcome.message);
    } catch {
      setErrorMessage("ホストへ接続できませんでした。");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-2">
        <label htmlFor="pin-input" className="text-sm font-medium">
          PIN（6桁の数字）
        </label>
        <Input
          id="pin-input"
          name="pin"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          placeholder="000000"
          value={pin}
          onChange={(event) => {
            const digitsOnly = event.target.value
              .replace(/\D/g, "")
              .slice(0, 6);
            setPin(digitsOnly);
          }}
          className="text-center text-2xl tracking-[0.4em]"
          aria-invalid={errorMessage !== null}
          aria-describedby={errorMessage ? "pin-error" : undefined}
          disabled={submitting}
          autoFocus
        />
      </div>

      {errorMessage ? (
        <Alert id="pin-error" variant="destructive" data-testid="pin-error">
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      <Button type="submit" size="lg" disabled={submitting}>
        {submitting ? "確認中..." : "ライブラリを開く"}
      </Button>
    </form>
  );
}
