import ael
import ael.impl
import ael.ref

ael.Component("host_runtime") {
    title = "Host runtime layer"
    statement = "Encapsulates data directory resolution, atomic filesystem helpers, host settings, network discovery, Windows Task Scheduler and macOS launchd helpers, and Bun HTTP serving."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Validates host settings schema"},
        ael.Use(ref.component("ext_node_fs")) {purpose = "Reads and writes host files atomically"},
        ael.Use(ref.component("ext_node_core")) {purpose = "Uses path, os, and crypto primitives"},
    ]
    forbids = [
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("host_cli")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("host_access")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("host_library")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("host_saves")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("host_delivery")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("host_discovery")) {per = [ref.decision("host_layering")]},
    ]
    preserves = [ref.invariant("data_dir_no_overlap"), ref.invariant("game_id_storage_paths"), ref.invariant("launchd_agent_plist_safe"), ref.invariant("windows_task_xml_safe")]
}

ael.Component("host_access") {
    title = "Host access guard"
    statement = "Manages six-digit PIN persistence, HMAC device cookies, brute-force lockout, and IP-only loopback checks."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses access schemas"},
        ael.Use(ref.component("host_runtime")) {purpose = "Persists PIN and cookie secrets under data directory"},
        ael.Use(ref.component("ext_node_core")) {purpose = "Uses crypto HMAC and random bytes"},
    ]
    forbids = [
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
    ]
    preserves = [ref.invariant("pin_lockout_before_compare"), ref.invariant("loopback_ip_only")]
}

ael.Component("host_library") {
    title = "Host library module"
    statement = "Detects MV/MZ folders, generates game IDs, extracts fingerprints, and watches the drop folder."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Validates library and relink schemas"},
        ael.Use(ref.component("host_runtime")) {purpose = "Reads game metadata and writes library.json"},
        ael.Use(ref.component("ext_node_core")) {purpose = "Uses path and crypto primitives"},
    ]
    forbids = [
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("host_delivery")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
    ]
    preserves = [ref.invariant("readonly_game_folder"), ref.invariant("single_match_relink")]
}

ael.Component("host_saves") {
    title = "Host saves module"
    statement = "Stores and reads save slots per game ID using atomic last-writer-wins writes without locks or deletes."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Validates save slot names and payloads"},
        ael.Use(ref.component("host_runtime")) {purpose = "Resolves game save dir and writes atomically"},
        ael.Use(ref.component("ext_node_core")) {purpose = "Joins save file paths safely"},
    ]
    forbids = [
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
    ]
    preserves = [ref.invariant("saves_last_writer_wins_no_delete")]
}

ael.Component("host_delivery") {
    title = "Host delivery module"
    statement = "Serves game files read-only and injects runtime config, common patch, and game patches in order."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses compat config schema and global keys"},
        ael.Use(ref.component("host_library")) {purpose = "Looks up registered available games"},
        ael.Use(ref.component("host_runtime")) {purpose = "Reads contained game files safely"},
        ael.Use(ref.component("ext_node_core")) {purpose = "Parses asset path extensions"},
    ]
    forbids = [
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
    ]
    preserves = [ref.invariant("patch_injection_order"), ref.invariant("thumbnail_readonly_decrypt"), ref.invariant("game_patch_schema_validated"), ref.invariant("embedded_assets_contained")]
}

ael.Component("host_discovery") {
    title = "Host discovery module"
    statement = "Builds Bonjour .local and fallback IPv4 URLs in a single place and encodes QR codes without PIN or cookie access."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses QrCodeData schema type"},
        ael.Use(ref.component("host_runtime")) {purpose = "Reads local Bonjour hostname and LAN IPv4 addresses"},
    ]
    forbids = [
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("host_access")) {per = [ref.decision("bonjour_qr_discovery")]},
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
    ]
    preserves = [ref.invariant("qr_url_no_pin_or_cookie")]
}

