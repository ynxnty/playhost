import ael
import ael.impl
import ael.ref

ael.Component("compat_bootstrap") {
    title = "Compat bootstrap"
    statement = "Receives host-determined engine config and applies concern modules in fixed order without detection."
    parent = ref.component("compat")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Reads runtime config types and global key constants"},
        ael.Use(ref.component("compat_nwjs_entry")) {purpose = "Applies NW.js compatibility patch first"},
        ael.Use(ref.component("compat_storage_entry")) {purpose = "Applies storage redirection patch second"},
        ael.Use(ref.component("compat_overlay")) {purpose = "Applies overlay patch third"},
    ]
    preserves = [ref.invariant("compat_fixed_order_no_detect")]
}

ael.Component("compat_storage") {
    title = "Compat storage concern"
    statement = "Redirects MV and MZ save storage calls strictly to the host save API with zero browser fallback."
    parent = ref.component("compat")
    forbids = [
        ael.Forbid(ref.component("compat_nwjs")) {per = [ref.decision("compat_concern_isolation")]},
        ael.Forbid(ref.component("compat_overlay")) {per = [ref.decision("compat_concern_isolation")]},
        ael.Forbid(ref.component("compat_bootstrap")) {per = [ref.decision("compat_concern_isolation")]},
    ]
    preserves = [ref.invariant("no_browser_save_fallback")]
}

ael.Component("compat_storage_entry") {
    title = "Compat storage dispatcher"
    statement = "Dispatches storage patching to the MV or MZ module based on host-supplied engine."
    parent = ref.component("compat_storage")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses CompatRuntimeConfig type"},
        ael.Use(ref.component("compat_storage_mv")) {purpose = "Applies MV sync XHR storage bridge"},
        ael.Use(ref.component("compat_storage_mz")) {purpose = "Applies MZ fetch and localforage bridge"},
    ]
}

ael.Component("compat_storage_api") {
    title = "Compat storage helpers"
    statement = "Provides shared save-slot URL builders, slot conversion, and deferred script-load patching."
    parent = ref.component("compat_storage")
}

ael.Component("compat_storage_mv") {
    title = "MV storage patch"
    statement = "Replaces MV StorageManager methods with synchronous XHR calls to the host save API."
    parent = ref.component("compat_storage")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses CompatRuntimeConfig type"},
        ael.Use(ref.component("compat_storage_api")) {purpose = "Uses slot URL and deferred patch helpers"},
    ]
    forbids = [ael.Forbid(ref.component("compat_storage_mz")) {per = [ref.decision("compat_concern_isolation")]}]
}

ael.Component("compat_storage_mz") {
    title = "MZ storage patch"
    statement = "Replaces MZ StorageManager and localforage methods with fetch calls to the host save API."
    parent = ref.component("compat_storage")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses CompatRuntimeConfig type"},
        ael.Use(ref.component("compat_storage_api")) {purpose = "Uses slot URL and deferred patch helpers"},
    ]
    forbids = [ael.Forbid(ref.component("compat_storage_mv")) {per = [ref.decision("compat_concern_isolation")]}]
}

ael.Component("compat_nwjs") {
    title = "Compat NW.js concern"
    statement = "Provides browser compatibility patches for Node and NW.js globals across MV and MZ games."
    parent = ref.component("compat")
    forbids = [
        ael.Forbid(ref.component("compat_storage")) {per = [ref.decision("compat_concern_isolation")]},
        ael.Forbid(ref.component("compat_overlay")) {per = [ref.decision("compat_concern_isolation")]},
        ael.Forbid(ref.component("compat_bootstrap")) {per = [ref.decision("compat_concern_isolation")]},
    ]
    preserves = [ref.invariant("nwjs_readonly_virtual_fs")]
}

ael.Component("compat_nwjs_shared") {
    title = "Compat NW.js shared helpers"
    statement = "Provides pure-JS POSIX path helpers, read-only HTTP virtual fs, and harmless NW.js/process globals."
    parent = ref.component("compat_nwjs")
    uses = [ael.Use(ref.component("contract")) {purpose = "Uses CompatRuntimeConfig type"}]
}

