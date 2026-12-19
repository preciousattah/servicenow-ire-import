/*
 * Tamberline Retail Group - Project 2 - Script 99: UNDO THE LOAD
 *
 * Deletes the devices that script 04 CREATED (it knows which ones from the staging rows) and sets
 * every staging row back to "pending", so the load can be run again from the start.
 * It does not delete the four Project 1 servers, the file's rows, or anything from Project 1.
 *
 * DRY_RUN = true only reports what it would do. Change it to false to really delete.
 * If it stops for time, run it again.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var DRY_RUN = true;
    var STAGING = 'u_tmb_asset_import';
    var TIME_BUDGET_SECONDS = 150;

    function log(msg) { gs.info('[TMB] ' + msg); }
    function text(v) { if (v == null) return ''; return v + ''; }

    var probe = new GlideRecord(STAGING);
    if (!probe.isValid()) { gs.error('[TMB] Staging table ' + STAGING + ' does not exist.'); return; }
    var sets = new GlideRecord('sys_import_set');
    sets.addQuery('table_name', STAGING);
    sets.orderByDesc('sys_created_on');
    sets.query();
    if (!sets.next()) { gs.error('[TMB] Nothing has been loaded into ' + STAGING + '.'); return; }
    var setId = sets.getUniqueValue();
    var started = new Date().getTime();

    function resetRow(row) {
        row.setValue('sys_import_state', 'pending');
        if (row.isValidField('sys_import_state_comment')) row.setValue('sys_import_state_comment', '');
        if (row.isValidField('sys_target_sys_id')) row.setValue('sys_target_sys_id', '');
        if (row.isValidField('sys_target_table')) row.setValue('sys_target_table', '');
        row.setWorkflow(false);
        row.update();
    }

    log('================ TAMBERLINE: UNDO THE DEVICE LOAD ================');
    log(DRY_RUN ? 'DRY RUN: nothing will be changed.' : 'LIVE RUN: devices will be deleted.');

    // 1. Rows that created a device: delete that device, then set the row back to pending.
    var created = new GlideRecord(STAGING);
    created.addQuery('sys_import_set', setId);
    created.addQuery('sys_import_state', 'inserted');
    created.query();
    var toDelete = created.getRowCount(), deleted = 0, outOfTime = false;
    log('Devices created by the load: ' + toDelete);
    if (!DRY_RUN) {
        while (created.next()) {
            if ((new Date().getTime() - started) / 1000 > TIME_BUDGET_SECONDS) { outOfTime = true; break; }
            var id = text(created.getValue('sys_target_sys_id'));
            if (id != '') {
                var asset = new GlideRecord('alm_asset');
                if (asset.isValid()) {
                    asset.addQuery('ci', id);
                    asset.query();
                    while (asset.next()) asset.deleteRecord();
                }
                var ci = new GlideRecord('cmdb_ci');
                if (ci.get(id)) ci.deleteRecord();
            }
            resetRow(created);
            deleted++;
        }
        log('Devices deleted in this run: ' + deleted);
    }
    if (outOfTime) { log('RESULT: NOT FINISHED (stopped to stay inside the time limit). Run this script again.'); return; }

    // 2. Every other handled row: just set it back to pending.
    var others = new GlideRecord(STAGING);
    others.addQuery('sys_import_set', setId);
    others.addQuery('sys_import_state', 'IN', 'updated,ignored,error');
    others.query();
    log('Other rows to set back to pending: ' + others.getRowCount());
    if (!DRY_RUN) { while (others.next()) resetRow(others); }

    if (DRY_RUN) log('RESULT: dry run finished. Change DRY_RUN to false and run again to really undo the load.');
    else log('RESULT: undo finished. The four Project 1 servers keep the values the load gave them. Run script 04 to load again.');
})();