ael.Component("host_http") {
    title = "Host HTTP layer"
    statement = "Mounts PIN-protected Hono routes for access, library, delivery, discovery, and save-data endpoints."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Validates HTTP request payloads"},
        ael.Use(ref.component("host_access")) {purpose = "Enforces PIN and loopback guards"},
        ael.Use(ref.component("host_library")) {purpose = "Exposes library and loopback registration APIs"},
        ael.Use(ref.component("host_saves")) {purpose = "Exposes GET and PUT save endpoints"},
        ael.Use(ref.component("host_delivery")) {purpose = "Serves compat bundle and game assets"},
        ael.Use(ref.component("host_discovery")) {purpose = "Exposes loopback-only Bonjour QR discovery API"},
        ael.Use(ref.component("host_runtime")) {purpose = "Starts HTTP server with socket IP"},
    ]
    forbids = [
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
    ]
    preserves = [ref.invariant("qr_loopback_only")]
}

impl.Bind(ref.component("host_runtime")) {owns = [impl.glob("packages/host/src/runtime/**")]}
impl.Bind(ref.component("host_access")) {owns = [impl.glob("packages/host/src/access/**")]}
impl.Bind(ref.component("host_library")) {owns = [impl.glob("packages/host/src/library/**")]}
impl.Bind(ref.component("host_saves")) {owns = [impl.glob("packages/host/src/saves/**")]}
impl.Bind(ref.component("host_delivery")) {owns = [impl.glob("packages/host/src/delivery/**")]}
impl.Bind(ref.component("host_discovery")) {owns = [impl.glob("packages/host/src/discovery/**")]}
impl.Bind(ref.component("host_http")) {owns = [impl.glob("packages/host/src/http/**")]}

ael.Component("host_cli") {
    title = "Host CLI entrypoint"
    statement = "Parses serve and launchd CLI commands and wires host modules without direct filesystem or Bun calls."
    parent = ref.component("host")
    uses = [
        ael.Use(ref.component("host_access")) {purpose = "Creates PIN and loopback access guard"},
        ael.Use(ref.component("host_delivery")) {purpose = "Configures embedded or disk static asset delivery"},
        ael.Use(ref.component("host_discovery")) {purpose = "Publishes Bonjour URL and QR discovery info"},
        ael.Use(ref.component("host_http")) {purpose = "Constructs the Hono host app"},
        ael.Use(ref.component("host_library")) {purpose = "Creates library service and starts drop-folder watcher"},
        ael.Use(ref.component("host_runtime")) {purpose = "Resolves data dir, settings, server, and launchd helpers"},
        ael.Use(ref.component("host_saves")) {purpose = "Creates host save-data service"},
    ]
    forbids = [
        ael.Forbid(ref.component("ext_node_fs")) {per = [ref.decision("host_layering")]},
        ael.Forbid(ref.component("ext_bun_runtime")) {per = [ref.decision("bun_hono_runtime")]},
    ]
}

impl.Bind(ref.component("host_cli")) {owns = [impl.glob("packages/host/src/cli.ts")]}

# Key invariants.
ael.Invariant("data_dir_no_overlap") {
    title = "Data dir never overlaps drop folder"
    statement = "Host settings reject any drop folder that equals, contains, or lies inside the data directory."
    category = "safety"
    scope = [ref.component("host_runtime")]
}

ael.Invariant("game_id_storage_paths") {
    title = "Game-ID-scoped storage paths"
    statement = "Save and patch directories resolve strictly from validated game IDs inside the data directory."
    category = "security"
    scope = [ref.component("host_runtime"), ref.component("host_saves")]
}

ael.Invariant("pin_lockout_before_compare") {
    title = "PIN lockout evaluated before compare"
    statement = "Repeated failed PIN attempts lock out the remote IP before parsing or comparing subsequent PINs."
    category = "security"
    scope = [ref.component("host_access"), ref.component("host_http")]
}

