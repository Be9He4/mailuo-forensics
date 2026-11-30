# LovelyCarve 入口对照表

187行按原生注册、独立CLI和本地扩展三种口径登记。静态位置用于查找调用，运行列仅列首批核心真实轨迹。

其他22行的应用路径、协议实测和限制见[逐入口证据](LC-ENTRY-EVIDENCE-0.10.0.md)。

143行补充复核的限定实测、应用替代流程和剩余前提见[剩余入口复核](LC-RESIDUAL-0.10.0.md)。

新增的原生取证样本、会话及错误差分见[自有样本验证](LC-FORENSIC-FIXTURES-0.10.0.md)。

LC-011、LC-090～097 的 E6-C 桌面入口与 Windows 受控验收见[开发状态](../STATUS.md#e6-cwindows-物理磁盘与只读挂载)。下表仍保留首批核心运行轨迹。

27 条独立 CLI 的实测命令、前置条件及终端排除说明见[独立 CLI 核查](LC-NATIVE-CLI-0.10.0.md)。

| ID | 原生符号或处理器 | CLI | 映射 | 应用引用 | 首批核心操作 | 复核状态 |
| --- | --- | --- | --- | --- | --- | --- |
| LC-001 | commands::analysis::bcp::bcp_catalog | bcp tables list | direct | packages/adapters/src/native-bcp.ts:109 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-002 | commands::analysis::bcp::bcp_rows | bcp rows list | direct | packages/adapters/src/native-bcp.ts:174 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-003 | commands::evidence::image::image_load | images open | direct | packages/adapters/src/native-evidence.ts:359 | evidence.addNative | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-004 | commands::evidence::image::image_info | images get | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-005 | commands::evidence::image::image_bad_regions | images bad-regions list | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-006 | commands::evidence::image::image_unload | images close | direct | packages/adapters/src/native-evidence.ts:1203 | searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-007 | commands::evidence::image::image_list | images list | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-008 | commands::evidence::image::image_export_raw | images export | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-009 | commands::evidence::image::raid_auto_detect | raid detect | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-010 | commands::evidence::image::raid_manual_assemble | raid assemble | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-011 | commands::evidence::image::physical_disks_list | disks list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-012 | commands::carving::carve::carve_formats | carve formats list | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-013 | commands::carving::carve::carve_start | carve scans create | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-014 | commands::carving::carve::carve_scan_status | carve scans get | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-015 | commands::carving::carve::carve_scan_pause | carve scans pause | direct | 待定位 | 未列入首批 | 固定CLI仅验证了拒绝路径，成功流程待验收 |
| LC-016 | commands::carving::carve::carve_scan_resume | carve scans resume | direct | 待定位 | 未列入首批 | 固定CLI仅验证了拒绝路径，成功流程待验收 |
| LC-017 | commands::carving::carve::carve_latest_scan | carve scans list | superseded | 待定位 | 未列入首批 | 替代CLI限定场景已实测，语义差异见专项复核 |
| LC-018 | commands::carving::carve_history::carve_scan_list | carve scans list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-019 | commands::carving::carve_history::carve_scan_remove | carve scans delete | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-020 | commands::carving::carve::carve_results_page | carve artifacts list | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-021 | commands::carving::carve::carve_preview | carve artifacts get | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-022 | commands::carving::carve_recovery::carve_recover | carve scans export | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-023 | commands::carving::carve_filesystem::carve_filesystem_results | carve files list | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-024 | commands::filesystem::filesystem::fs_children | files list | superseded | packages/adapters/src/native-evidence.ts:833 | files.list | 替代CLI限定场景已实测，语义差异见专项复核 |
| LC-025 | commands::filesystem::filesystem::fs_children_page | files list | direct | packages/adapters/src/native-evidence.ts:833 | files.list | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-026 | commands::filesystem::filesystem::fs_child_counts | files children count | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-027 | commands::filesystem::filedb::filedb_volumes | indexes volumes list | direct | packages/adapters/src/native-search.ts:153 | searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-028 | commands::filesystem::filedb::filedb_query_files | indexes files list | direct | packages/adapters/src/native-search.ts:365 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-029 | commands::filesystem::filedb::filedb_resolve_meta_addr | indexes files lookup | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-030 | commands::filesystem::filesystem::fs_subtree_empty_dirs | files empty-dirs list | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-031 | commands::filesystem::filesystem_flat::fs_flat_page | files flat list | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-032 | commands::filesystem::filesystem_flat::fs_flat_ext_counts | files extensions count | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-033 | commands::search::global_search::global_search_start | searches create | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-034 | commands::search::global_search::global_search_hits_page | searches hits list | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-035 | commands::search::global_search::global_search_history_list | searches list | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-036 | commands::search::global_search::global_search_history_delete | searches delete | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-037 | commands::search::global_search::global_search_export | searches export | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-038 | commands::timeline::timeline::timeline_status | timeline get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-039 | commands::timeline::timeline::timeline_start | timeline build | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-040 | commands::timeline::timeline::timeline_types | timeline types list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-041 | commands::timeline::timeline::timeline_count | timeline buckets list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-042 | commands::timeline::timeline::timeline_datas | timeline events list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-043 | commands::timeline::timeline::timeline_range | timeline range get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-044 | commands::timeline::timeline::timeline_export | timeline events export | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-045 | commands::filesystem::filesystem::fs_node_locate | files ancestors list | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-046 | commands::filesystem::filesystem_source::fs_source_locate | files lookup | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-047 | commands::filesystem::filesystem_docker::fs_docker_prepare | files docker get、files docker build | multi-command | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-048 | commands::preview::filesystem_preview::fs_read | files read | superseded | packages/adapters/src/native-evidence.ts:1063 | files.preview、searches.locate | 替代CLI限定场景已实测，语义差异见专项复核 |
| LC-049 | commands::preview::filesystem_preview::fs_read_range | files read | superseded | packages/adapters/src/native-evidence.ts:1063 | files.preview、searches.locate | 替代CLI限定场景已实测，语义差异见专项复核 |
| LC-050 | commands::preview::filesystem_preview::fs_read_large | files read | superseded | packages/adapters/src/native-evidence.ts:1063 | files.preview、searches.locate | 替代CLI限定场景已实测，语义差异见专项复核 |
| LC-051 | commands::preview::filesystem_preview::fs_media_temp | files media create | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-052 | commands::preview::filesystem_preview::fs_media_release | files media release | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-053 | commands::preview::filesystem_preview::fs_preview | files read | superseded | packages/adapters/src/native-evidence.ts:1063 | files.preview、searches.locate | 替代CLI限定场景已实测，语义差异见专项复核 |
| LC-054 | commands::preview::filesystem_preview::fs_preview_text | files text get | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-055 | commands::preview::filesystem_preview::fs_stat | files content get | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-056 | commands::filesystem::filesystem_export::fs_export | files export | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-057 | commands::filesystem::filesystem_export::fs_export_dir | files directories export | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-058 | commands::filesystem::filesystem_export::fs_timeline_export | files timeline export | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-059 | commands::filesystem::filesystem_streams::fs_streams | files streams list | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-060 | commands::filesystem::filesystem_streams::fs_stream_preview | files streams get | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-061 | commands::filesystem::filesystem_streams::fs_stream_export | files streams export | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-062 | commands::filesystem::filesystem_streams::fs_dir_stats | files stats get | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-063 | commands::filesystem::filesystem_analysis::fs_digest | files hash | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-064 | commands::filesystem::filesystem_analysis::fs_identify_type | files identify | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-065 | commands::filesystem::digests::fs_digest_load | images digests list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-066 | commands::filesystem::digests::fs_digest_load_nodes | images digests get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-067 | commands::filesystem::digests::fs_digest_persist | images digests edit | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-068 | commands::filesystem::ftypes::fs_ftype_load | images file-types list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-069 | commands::filesystem::ftypes::fs_ftype_load_nodes | images file-types get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-070 | commands::filesystem::ftypes::fs_ftype_persist | images file-types edit | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-071 | commands::casework::tags::fs_tags_load | images tags list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-072 | commands::casework::tags::fs_tags_load_nodes | images tags get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-073 | commands::casework::tags::fs_tags_apply_changes | images tags edit | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-074 | commands::casework::tags::fs_tags_save | images tags update | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-075 | commands::filesystem::filesystem_journal::fs_usn_journal | files usn-journal records list | superseded | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-076 | commands::filesystem::filesystem_journal::fs_usn_journal_page | files usn-journal records list | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-077 | commands::filesystem::filesystem_journal::fs_ext4_journal | files ext4-journal get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-078 | commands::filesystem::filesystem_journal::fs_ext4_journal_blocks_page | files ext4-journal blocks list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-079 | commands::preview::filesystem_native_preview::fs_sqlite_preview | files sqlite get | direct | packages/adapters/src/native-evidence.ts:1010 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-080 | commands::preview::filesystem_native_preview::fs_sqlite_deleted_records | files sqlite deleted-records list | direct | packages/adapters/src/native-evidence.ts:1012 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-081 | commands::preview::filesystem_native_preview::fs_sqlite_table_rows | files sqlite rows list | direct | packages/adapters/src/native-evidence.ts:1013 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-082 | commands::preview::filesystem_native_preview::fs_realm_preview | files realm get | direct | packages/adapters/src/native-evidence.ts:950 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-083 | commands::preview::filesystem_native_preview::fs_realm_table_rows | files realm rows list | direct | packages/adapters/src/native-evidence.ts:950 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-084 | commands::preview::filesystem_native_preview::fs_binary_preview | files binary get | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-085 | commands::preview::filesystem_native_preview::fs_gguf_preview | files gguf get | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-086 | commands::preview::filesystem_native_preview::fs_zip_preview | files zip get | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-087 | commands::preview::filesystem_native_preview::fs_zip_member_read | files zip members get | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-088 | commands::preview::filesystem_native_preview::fs_csv_preview | files csv get | direct | packages/adapters/src/native-evidence.ts:897 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-089 | commands::preview::filesystem_native_preview::fs_vim_swap_preview | files vim-swap get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-090 | commands::system::mount::fs_mount_readonly | mounts create | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-091 | commands::system::mount::fs_unmount_readonly | mounts delete | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-092 | commands::system::mount::fs_mounts | mounts list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-093 | commands::system::mount::fs_share_mount | mounts share | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-094 | commands::system::mount::fs_unshare_mount | mounts unshare | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-095 | commands::system::mount::fs_suggest_mount_point | mounts points get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-096 | commands::system::mount::fs_available_mount_points | mounts points list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-097 | commands::system::mount::fs_create_mount_dir | mounts points create | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-098 | commands::evidence::bitlocker::bitlocker_status | bitlocker get | direct | packages/adapters/src/native-bitlocker.ts:92 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-099 | commands::evidence::bitlocker::bitlocker_metadata | bitlocker metadata get | direct | packages/adapters/src/native-bitlocker.ts:98 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-100 | commands::evidence::bitlocker::bitlocker_unlock | bitlocker unlock | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-101 | commands::evidence::encrypted_volume::encrypted_volume_unlock | encrypted-volumes unlock | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-102 | commands::evidence::encrypted_volume::filevault_inspect | filevault get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-103 | commands::evidence::ios_backup::ios_backup_unlock | ios-backups unlock | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-104 | commands::evidence::ios_backup::ios_backup_audit | ios-backups audit | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-105 | commands::evidence::shadow_copy::shadow_copy_list | shadow-copies list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-106 | commands::evidence::shadow_copy::shadow_copy_open | shadow-copies open | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-107 | commands::evidence::bitlocker::bitlocker_scan_memory | bitlocker vmks scan | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-108 | commands::evidence::bitlocker::bitlocker_unlock_with_vmk | bitlocker vmks unlock | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-109 | commands::evidence::bitlocker::bitlocker_export_decrypted_image | bitlocker export | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-110 | commands::evidence::hash::image_hash_compute | images hash | direct | 待定位 | 未列入首批 | 固定CLI已作限定实测，完整能力待验收 |
| LC-111 | commands::preview::qrcode::qr_scan | files qr-codes scan | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-112 | commands::preview::ocr::ocr_scan | files ocr scan | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-113 | commands::analysis::os_detect::os_detect | images os detect | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-114 | commands::analysis::autodetect::autodetect_evidence | images platform detect | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-115 | commands::extensions::plugin::plugin_list | plugins list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-116 | commands::extensions::plugin::plugin_restart | plugins restart | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-117 | commands::extensions::plugin::plugin_install | plugins create | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-118 | commands::extensions::plugin::plugin_uninstall | plugins delete | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-119 | commands::analysis::analysis_results::analysis_result_tree | analysis tree get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-120 | commands::analysis::analysis_results::analysis_records_page | analysis records list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-121 | commands::analysis::analysis_results::analysis_record_detail | analysis records get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-122 | commands::analysis::analysis_results::analysis_run_get | analysis runs get | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-123 | commands::extensions::task_scheduler::sched_task_functions | plugins functions list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-124 | commands::extensions::task_scheduler::sched_systems_list | plugins systems list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-125 | commands::extensions::task_scheduler::sched_task_create | plugins tasks create | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-126 | commands::extensions::task_scheduler::sched_task_cancel | plugins tasks cancel | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-127 | commands::extensions::task_scheduler::sched_task_start | plugins tasks start | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-128 | commands::extensions::task_scheduler::sched_task_restart | plugins tasks restart | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-129 | commands::extensions::task_scheduler::sched_task_remove | plugins tasks delete | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-130 | commands::extensions::task_scheduler::sched_evidence_post_actions_set | plugins post-actions update | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-131 | commands::analysis::win_drive_letters::win_drive_letters | images drive-letters list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-132 | commands::system::system::task_cancel | tasks cancel | direct | packages/adapters/src/native-bitlocker.ts:189、packages/adapters/src/native-evidence.ts:1439、packages/adapters/src/native-evidence.ts:1605、packages/adapters/src/native-ios.ts:65、packages/adapters/src/native-search.ts:104 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-133 | commands::system::system::task_status | tasks get | direct | packages/adapters/src/native-bitlocker.ts:199、packages/adapters/src/native-evidence.ts:1442、packages/adapters/src/native-evidence.ts:1610、packages/adapters/src/native-ios.ts:89、packages/adapters/src/native-search.ts:114 | evidence.hash、files.export、files.hash、searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-134 | commands::system::system::task_list | tasks list | direct | packages/adapters/src/native-bitlocker.ts:133、packages/adapters/src/native-evidence.ts:222、packages/adapters/src/native-search.ts:163 | searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-135 | commands::system::system::module_summary | system modules list | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-136 | commands::system::system::system_path_info | system paths get | direct | 待定位 | 未列入首批 | 自有样本限定CLI差分通过，完整契约待验收 |
| LC-137 | commands::system::system::reveal_path | system paths reveal | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-138 | commands::casework::case::case_create | cases create | direct | packages/adapters/src/native-search.ts:82 | searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-139 | commands::casework::case::case_open | cases open | direct | packages/adapters/src/native-search.ts:82、packages/adapters/src/native-search.ts:264 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-140 | commands::casework::case::case_close | cases close | direct | packages/adapters/src/native-evidence.ts:251 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-141 | commands::casework::case::case_active | cases get | direct | packages/adapters/src/native-evidence.ts:166 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-142 | commands::casework::case::case_list | cases list | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-143 | commands::casework::case::case_remove | cases delete | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-144 | commands::casework::case::case_lock | cases lock | direct | packages/adapters/src/native-evidence.ts:230 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-145 | commands::casework::case::case_unlock | cases unlock | direct | packages/adapters/src/native-evidence.ts:230 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-146 | commands::casework::case::case_rename | cases edit | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-147 | commands::casework::case::case_option_query | cases options list | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-148 | commands::casework::case::case_option_save | cases options edit | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-149 | commands::casework::case::case_evidence_list | cases evidence list | direct | 待定位 | 未列入首批 | 已有应用替代流程，原入口契约待完整对照 |
| LC-150 | commands::casework::case::case_evidence_remove | cases evidence delete | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-151 | commands::casework::case_snapshot::snapshot_build | indexes create | direct | packages/adapters/src/native-search.ts:186 | searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-152 | commands::casework::case_snapshot::snapshot_list | indexes list | direct | packages/adapters/src/native-bitlocker.ts:118、packages/adapters/src/native-search.ts:174、packages/adapters/src/native-search.ts:196、packages/adapters/src/native-search.ts:339 | searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-153 | commands::casework::case_snapshot::snapshot_drop | indexes delete | direct | 待定位 | 未列入首批 | 已核对入口和验证前提，待实际验证 |
| LC-NATIVE-001 | schema | schema | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-002 | complete | complete | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-003 | tools | tools | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-004 | session | session | native-cli | packages/adapters/src/lovelycarve.ts:59 | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-005 | shell | shell | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-006 | cli-search | cli search | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-007 | docs-search | docs search | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-008 | docs-list | docs list | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-009 | docs-get | docs get | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-010 | sessions-open | sessions open | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-011 | sessions-attach | sessions attach | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-012 | sessions-get | sessions get | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-013 | sessions-list | sessions list | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-014 | sessions-close | sessions close | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-015 | sessions-serve | sessions serve | native-cli | 独立CLI | 未列入首批 | Linux 间接实测（见独立 CLI 核查） |
| LC-NATIVE-016 | context-use | context use | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-017 | context-get | context get | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-018 | context-set | context set | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-019 | timezones-get | timezones get | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-020 | timezones-set | timezones set | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-021 | files-tree-list | files tree list | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-022 | files-get | files get | native-cli | packages/adapters/src/native-evidence.ts:726、packages/adapters/src/native-evidence.ts:1301 | searches.locate | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-023 | files-read | files read | native-cli | packages/adapters/src/native-evidence.ts:1063 | files.preview、searches.locate | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-024 | files-search | files search | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-025 | files-strings | files strings list | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-026 | system-get | system get | native-cli | packages/adapters/src/lovelycarve.ts:35、packages/adapters/src/lovelycarve.ts:43、packages/adapters/src/native-evidence.ts:353 | evidence.addNative | Linux 限定实测通过（见独立 CLI 核查） |
| LC-NATIVE-027 | tasks-wait | tasks wait | native-cli | 独立CLI | 未列入首批 | Linux 限定实测通过（见独立 CLI 核查） |
| LC-EXT-001 | files-job | files jobs create | local-extension | packages/adapters/src/native-evidence.ts:1584 | files.export、files.hash | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-EXT-002 | ios-unlock-job | ios-backups jobs create | local-extension | packages/adapters/src/native-ios.ts:52 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-EXT-003 | search-records | searches records list | local-extension | packages/adapters/src/native-search.ts:253、packages/adapters/src/native-search.ts:297 | searches.locate、searches.page、searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-EXT-004 | checked-source | searches sources open | local-extension | packages/adapters/src/native-evidence.ts:359、packages/adapters/src/native-evidence.ts:1208 | searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-EXT-005 | search-job | searches jobs create | local-extension | packages/adapters/src/native-search.ts:222 | searches.start | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
| LC-EXT-006 | bitlocker-unlock-job | bitlocker jobs create | local-extension | packages/adapters/src/native-bitlocker.ts:176 | 未列入首批 | 已关联限定证据，完整变体待验收 |
| LC-EXT-007 | image-hash-job | images hash-jobs create | local-extension | packages/adapters/src/native-evidence.ts:1409、packages/adapters/src/native-evidence.ts:1446 | evidence.hash | 本轮真实CLI轨迹覆盖的命令已记录，完整变体待验收 |
