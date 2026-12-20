import type {
  HostDiscoveryResponse,
  PublicGameSummary,
  RelinkCandidate,
} from "@playhost/contract";
import { useNavigate } from "@tanstack/react-router";
import { Gamepad2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchLibrary } from "@/entities/game";
import { fetchAccessStatus } from "@/entities/session";
import { fetchHostDiscovery } from "@/features/host-discovery";
import { fetchRelinkCandidates } from "@/features/relink-game";
import { Alert, AlertDescription, Button } from "@/shared/ui";
import { HostPanel } from "@/widgets/host-panel";
import { LibraryShelf } from "@/widgets/library-shelf";

export function LibraryPage() {
  const navigate = useNavigate();
  const [games, setGames] = useState<PublicGameSummary[]>([]);
  const [isLoopback, setIsLoopback] = useState(false);
  const [discovery, setDiscovery] = useState<HostDiscoveryResponse | null>(
    null,
  );
  const [relinkCandidates, setRelinkCandidates] = useState<RelinkCandidate[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const isCurrent = () =>
      mountedRef.current && requestIdRef.current === requestId;

    setLoading(true);
    setErrorMessage(null);
    try {
      const status = await fetchAccessStatus();
      if (!isCurrent()) {
        return;
      }
      if (!status.authenticated) {
        await navigate({ to: "/pin", replace: true });
        return;
      }
      setIsLoopback(status.isLoopback);

      const libraryResult = await fetchLibrary();
      if (!isCurrent()) {
        return;
      }
      if (libraryResult === "pin_required") {
        await navigate({ to: "/pin", replace: true });
        return;
      }
      setGames(libraryResult);

      if (status.isLoopback) {
        const [candidates, discoveryInfo] = await Promise.all([
          fetchRelinkCandidates().catch(() => []),
          fetchHostDiscovery().catch(() => null),
        ]);
        if (!isCurrent()) {
          return;
        }
        setRelinkCandidates(candidates);
        setDiscovery(discoveryInfo);
      } else {
        setRelinkCandidates([]);
        setDiscovery(null);
      }
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "ライブラリの読み込みに失敗しました。",
      );
    } finally {
      if (isCurrent()) {
        setLoading(false);
      }
    }
  }, [navigate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div
      className="min-h-dvh bg-background pb-[max(2rem,env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[max(1rem,env(safe-area-inset-top))]"
      data-testid="library-page"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-center gap-2.5">
            <Gamepad2 className="h-6 w-6 text-primary" aria-hidden />
            <div>
              <h1 className="text-xl font-bold tracking-tight">PlayHost</h1>
              <p className="text-xs text-muted-foreground">ライブラリ</p>
            </div>
          </div>
          <Button
            variant="outline"
            onClick={() => void loadData()}
            disabled={loading}
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden
            />
            更新
          </Button>
        </header>

        {errorMessage ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        <main className="flex flex-col gap-8">
          <LibraryShelf
            games={games}
            loading={loading}
            isLoopback={isLoopback}
          />
          {isLoopback ? (
            <HostPanel
              discovery={discovery}
              games={games}
              relinkCandidates={relinkCandidates}
              onChanged={() => void loadData()}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