ael.Invariant("loopback_ip_only") {
    title = "Loopback check uses socket IP only"
    statement = "Loopback detection ignores forwarding headers and checks only the socket remote address."
    category = "security"
    scope = [ref.component("host_access"), ref.component("host_http")]
}

ael.Invariant("readonly_game_folder") {
    title = "Read-only game folders"
    statement = "Game registration and missing-state reconciliation never write to or delete files inside game folders."
    category = "safety"
    scope = [ref.component("host_library"), ref.component("host_delivery")]
}

ael.Invariant("single_match_relink") {
    title = "Single-match fingerprint relink"
    statement = "Automatic relinking triggers only when a single missing game uniquely matches a newly discovered folder."
    category = "consistency"
    scope = [ref.component("host_library")]
}

ael.Invariant("saves_last_writer_wins_no_delete") {
    title = "Last-writer-wins saves with no delete"
    statement = "Save writes overwrite atomically without locking and expose no deletion endpoint or service method."
    category = "safety"
    scope = [ref.component("host_saves"), ref.component("host_http")]
}

ael.Invariant("patch_injection_order") {
    title = "Ordered patch injection"
    statement = "HTML delivery injects config, common patch, and game patches strictly before the first game script."
    category = "consistency"
    scope = [ref.component("host_delivery")]
}

ael.Invariant("thumbnail_readonly_decrypt") {
    title = "Read-only in-memory thumbnail decryption"
    statement = "Encrypted MV and MZ title images are decrypted strictly in memory without mutating game folders or allowing traversal."
    category = "safety"
    scope = [ref.component("host_delivery")]
}

ael.Invariant("game_patch_schema_validated") {
    title = "Game patch schema strictly validated"
    statement = "Per-game patches live under the host data directory by game ID and reject unknown operations on both write and load."
    category = "security"
    scope = [ref.component("host_delivery"), ref.component("host_http")]
}

ael.Invariant("qr_url_no_pin_or_cookie") {
    title = "QR URL excludes PIN and cookie values"
    statement = "Discovery and QR URLs are constructed in one module and never contain PINs, cookies, query strings, fragments, or credentials."
    category = "security"
    scope = [ref.component("host_discovery")]
}

ael.Invariant("qr_loopback_only") {
    title = "QR discovery endpoint is loopback-only"
    statement = "The discovery endpoint returning the QR code and Bonjour URL responds only to loopback socket addresses."
    category = "security"
    scope = [ref.component("host_http")]
}

ael.Invariant("embedded_assets_contained") {
    title = "Embedded static assets stay contained"
    statement = "Embedded compat and web assets reject traversal sequences and preserve cache headers without requiring disk paths."
    category = "security"
    scope = [ref.component("host_delivery")]
}

ael.Invariant("launchd_agent_plist_safe") {
    title = "LaunchAgent plist XML is escaped and validated"
    statement = "launchd plist generation validates host, binary path, and port, escapes XML values, and isolates launchctl behind runtime."
    category = "safety"
    scope = [ref.component("host_runtime")]
}

ael.Invariant("windows_task_xml_safe") {
    title = "Windows Task Scheduler XML is escaped and validated"
    statement = "Windows task XML generation validates task name, absolute binary path, host, and port, escapes XML and CLI arguments, and isolates schtasks behind runtime."
    category = "safety"
    scope = [ref.component("host_runtime")]
}

# Bound invariants and code anchors.
impl.Bind(ref.invariant("data_dir_no_overlap")) {
    verified_by = [
        impl.symbol("host_settings_storage_r0010_3::rejects_dropfolder_overlapping_datadir_without_writing_settings_json", file="packages/host/src/runtime/settings.test.ts"),
        impl.symbol("host_settings_storage_r0010_3::rejects_games_child_symlink_to_datadir_empty_datadir_and_overlapping_settings_on_disk", file="packages/host/src/runtime/settings.test.ts"),
    ]
}

