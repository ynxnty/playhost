import ael
import ael.ref

ael.Decision("launcher_not_converter") {
    title = "Launcher not converter"
    statement = "PlayHost serves original game folders read-only and injects compatibility patches at HTTP delivery time."
    rationale = "Mutating or copying game folders risks corrupting originals and duplicates gigabytes of assets."
    governs = [ref.component("host_delivery"), ref.component("host_library")]
    rejected_alternatives = {
        convert_in_place = "Overwrites user-owned game files irreversibly.",
        convert_to_copy = "Duplicates large assets and breaks updates to source folders.",
    }
}

ael.Decision("mv_mz_only") {
    title = "MV and MZ only"
    statement = "PlayHost supports only RPG Maker MV and MZ games and models engine as a strict mv or mz union."
    rationale = "Other engines require distinct runtimes and cannot share the browser compatibility layer."
    governs = [ref.component("host_library"), ref.component("contract")]
    rejected_alternatives = {
        support_older_engines = "Requires Wine or native emulators outside LAN browser scope.",
    }
}

ael.Decision("save_data_on_host") {
    title = "Save data on host"
    statement = "Save data lives exclusively in the host data directory by game ID with last-writer-wins writes and no locks."
    rationale = "Browser storage isolates devices, hits quota limits, and risks eviction; locks strand forgotten tabs."
    governs = [ref.component("host_saves"), ref.component("compat_storage")]
    rejected_alternatives = {
        browser_local_storage = "Cannot share saves across devices and risks Safari ITP eviction.",
        offline_sync_with_locks = "Adds heavy conflict resolution and blocks play when a tab stays open.",
    }
}

ael.Decision("host_only_registration") {
    title = "Host-only registration"
    statement = "Games enter the library only via host-side drop-folder watching or loopback path registration."
    rationale = "Accepting uploaded archives expands host attack surface and violates read-only folder ownership."
    governs = [ref.component("host_library"), ref.component("host_http")]
    rejected_alternatives = {
        browser_upload = "Requires archive extraction and copies untrusted files to the host.",
    }
}

ael.Decision("lan_pin_auth") {
    title = "LAN PIN authentication"
    statement = "Non-loopback LAN requests require a valid PIN cookie while loopback requests bypass PIN using socket IP only."
    rationale = "Protects games on shared LANs without trusting spoofable forwarding headers or exposing tunnels."
    governs = [ref.component("host_access"), ref.component("host_http")]
    rejected_alternatives = {
        no_auth = "Leaves games and saves open to any device on the local network.",
        header_loopback = "Allows remote callers to spoof X-Forwarded-For and bypass host-only APIs.",
    }
}

ael.Decision("two_layer_compat_patch") {
    title = "Two-layer compatibility patch"
    statement = "Delivery always injects the generic Common Patch before any game-specific patch scripts."
    rationale = "Keeping generic fixes separate from game-specific patches prevents game literals from leaking into compat."
    governs = [ref.component("host_delivery"), ref.component("compat_bootstrap")]
    rejected_alternatives = {
        single_branching_patch = "Turns the shared bundle into fragile game-specific conditionals.",
    }
}

ael.Decision("game_identity_fingerprint") {
    title = "Game identity and fingerprint"
    statement = "Each registered game receives a random game ID while System.json fingerprints aid single-match relinking."
    rationale = "Binding saves to folder paths breaks saves whenever users move or rename game directories."
    governs = [ref.component("host_library"), ref.component("host_saves"), ref.component("host_runtime")]
    rejected_alternatives = {
        path_as_id = "Moving a game folder orphans its saves and per-game patches.",
    }
}

ael.Decision("ael_enforcement") {
    title = "AEL architecture enforcement"
    statement = "Architecture boundaries and pinned bindings use https://ael.sh/ (.ael/) paired with complementary CI checks."
    rationale = "Prose rules drift during AI-assisted edits unless machine-checked in CI on every pull request."
    governs = [ref.component("host"), ref.component("compat"), ref.component("contract"), ref.component("web")]
    rejected_alternatives = {
        docs_only = "Unchecked prose rules erode silently over time.",
        custom_shell_and_depcruise = "Cannot model decisions, code/test pins, or drift checks natively.",
    }
}