ael.Component("compat_nwjs_entry") {
    title = "Compat NW.js dispatcher"
    statement = "Dispatches NW.js patching to the MV or MZ module based on host-supplied engine."
    parent = ref.component("compat_nwjs")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses CompatRuntimeConfig type"},
        ael.Use(ref.component("compat_nwjs_shared")) {purpose = "Uses NwjsTargetGlobal type"},
        ael.Use(ref.component("compat_nwjs_mv")) {purpose = "Applies MV NW.js compatibility patch"},
        ael.Use(ref.component("compat_nwjs_mz")) {purpose = "Applies MZ NW.js compatibility patch"},
    ]
}

ael.Component("compat_nwjs_mv") {
    title = "MV NW.js patch"
    statement = "Holds MV-specific Node and NW.js compatibility patches."
    parent = ref.component("compat_nwjs")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses CompatRuntimeConfig type"},
        ael.Use(ref.component("compat_nwjs_shared")) {purpose = "Uses path, virtual fs, and NW.js/process replacements"},
    ]
    forbids = [ael.Forbid(ref.component("compat_nwjs_mz")) {per = [ref.decision("compat_concern_isolation")]}]
}

ael.Component("compat_nwjs_mz") {
    title = "MZ NW.js patch"
    statement = "Holds MZ-specific Node and NW.js compatibility patches."
    parent = ref.component("compat_nwjs")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses CompatRuntimeConfig type"},
        ael.Use(ref.component("compat_nwjs_shared")) {purpose = "Uses path, virtual fs, and NW.js/process replacements"},
    ]
    forbids = [ael.Forbid(ref.component("compat_nwjs_mv")) {per = [ref.decision("compat_concern_isolation")]}]
}

ael.Component("compat_overlay") {
    title = "Compat overlay concern"
    statement = "Holds the browser-only return-to-library overlay isolated from other compat concerns."
    parent = ref.component("compat")
    uses = [ael.Use(ref.component("contract")) {purpose = "Uses CompatRuntimeConfig type"}]
    forbids = [
        ael.Forbid(ref.component("compat_storage")) {per = [ref.decision("compat_concern_isolation")]},
        ael.Forbid(ref.component("compat_nwjs")) {per = [ref.decision("compat_concern_isolation")]},
        ael.Forbid(ref.component("compat_bootstrap")) {per = [ref.decision("compat_concern_isolation")]},
    ]
    preserves = [ref.invariant("overlay_non_intrusive")]
}

impl.Bind(ref.component("compat_bootstrap")) {owns = [impl.glob("packages/compat/src/bootstrap/**")]}
impl.Bind(ref.component("compat_storage_entry")) {owns = [impl.glob("packages/compat/src/storage/index.ts")]}
impl.Bind(ref.component("compat_storage_api")) {owns = [impl.glob("packages/compat/src/storage/api.ts")]}
impl.Bind(ref.component("compat_storage_mv")) {owns = [impl.glob("packages/compat/src/storage/mv.ts")]}
impl.Bind(ref.component("compat_storage_mz")) {owns = [impl.glob("packages/compat/src/storage/mz.ts")]}
impl.Bind(ref.component("compat_nwjs_entry")) {owns = [impl.glob("packages/compat/src/nwjs/index.ts")]}
impl.Bind(ref.component("compat_nwjs_shared")) {
    owns = [
        impl.glob("packages/compat/src/nwjs/posix-path.ts"),
        impl.glob("packages/compat/src/nwjs/vfs.ts"),
        impl.glob("packages/compat/src/nwjs/stubs.ts"),
    ]
}
impl.Bind(ref.component("compat_nwjs_mv")) {owns = [impl.glob("packages/compat/src/nwjs/mv.ts")]}
impl.Bind(ref.component("compat_nwjs_mz")) {owns = [impl.glob("packages/compat/src/nwjs/mz.ts")]}
impl.Bind(ref.component("compat_overlay")) {owns = [impl.glob("packages/compat/src/overlay/**")]}