impl.Bind(ref.invariant("game_id_storage_paths")) {
    verified_by = [
        impl.symbol("game_id_storage_path_resolvers_r0001_2_r0008_1::resolves_library_json_saves_gameid_and_patches_gameid_strictly_inside_datadir", file="packages/host/src/runtime/data-dir.test.ts"),
        impl.symbol("game_id_storage_path_resolvers_r0001_2_r0008_1::rejects_folder_paths_traversal_sequences_and_malformed_game_ids", file="packages/host/src/runtime/data-dir.test.ts"),
    ]
}

impl.Bind(ref.invariant("pin_lockout_before_compare")) {
    verified_by = [
        impl.symbol("createaccessservice::evaluates_lockout_before_comparing_pin_r0005_4_and_recovers_after_lockout_duration", file="packages/host/src/access/guard.test.ts"),
        impl.symbol("host_http_access_control::locks_out_brute_force_attempts_with_429_and_retry_after_even_on_correct_pin_r0005_4", file="packages/host/src/http/app.test.ts"),
    ]
}

impl.Bind(ref.invariant("loopback_ip_only")) {
    verified_by = [
        impl.symbol("isloopbackaddress_r0005_3::accepts_valid_ipv4_ipv6_and_ipv4_mapped_loopback_addresses", file="packages/host/src/access/loopback.test.ts"),
        impl.symbol("host_http_access_control::ignores_spoofed_forwarding_headers_when_checking_loopback_r0005_3", file="packages/host/src/http/app.test.ts"),
    ]
}

impl.Bind(ref.invariant("readonly_game_folder")) {
    verified_by = [
        impl.symbol("createlibraryservice_r0001_1_r0001_2_r0008_2::registers_a_strictly_read_only_game_folder_without_writing_to_it_r0001_1", file="packages/host/src/library/library.test.ts"),
        impl.symbol("drop_folder_scan_missing_state_and_fingerprint_relink_r0004_4_r0008_3::marks_deleted_game_as_missing_without_deleting_registration_save_data_or_game_patches_r0004_4", file="packages/host/src/library/reconcile.test.ts"),
    ]
}

impl.Bind(ref.invariant("single_match_relink")) {
    verified_by = [
        impl.symbol("drop_folder_scan_missing_state_and_fingerprint_relink_r0004_4_r0008_3::auto_relinks_when_a_single_missing_game_matches_fingerprint_preserving_game_id_and_saves_r0008_3", file="packages/host/src/library/reconcile.test.ts"),
        impl.symbol("drop_folder_scan_missing_state_and_fingerprint_relink_r0004_4_r0008_3::does_not_auto_relink_when_multiple_missing_games_share_the_same_fingerprint_r0008_3", file="packages/host/src/library/reconcile.test.ts"),
        impl.symbol("drop_folder_scan_missing_state_and_fingerprint_relink_r0004_4_r0008_3::does_not_auto_relink_when_1_missing_game_matches_2_new_folders_simultaneously_r0008_3", file="packages/host/src/library/reconcile.test.ts"),
    ]
}

impl.Bind(ref.invariant("saves_last_writer_wins_no_delete")) {
    verified_by = [
        impl.symbol("saves_store_r0003_2_r0003_3_r0003_4_r0008_1::allows_concurrent_overwrites_with_last_writer_wins_and_exposes_no_delete_method", file="packages/host/src/saves/store.test.ts"),
        impl.symbol("host_http_access_control::serves_pin_protected_save_data_endpoints_with_no_delete_route_r0003_2_r0003_4", file="packages/host/src/http/app.test.ts"),
    ]
}

