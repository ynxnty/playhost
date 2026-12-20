export interface HostServerHandle {
  hostname: string;
  port: number;
  stop: () => void;
}

export interface HostRequestEnv {
  remoteAddress: string;
}

export function startHostServer(options: {
  fetch: (
    request: Request,
    env: HostRequestEnv,
  ) => Response | Promise<Response>;
  port?: number;
  hostname?: string;
}): HostServerHandle {
  const hostname = options.hostname ?? "0.0.0.0";
  const server = Bun.serve({
    hostname,
    port: options.port ?? 0,
    fetch(req, srv) {
      const remoteAddress = srv.requestIP(req)?.address ?? "";
      return options.fetch(req, { remoteAddress });
    },
  });

  return {
    hostname: server.hostname ?? hostname,
    port: server.port ?? 0,
    stop: () => {
      server.stop(true);
    },
  };
}
