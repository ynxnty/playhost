import type { HostDiscoveryResponse } from "@playhost/contract";
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui";

export interface HostDiscoveryCardProps {
  discovery: HostDiscoveryResponse;
}

export function HostDiscoveryCard({ discovery }: HostDiscoveryCardProps) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const scheduleReset = () => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopyStatus("idle");
    }, 2000);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(discovery.bonjourUrl);
      setCopyStatus("copied");
      scheduleReset();
    } catch {
      setCopyStatus("failed");
      scheduleReset();
    }
  };

  return (
    <Card data-testid="host-discovery-card">
      <CardHeader>
        <CardTitle as="h2" className="text-lg">
          プレイ端末からの接続
        </CardTitle>
        <CardDescription>
          Mac や iPad、スマホなどのプレイ端末で QR
          コードを読み取ると、このホストのライブラリを開けます。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <div className="shrink-0 self-center rounded-lg border border-border bg-white p-3 sm:self-start">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox={`0 0 ${discovery.qr.size} ${discovery.qr.size}`}
            shapeRendering="crispEdges"
            role="img"
            aria-label={`${discovery.bonjourUrl} を開く QR コード`}
            className="h-44 w-44"
            data-testid="discovery-qr-svg"
            data-qr-url={discovery.bonjourUrl}
          >
            <rect
              width={discovery.qr.size}
              height={discovery.qr.size}
              fill="#ffffff"
            />
            <path d={discovery.qr.path} fill="#000000" />
          </svg>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              ライブラリ URL（Bonjour）
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <code
                className="min-w-0 break-all rounded-md bg-muted px-2.5 py-1.5 font-mono text-sm font-semibold text-foreground"
                data-testid="discovery-bonjour-url"
              >
                {discovery.bonjourUrl}
              </code>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleCopy()}
                className="min-h-11 shrink-0"
              >
                {copyStatus === "copied" ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden />
                    コピーしました
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden />
                    URL をコピー
                  </>
                )}
              </Button>
            </div>
            {copyStatus === "failed" ? (
              <p
                className="text-xs text-destructive"
                role="status"
                aria-live="polite"
              >
                URL のコピーに失敗しました。手動で選択してコピーしてください。
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              初回接続用 PIN
            </span>
            <p
              className="font-mono text-2xl font-bold tracking-[0.25em] text-foreground"
              data-testid="discovery-pin"
            >
              {discovery.pin}
            </p>
            <p className="text-xs text-muted-foreground">
              ※ セキュリティのため PIN は QR コードには含まれません。
            </p>
          </div>

          {discovery.ipUrls.length > 0 ? (
            <div className="flex flex-col gap-1 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">
                .local が解決できないプレイ端末用の補助 URL（IP アドレス）
              </span>
              <ul className="flex flex-col gap-0.5">
                {discovery.ipUrls.map((url) => (
                  <li key={url}>
                    <code
                      className="break-all font-mono text-xs text-muted-foreground"
                      data-testid="discovery-ip-url"
                    >
                      {url}
                    </code>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
