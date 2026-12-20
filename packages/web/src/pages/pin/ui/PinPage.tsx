import { useNavigate } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchAccessStatus } from "@/entities/session";
import { PinForm } from "@/features/pin-auth";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui";

export function PinPage() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const status = await fetchAccessStatus();
        if (active && status.authenticated) {
          await navigate({ to: "/", replace: true });
          return;
        }
      } catch {
        // Keep the PIN form visible if status probe transiently fails.
      } finally {
        if (active) {
          setChecking(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <main
      className="flex min-h-dvh items-center justify-center bg-background pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))]"
      data-testid="pin-page"
    >
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/15 text-primary">
            <Lock className="h-6 w-6" aria-hidden />
          </div>
          <CardTitle as="h1" className="text-xl">
            PlayHost
          </CardTitle>
          <CardDescription>
            ホストに表示されている 6桁の PIN を入力してください。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {checking ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              確認中...
            </p>
          ) : (
            <PinForm
              onVerified={() => void navigate({ to: "/", replace: true })}
            />
          )}
        </CardContent>
      </Card>
    </main>
  );
}