ael.Invariant("compat_fixed_order_no_detect") {
    title = "Fixed patch order without detection"
    statement = "bootstrapCompat applies nwjs, storage, and overlay in fixed order using only the host-provided engine."
    category = "consistency"
    scope = [ref.component("compat_bootstrap")]
}

ael.Invariant("no_browser_save_fallback") {
    title = "No browser storage save fallback"
    statement = "Patched MV and MZ StorageManager calls fail loudly on host errors without writing to browser storage."
    category = "safety"
    scope = [ref.component("compat_storage"), ref.component("compat_storage_mv"), ref.component("compat_storage_mz")]
}

ael.Invariant("nwjs_readonly_virtual_fs") {
    title = "Read-only virtual fs for NW.js"
    statement = "The virtual fs reads only under /game via HTTP and keeps writes in ephemeral memory with zero host or browser writes."
    category = "safety"
    scope = [
        ref.component("compat_nwjs"),
        ref.component("compat_nwjs_shared"),
        ref.component("compat_nwjs_mv"),
        ref.component("compat_nwjs_mz"),
    ]
}

ael.Invariant("overlay_non_intrusive") {
    title = "Overlay never intercepts game input"
    statement = "The overlay renders inside an isolated Shadow DOM with zero global input listeners and stops propagation only on its own controls."
    category = "safety"
    scope = [ref.component("compat_overlay")]
}

impl.Bind(ref.invariant("compat_fixed_order_no_detect")) {
    verified_by = [
        impl.symbol("bootstrapcompat_r0015_1_r0015_2_r0015_3::applies_nwjs_storage_overlay_in_fixed_order_for_mv_and_mz", file="packages/compat/src/bootstrap/bootstrap.test.ts"),
        impl.symbol("bootstrapcompat_r0015_1_r0015_2_r0015_3::rejects_missing_or_invalid_engine_without_attempting_detection", file="packages/compat/src/bootstrap/bootstrap.test.ts"),
    ]
}

impl.Bind(ref.invariant("no_browser_save_fallback")) {
    verified_by = [
        impl.symbol("compat_storage_mv_bridge::throws_on_save_failure_without_touching_browser_storage", file="packages/compat/src/storage/storage.test.ts"),
        impl.symbol("compat_storage_mv_bridge::ignores_browser_built_in_storagemanager_until_mv_storagemanager_loads", file="packages/compat/src/storage/storage.test.ts"),
        impl.symbol("compat_storage_mz_bridge::redirects_storagemanager_and_localforage_to_fetch_and_rejects_on_failure", file="packages/compat/src/storage/storage.test.ts"),
        impl.symbol("compat_storage_mz_bridge::ignores_browser_built_in_storagemanager_until_mz_storagemanager_loads", file="packages/compat/src/storage/storage.test.ts"),
    ]
}

impl.Bind(ref.invariant("nwjs_readonly_virtual_fs")) {
    verified_by = [
        impl.symbol("compat_nwjs_mv_replacements::provides_process_nw_gui_path_os_and_read_only_http_virtual_fs", file="packages/compat/src/nwjs/nwjs.test.ts"),
        impl.symbol("compat_nwjs_mz_replacements::exposes_nw_process_fs_promises_and_fs_promises_backed_by_fetch", file="packages/compat/src/nwjs/nwjs.test.ts"),
    ]
}

impl.Bind(ref.invariant("overlay_non_intrusive")) {
    verified_by = [
        impl.symbol("compat_overlay::mounts_shadow_dom_overlay_lazily_on_domcontentloaded_without_attaching_any_global_input_listeners", file="packages/compat/src/overlay/overlay.test.ts"),
        impl.symbol("compat_overlay::is_idempotent_across_repeated_applyoverlaypatch_invocations", file="packages/compat/src/overlay/overlay.test.ts"),
        impl.symbol("compat_overlay::isolates_pointer_touch_and_key_events_on_overlay_controls_without_calling_preventdefault", file="packages/compat/src/overlay/overlay.test.ts"),
        impl.symbol("compat_overlay::opens_menu_on_toggle_blurs_on_close_and_navigates_to_library_root_on_return_click", file="packages/compat/src/overlay/overlay.test.ts"),
    ]
}
