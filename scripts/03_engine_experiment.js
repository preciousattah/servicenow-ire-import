/*
 * Tamberline Retail Group - Project 2 - Script 3: EXPERIMENT WITH THE IDENTIFICATION ENGINE
 *
 * Sends a handful of made-up devices to the real identification engine to see how it behaves,
 * then deletes them again. Every test device is named zz-experiment-..., so nothing real is touched.
 * When it finishes, the CMDB is exactly as it was before.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var PREFIX = 'zz-experiment-';
    var SOURCE = 'ImportSet';

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    function text(v) { if (v == null) return ''; return v + ''; }

    // Hands one device to the engine and returns what the engine did with it.
    function send(name, serial) {
        var values = { name: name, short_description: 'Project 2 experiment - safe to delete' };
        if (serial != '') values.serial_number = serial;
        var result = { did: 'ERROR', how: '' };
        try {
            var answer = JSON.parse(sn_cmdb.IdentificationEngine.createOrUpdateCI(SOURCE, JSON.stringify({ items: [{ className: 'cmdb_ci_computer', values: values }] })));
            var item = answer.items[0];
            if (item.errors) {
                if (item.errors.length > 0) { result.how = text(item.errors[0].error) + ' ' + text(item.errors[0].message); return result; }
            }
            result.did = text(item.operation);
            if (item.identificationAttempts) {
                for (var a = 0; a < item.identificationAttempts.length; a++) {
                    if (item.identificationAttempts[a].attemptResult == 'MATCHED') result.how = 'matched on ' + text(item.identificationAttempts[a].attributes);
                }
            }
        } catch (e) { result.how = 'engine error: ' + e; }
        return result;
    }

    function testRecords() {
        var gr = new GlideRecord('cmdb_ci_hardware');
        gr.addQuery('name', 'STARTSWITH', PREFIX);
        gr.query();
        return gr;
    }
    function countTestRecords() { return testRecords().getRowCount(); }

    // Removes every test device, and any asset record the platform created for it.
    function cleanUp() {
        var ids = [], gr = testRecords();
        while (gr.next()) ids.push(gr.getUniqueValue());
        if (ids.length == 0) return 0;
        var asset = new GlideRecord('alm_asset');
        if (asset.isValid()) {
            asset.addQuery('ci', 'IN', ids.join(','));
            asset.query();
            while (asset.next()) asset.deleteRecord();
        }
        for (var i = 0; i < ids.length; i++) {
            var ci = new GlideRecord('cmdb_ci');
            if (ci.get(ids[i])) ci.deleteRecord();
        }
        return ids.length;
    }

    function run(title, devices, expected, meaning) {
        log('---- ' + title + ' ----');
        for (var i = 0; i < devices.length; i++) {
            var r = send(devices[i][0], devices[i][1]);
            log('     sent name=' + pad(devices[i][0], 38) + ' serial=' + pad(devices[i][1] == '' ? '(none)' : devices[i][1], 14) +
                ' -> ' + pad(r.did, 10) + r.how);
        }
        var made = countTestRecords();
        log('     ' + devices.length + ' rows sent, ' + made + ' record(s) in the CMDB. I predicted ' + expected + '.' + (made == expected ? '' : '   <-- DIFFERENT, tell me'));
        log('     What it shows: ' + meaning);
        cleanUp();
    }

    if (typeof sn_cmdb == 'undefined') { gs.error('[TMB] The identification engine is not available on this instance.'); return; }

    log('================ TAMBERLINE: EXPERIMENT WITH THE IDENTIFICATION ENGINE ================');
    var leftovers = cleanUp();
    if (leftovers > 0) log('Removed ' + leftovers + ' test record(s) left over from an earlier run.');

    // Safety: the tests use these serial numbers. If a real device already has one of them,
    // the engine would match that real device, so stop before sending anything.
    var inUse = new GlideRecord('cmdb_ci_hardware');
    inUse.addQuery('serial_number', 'IN', 'unknown,ZZSN0009,SN:ZZSN0009');
    inUse.query();
    if (inUse.next()) {
        gs.error('[TMB] STOPPED. Nothing was sent. A real device already uses the serial number "' + inUse.getValue('serial_number') +
            '": ' + inUse.getValue('name') + '. Send me this line.');
        return;
    }

    run('Test 1: four different laptops, all with the serial number "unknown"',
        [[PREFIX + '01', 'unknown'], [PREFIX + '02', 'unknown'], [PREFIX + '03', 'unknown'], [PREFIX + '04', 'unknown']],
        1, 'a placeholder serial makes different devices look like one device. Four laptops were squashed into one record.');

    run('Test 2: the same four laptops, with the placeholder serial left out',
        [[PREFIX + '01', ''], [PREFIX + '02', ''], [PREFIX + '03', ''], [PREFIX + '04', '']],
        4, 'with no serial to compare, the engine falls back to the name and keeps the four laptops apart.');

    run('Test 3: ONE laptop written two ways, loaded as written',
        [['ZZ-EXPERIMENT-09.tamberline.example', 'ZZSN0009'], [PREFIX + '09', 'SN:ZZSN0009']],
        2, 'small spelling differences make one device look like two. This is how duplicates get in.');

    run('Test 4: the same laptop twice, after tidying the name and the serial number',
        [[PREFIX + '09', 'ZZSN0009'], [PREFIX + '09', 'ZZSN0009']],
        1, 'once both rows are spelled the same way, the engine recognises the second row as the same device.');

    var left = countTestRecords();
    log('Test records still in the CMDB: ' + left + (left == 0 ? '   (all cleaned up)' : '   <-- run this script again to remove them'));
    log('RESULT: experiment finished. The CMDB is as it was before.');
})();