ael.Decision("data_dir_isolation") {
    title = "Data directory isolation"
    statement = "Host-generated state lives strictly under the resolved data directory, which never overlaps the drop folder."
    rationale = "Prevents mixing mutable saves, settings, and PIN files into read-only game folders."
    governs = [ref.component("host_runtime")]
    rejected_alternatives = {
        store_next_to_games = "Violates read-only game folder isolation and scatters host state.",
    }
}

ael.Decision("bun_hono_runtime") {
    title = "Bun and Hono runtime"
    statement = "Host services run on Bun and Hono, isolating Bun APIs in runtime while compat remains browser-only."
    rationale = "Enables single-binary distribution and typed Hono RPC while limiting rollback cost if Bun hits gaps."
    governs = [ref.component("host"), ref.component("compat"), ref.component("host_runtime")]
    rejected_alternatives = {
        node_only_host = "Requires users to install and manage Node on macOS.",
        compat_node_imports = "Breaks execution inside mobile and desktop web browsers.",
    }
}

ael.Decision("monorepo_boundaries") {
    title = "Monorepo package boundaries"
    statement = "The workspace keeps exactly four packages (host, web, compat, contract) with strictly acyclic dependencies."
    rationale = "Explicit package boundaries prevent browser bundles from pulling server or Zod code unintentionally."
    governs = [ref.component("contract"), ref.component("host"), ref.component("web"), ref.component("compat")]
    rejected_alternatives = {
        single_package = "Blurs host, browser patch, and UI runtime dependencies.",
    }
}

ael.Decision("host_layering") {
    title = "Host module layering"
    statement = "Host dependencies flow one way from http through domain modules to runtime, hiding fs and Bun APIs in runtime."
    rationale = "Prevents circular coupling and isolates platform APIs for easier testing and future runtime swaps."
    governs = [
        ref.component("host_runtime"),
        ref.component("host_access"),
        ref.component("host_library"),
        ref.component("host_saves"),
        ref.component("host_delivery"),
        ref.component("host_discovery"),
        ref.component("host_http"),
        ref.component("host_cli"),
    ]
    rejected_alternatives = {
        direct_fs_in_domains = "Scatters runtime assumptions and breaks strict read-only auditing.",
    }
}

ael.Decision("compat_concern_isolation") {
    title = "Compat concern isolation"
    statement = "Compat concern modules stay mutually independent and isolate MV and MZ differences in separate files."
    rationale = "Prevents cross-concern coupling and keeps bootstrap responsible for deterministic patch ordering."
    governs = [
        ref.component("compat_bootstrap"),
        ref.component("compat_storage"),
        ref.component("compat_nwjs"),
        ref.component("compat_overlay"),
    ]
    rejected_alternatives = {
        engine_first_folders = "Duplicates concern logic across MV and MZ directories.",
    }
}

ael.Decision("web_fsd_architecture") {
    title = "Web UI FSD architecture"
    statement = "The web package uses React, Tailwind CSS, shadcn/ui under shared/ui, code-based TanStack Router in app, and strict FSD layers without Service Workers or iframes."
    rationale = "Enforced FSD layers and public APIs prevent dependency drift while keeping compat free of UI framework dependencies and games at top-level URLs."
    governs = [
        ref.component("web"),
        ref.component("compat"),
        ref.component("web_app"),
        ref.component("web_pages"),
        ref.component("web_widgets"),
        ref.component("web_features"),
        ref.component("web_entities"),
        ref.component("web_shared"),
        ref.component("web_shared_ui"),
        ref.component("web_tooling"),
    ]
    rejected_alternatives = {
        type_based_folders = "Allows uncontrolled cross-imports that cannot be verified cleanly.",
        file_based_routing = "Collides with the FSD pages layer and forces Steiger exceptions.",
        iframe_game_embed = "Causes iOS Safari audio, fullscreen, and keyboard focus issues.",
    }
}

ael.Decision("bonjour_qr_discovery") {
    title = "Bonjour and QR code discovery"
    statement = "Player devices are guided to <MacName>.local via a QR code built in a single place without PIN or cookie values, shown only on loopback."
    rationale = "DHCP rotates LAN IP addresses while embedding PINs in QR codes leaks credentials if photographed."
    governs = [ref.component("host_discovery"), ref.component("host_http")]
    rejected_alternatives = {
        ip_only_url = "Breaks bookmarks whenever DHCP assigns a new LAN IP address.",
        pin_in_qr_url = "Exposes the host PIN to anyone who sees or captures the QR image.",
    }
}