impl.Bind(ref.invariant("patch_injection_order")) {
    verified_by = [
        impl.symbol("injectcompatscripts_r0006_3::injects_config_then_common_patch_then_game_patch_strictly_before_first_game_script_mv", file="packages/host/src/delivery/inject.test.ts"),
        impl.symbol("createdeliveryservice_r0001_3_r0006_3_r0012_3::serves_mv_index_html_with_common_game_patch_order_and_exact_encrypted_asset_bytes", file="packages/host/src/delivery/delivery.test.ts"),
    ]
}

impl.Bind(ref.invariant("thumbnail_readonly_decrypt")) {
    verified_by = [
        impl.symbol("decryptrpgmakerimage::decrypts_valid_mv_mz_encrypted_png_bytes_in_memory", file="packages/host/src/delivery/thumbnail.test.ts"),
        impl.symbol("resolvegamethumbnail::decrypts_encrypted_mv_rpgmvp_and_mz_png_title_images_without_mutating_disk", file="packages/host/src/delivery/thumbnail.test.ts"),
        impl.symbol("resolvegamethumbnail::rejects_traversal_title1name_and_falls_back_to_icon_icon_png", file="packages/host/src/delivery/thumbnail.test.ts"),
    ]
}

impl.Bind(ref.invariant("game_patch_schema_validated")) {
    verified_by = [
        impl.symbol("gamepatchstore_and_application_r0006_2_r0006_3_r0006_4::stores_validated_patches_strictly_under_resolvegamepatchdir_and_rejects_unknown_ops_on_write_and_load", file="packages/host/src/delivery/patches.test.ts"),
        impl.symbol("gamepatchstore_and_application_r0006_2_r0006_3_r0006_4::applies_all_4_operations_at_delivery_time_strictly_after_common_patch_without_touching_the_game_folder", file="packages/host/src/delivery/patches.test.ts"),
        impl.symbol("host_http_access_control::exposes_loopback_only_game_patch_api_and_rejects_invalid_schema_r0006_2_r0006_4", file="packages/host/src/http/app.test.ts"),
    ]
}

impl.Bind(ref.invariant("qr_url_no_pin_or_cookie")) {
    verified_by = [
        impl.symbol("host_discovery_url_builder_and_qr_encoder_r0011_1::builds_bare_root_bonjour_and_ipv4_urls_for_default_port_80_and_custom_ports", file="packages/host/src/discovery/discovery.test.ts"),
        impl.symbol("host_discovery_url_builder_and_qr_encoder_r0011_1::never_includes_query_strings_fragments_credentials_pin_or_cookie_in_discovery_urls_or_qr_payload", file="packages/host/src/discovery/discovery.test.ts"),
    ]
}

impl.Bind(ref.invariant("qr_loopback_only")) {
    verified_by = [
        impl.symbol("host_http_access_control::exposes_loopback_only_get_api_discovery_without_embedding_pin_or_cookie_in_qr_urls_r0011_1_r0011_2", file="packages/host/src/http/app.test.ts"),
    ]
}

impl.Bind(ref.invariant("embedded_assets_contained")) {
    verified_by = [
        impl.symbol("createdeliveryservice_r0001_3_r0006_3_r0012_3::serves_embedded_compat_and_web_assets_safely_without_disk_paths", file="packages/host/src/delivery/delivery.test.ts"),
    ]
}

impl.Bind(ref.invariant("launchd_agent_plist_safe")) {
    verified_by = [
        impl.symbol("launchd_launchagent_runtime_helpers::escapes_xml_special_characters_and_validates_plist_options", file="packages/host/src/runtime/launchd.test.ts"),
        impl.symbol("launchd_launchagent_runtime_helpers::installs_inspects_status_and_uninstalls_plist_with_mocked_launchctl", file="packages/host/src/runtime/launchd.test.ts"),
        impl.symbol("launchd_launchagent_runtime_helpers::supports_no_load_on_non_macos_and_rejects_loading_on_non_macos", file="packages/host/src/runtime/launchd.test.ts"),
        impl.symbol("launchd_launchagent_runtime_helpers::surfaces_launchctl_bootstrap_failures_cleanly_and_rolls_back_newly_written_plist", file="packages/host/src/runtime/launchd.test.ts"),
    ]
}

