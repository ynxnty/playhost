import ael
import ael.impl
import ael.ref

# External runtime boundaries referenced by forbid rules.
ael.Component("ext_node_fs") {
    title = "Node filesystem modules"
    statement = "External Node filesystem modules restricted strictly to host_runtime."
    external = True
}

ael.Component("ext_bun_runtime") {
    title = "Bun runtime modules"
    statement = "External Bun-specific runtime modules restricted strictly to host_runtime."
    external = True
}

ael.Component("ext_node_core") {
    title = "Node core modules"
    statement = "External Node core modules unavailable in browser compatibility patches."
    external = True
}

impl.Bind(ref.component("ext_node_fs")) {
    packages = ["node:fs", "fs", "node:fs/promises", "fs/promises"]
}

impl.Bind(ref.component("ext_bun_runtime")) {
    packages = ["bun:test", "bun:sqlite", "bun:ffi", "bun:jsc", "bun:dns", "bun"]
}

ael.Component("ext_web_ui_frameworks") {
    title = "Web UI framework packages"
    statement = "External React, Tailwind CSS, and shadcn/ui packages restricted strictly to the web package."
    external = True
}

impl.Bind(ref.component("ext_web_ui_frameworks")) {
    packages = [
        "react",
        "react-dom",
        "tailwindcss",
        "@tailwindcss/vite",
        "class-variance-authority",
        "lucide-react",
        "tailwind-merge",
        "clsx",
        "@radix-ui/react-slot",
    ]
}

impl.Bind(ref.component("ext_node_core")) {
    packages = [
        "node:path",
        "path",
        "node:os",
        "os",
        "node:crypto",
        "crypto",
        "node:child_process",
        "child_process",
        "node:http",
        "http",
        "node:https",
        "https",
        "node:net",
        "net",
        "node:url",
        "url",
        "node:util",
        "util",
        "node:stream",
        "stream",
        "node:buffer",
        "buffer",
        "node:zlib",
        "zlib",
        "node:process",
        "process",
        "node:events",
        "events",
        "node:assert",
        "assert",
        "node:timers",
        "timers",
        "node:dns",
        "dns",
        "node:tls",
        "tls",
        "node:http2",
        "http2",
        "node:dgram",
        "dgram",
        "node:worker_threads",
        "worker_threads",
    ]
}

# Top-level monorepo packages (ADR-0014).
ael.Component("contract") {
    title = "Contract package"
    statement = "Shares Zod schemas, API types, and compat runtime key constants across packages."
    forbids = [
        ael.Forbid(ref.component("host")) {per = [ref.decision("monorepo_boundaries")]},
        ael.Forbid(ref.component("web")) {per = [ref.decision("monorepo_boundaries")]},
        ael.Forbid(ref.component("compat")) {per = [ref.decision("monorepo_boundaries")]},
    ]
    satisfies = [ref.requirement("shared_contracts")]
}

ael.Component("host") {
    title = "Host package"
    statement = "Serves registered MV/MZ games read-only, enforces PIN access, and stores saves on macOS."
    forbids = [
        ael.Forbid(ref.component("web")) {per = [ref.decision("monorepo_boundaries")]},
        ael.Forbid(ref.component("compat")) {per = [ref.decision("monorepo_boundaries"), ref.decision("bun_hono_runtime")]},
    ]
    satisfies = [
        ref.requirement("readonly_game_delivery"),
        ref.requirement("host_save_persistence"),
        ref.requirement("lan_pin_protection"),
        ref.requirement("bonjour_qr_discovery"),
    ]
}

