import type { HostApp } from "@playhost/host";
import { hc } from "hono/client";

export const apiClient = hc<HostApp>("/");