impl.Bind(ref.invariant("windows_task_xml_safe")) {
    verified_by = [
        impl.symbol("windows_task_scheduler_runtime_helpers::quotes_windows_arguments_and_builds_hidden_logon_task_scheduler_xml", file="packages/host/src/runtime/windows-task.test.ts"),
        impl.symbol("windows_task_scheduler_runtime_helpers::installs_inspects_status_and_uninstalls_task_xml_with_mocked_schtasks", file="packages/host/src/runtime/windows-task.test.ts"),
        impl.symbol("windows_task_scheduler_runtime_helpers::supports_no_load_on_non_windows_rejects_overlapping_drop_folder_and_rolls_back_on_create_failure", file="packages/host/src/runtime/windows-task.test.ts"),
    ]
}

# Key boundary operations.
ael.Operation(ref.component("host_saves"), "save_slot") {
    title = "Save slot"
    statement = "Validates game ID and slot name then atomically overwrites the slot file with last-writer-wins."
    errors = {
        game_not_found = "Throws SaveGameNotFoundError without writing.",
        invalid_slot = "Throws InvalidSaveSlotError without writing.",
    }
    satisfies = [ref.requirement("host_save_persistence")]
    preserves = [ref.invariant("saves_last_writer_wins_no_delete"), ref.invariant("game_id_storage_paths")]
}

ael.Operation(ref.component("host_delivery"), "inject_compat_scripts") {
    title = "Inject compat scripts"
    statement = "Inserts host config, common patch, and game patches before the first live game script tag."
    satisfies = [ref.requirement("readonly_game_delivery")]
    preserves = [ref.invariant("patch_injection_order")]
}

impl.Bind(ref.component("host_saves").operation("save_slot")) {
    code = [impl.symbol("createSavesService", file="packages/host/src/saves/store.ts")]
    verified_by = [
        impl.symbol("saves_store_r0003_2_r0003_3_r0003_4_r0008_1::saves_loads_and_lists_slots_isolated_by_game_id", file="packages/host/src/saves/store.test.ts"),
        impl.symbol("saves_store_r0003_2_r0003_3_r0003_4_r0008_1::rejects_unknown_game_ids_and_invalid_or_traversal_slot_names", file="packages/host/src/saves/store.test.ts"),
    ]
}

impl.Bind(ref.component("host_delivery").operation("inject_compat_scripts")) {
    code = [impl.symbol("injectCompatScripts", file="packages/host/src/delivery/inject.ts")]
    verified_by = [
        impl.symbol("injectcompatscripts_r0006_3::ignores_commented_out_script_tags_and_preserves_leading_doctype", file="packages/host/src/delivery/inject.test.ts"),
    ]
}

ael.Operation(ref.component("host_discovery"), "build_discovery_urls") {
    title = "Build discovery URLs"
    statement = "Normalizes the local Bonjour hostname and constructs bare root .local and IPv4 URLs without PIN or cookie values."
    satisfies = [ref.requirement("bonjour_qr_discovery")]
    preserves = [ref.invariant("qr_url_no_pin_or_cookie")]
}

impl.Bind(ref.component("host_discovery").operation("build_discovery_urls")) {
    code = [impl.symbol("buildHostDiscoveryUrls", file="packages/host/src/discovery/url.ts")]
    verified_by = [
        impl.symbol("host_discovery_url_builder_and_qr_encoder_r0011_1::normalizes_hostnames_into_valid_local_bonjour_names", file="packages/host/src/discovery/discovery.test.ts"),
        impl.symbol("host_discovery_url_builder_and_qr_encoder_r0011_1::builds_bare_root_bonjour_and_ipv4_urls_for_default_port_80_and_custom_ports", file="packages/host/src/discovery/discovery.test.ts"),
    ]
}
