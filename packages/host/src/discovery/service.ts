import type { QrCodeData } from "@playhost/contract";
import { getLocalHostName, listLanIpv4Addresses } from "../runtime";
import { encodeQrCode } from "./qr";
import { buildHostDiscoveryUrls, type DiscoveryUrls } from "./url";

export interface HostDiscoveryInfo extends DiscoveryUrls {
  qr: QrCodeData;
}

export interface DiscoveryService {
  getDiscoveryInfo: () => HostDiscoveryInfo;
}

export function createDiscoveryService(options: {
  getPort: () => number;
  getLocalHostName?: () => string;
  getLanIpv4Addresses?: () => string[];
}): DiscoveryService {
  const resolveHostName = options.getLocalHostName ?? getLocalHostName;
  const resolveLanIps = options.getLanIpv4Addresses ?? listLanIpv4Addresses;

  return {
    getDiscoveryInfo: () => {
      const urls = buildHostDiscoveryUrls({
        localHostName: resolveHostName(),
        port: options.getPort(),
        lanIpv4Addresses: resolveLanIps(),
      });
      const qr = encodeQrCode(urls.bonjourUrl);
      return {
        ...urls,
        qr,
      };
    },
  };
}