ael.Component("host_entry") {
    title = "Host barrel entrypoint"
    statement = "Re-exports host domain modules and runtime helpers from packages/host/src/index.ts."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("host_http")) {purpose = "Exports HTTP app factory"},
        ael.Use(ref.component("host_cli")) {purpose = "Exports playhost CLI runner and serve command"},
        ael.Use(ref.component("host_library")) {purpose = "Exports library registration and reconciliation"},
        ael.Use(ref.component("host_saves")) {purpose = "Exports host save-data service"},
        ael.Use(ref.component("host_access")) {purpose = "Exports PIN and loopback access guard"},
        ael.Use(ref.component("host_delivery")) {purpose = "Exports read-only delivery and script injection"},
        ael.Use(ref.component("host_discovery")) {purpose = "Exports Bonjour URL builder and QR encoder"},
        ael.Use(ref.component("host_runtime")) {purpose = "Exports data-dir, fs, settings, and server helpers"},
    ]
    forbids = [
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
    ]
}

ael.Component("web") {
    title = "Web UI package"
    statement = "Provides the React SPA for the library and PIN screens structured with Feature-Sliced Design."
    uses = [ael.Use(ref.component("contract")) {purpose = "Consumes shared API schemas and types"}]
    forbids = [
        ael.Forbid(ref.component("compat")) {per = [ref.decision("monorepo_boundaries")]},
        ael.Forbid(ref.component("host_library")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_saves")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_access")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_delivery")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_discovery")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_cli")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_runtime")) {per = [ref.decision("web_fsd_architecture")]},
    ]
    satisfies = [ref.requirement("web_library_shell")]
}

ael.Component("compat") {
    title = "Compat patch package"
    statement = "Supplies browser-only Common Patch modules injected before game scripts."
    forbids = [
        ael.Forbid(ref.component("host")) {per = [ref.decision("monorepo_boundaries")]},
        ael.Forbid(ref.component("web")) {per = [ref.decision("monorepo_boundaries")]},
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("bun_hono_runtime")]},
        ael.Forbid(ref.component("ext_node_core")) {per = [ref.decision("bun_hono_runtime")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
        ael.Forbid(ref.component("ext_web_ui_frameworks")) {per = [ref.decision("web_fsd_architecture")]},
    ]
    satisfies = [ref.requirement("browser_compat_patch")]
}

ael.Component("compat_entry") {
    title = "Compat barrel entrypoint"
    statement = "Re-exports the compat bootstrap entry from packages/compat/src/index.ts."
    parent = ref.component("compat")
    uses = [ael.Use(ref.component("compat_bootstrap")) {purpose = "Exports bootstrapCompat entrypoint"}]
}

impl.Bind(ref.component("contract")) {owns = [impl.glob("packages/contract/src/**")]}
impl.Bind(ref.component("host_entry")) {owns = [impl.glob("packages/host/src/index.ts")]}
impl.Bind(ref.component("web")) {owns = [impl.glob("packages/web/src/**")]}
impl.Bind(ref.component("compat_entry")) {owns = [impl.glob("packages/compat/src/index.ts")]}

# Core requirements.
ael.Requirement("shared_contracts") {
    title = "Shared API contracts"
    statement = "The monorepo defines schemas and compatibility keys once in contract without reverse dependencies."
}

ael.Requirement("readonly_game_delivery") {
    title = "Read-only game delivery"
    statement = "The host registers and serves MV/MZ game folders read-only and injects compatibility patches at delivery time."
}

ael.Requirement("host_save_persistence") {
    title = "Host save persistence"
    statement = "The host stores and serves save data by game ID and slot so multiple player devices share progress."
}

ael.Requirement("lan_pin_protection") {
    title = "LAN PIN protection"
    statement = "The host requires PIN authentication from non-loopback LAN devices while exempting loopback management."
}

ael.Requirement("web_library_shell") {
    title = "Web library shell"
    statement = "The web package remains isolated from compat patches and consumes only contract and host RPC types."
}

ael.Requirement("browser_compat_patch") {
    title = "Browser compatibility patch"
    statement = "The compat package runs strictly in browsers and redirects MV/MZ storage and NW.js calls cleanly."
}

ael.Requirement("bonjour_qr_discovery") {
    title = "Bonjour QR discovery"
    statement = "The host displays a loopback-only QR code pointing to <MacName>.local without embedding PIN or cookie values."
}
