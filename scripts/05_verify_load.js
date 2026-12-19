/*
 * Tamberline Retail Group - Project 2 - Script 5: CHECK THE LOAD (read-only)
 * Counts what is now in the CMDB and compares it with the known answer for the file.
 * These are your "after" numbers. It changes nothing, so run it as often as you like.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var COMPANY = 'Tamberline Retail Group';
    var STAGING = 'u_tmb_asset_import';
    var EXPECT = {
        devices: 930, created: 926, matched: 74, withoutSerial: 58,
        classes: {
            cmdb_ci_computer: 728, cmdb_ci_linux_server: 17, cmdb_ci_win_server: 15, cmdb_ci_server: 8,
            cmdb_ci_ip_switch: 47, cmdb_ci_ip_firewall: 15, cmdb_ci_wap_network: 56, cmdb_ci_printer: 44
        },
        types: {
            'Laptop': 408, 'Desktop': 140, 'POS terminal': 120, 'Handheld scanner': 60, 'Wireless access point': 56,
            'Network switch': 47, 'Printer': 44, 'Server': 40, 'Firewall': 15
        }
    };
    var PLACEHOLDERS = { 'N/A': 1, 'TBD': 1, 'UNKNOWN': 1, '-': 1, '0000000': 1 };
    var P1_SERVERS = ['tmb-web-p01', 'tmb-web-p02', 'tmb-app-p01', 'tmb-db-p01'];
    var problems = 0;

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    function text(v) { if (v == null) return ''; return v + ''; }
    function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }
    function note(map, key) { map[key] = (has(map, key) ? map[key] : 0) + 1; }
    function line(label, actual, expected) {
        var ok = (actual + '') == (expected + '');
        if (!ok) problems++;
        log((ok ? 'OK    ' : 'CHECK ') + pad(label, 52) + pad(actual, 8) + '(expect ' + expected + ')');
    }

    var company = new GlideRecord('core_company');
    if (!company.get('name', COMPANY)) { gs.error('[TMB] Company not found.'); return; }
    var companyId = company.getUniqueValue();

    // ---- read every Tamberline hardware record once ----
    var total = 0, classes = {}, types = {}, names = {}, serials = {}, tags = {};
    var noSerial = 0, placeholder = 0, untidyName = 0, noMaker = 0, noLocation = 0, noDepartment = 0, p1Found = 0, p1WithSerial = 0;
    var gr = new GlideRecord('cmdb_ci_hardware');
    gr.addQuery('company', companyId);
    gr.query();
    while (gr.next()) {
        total++;
        var name = text(gr.getValue('name')), serial = text(gr.getValue('serial_number')), tag = text(gr.getValue('asset_tag'));
        note(classes, text(gr.getValue('sys_class_name')));
        note(types, text(gr.getValue('short_description')));
        note(names, name.toLowerCase());
        if (serial == '') noSerial++;
        else {
            note(serials, serial.toUpperCase());
            if (has(PLACEHOLDERS, serial.toUpperCase())) placeholder++;
        }
        if (tag != '') note(tags, tag.toUpperCase());
        if (name != name.toLowerCase()) untidyName++;
        else if (name.indexOf('.') > -1) untidyName++;
        else if (name.indexOf(' ') > -1) untidyName++;
        if (text(gr.getValue('manufacturer')) == '') noMaker++;
        if (text(gr.getValue('location')) == '') noLocation++;
        if (text(gr.getValue('department')) == '') noDepartment++;
        for (var s = 0; s < P1_SERVERS.length; s++) {
            if (name == P1_SERVERS[s]) { p1Found++; if (serial != '') p1WithSerial++; }
        }
    }
    function repeated(map) { var n = 0, k; for (k in map) { if (map[k] > 1) n++; } return n; }

    log('================ TAMBERLINE ASSET LOAD: AFTER ================');
    log('---- 1. Is the count right? ----');
    line('Devices in the CMDB', total, EXPECT.devices);
    var k;
    for (k in EXPECT.classes) line('     class ' + k, has(classes, k) ? classes[k] : 0, EXPECT.classes[k]);
    for (k in classes) { if (!has(EXPECT.classes, k)) line('     class ' + k + ' (not expected)', classes[k], 0); }
    for (k in EXPECT.types) line('     type ' + k, has(types, k) ? types[k] : 0, EXPECT.types[k]);

    log('---- 2. Are there duplicates? ----');
    line('Names used by more than one device', repeated(names), 0);
    line('Serial numbers used by more than one device', repeated(serials), 0);
    line('Asset tags used by more than one device', repeated(tags), 0);
    var tasks = new GlideAggregate('reconcile_duplicate_task');
    var openTasks = 'n/a';
    if (tasks.isValid()) {
        tasks.addQuery('active', true);
        tasks.addAggregate('COUNT');
        tasks.query();
        openTasks = tasks.next() ? tasks.getAggregate('COUNT') : '0';
        line('Open de-duplication tasks', openTasks, 0);
    }

    log('---- 3. Are the values tidy? ----');
    line('Placeholder serial numbers (N/A, TBD...)', placeholder, 0);
    line('Devices with no serial number (matched on name)', noSerial, EXPECT.withoutSerial);
    line('Names not in the agreed spelling', untidyName, 0);
    line('Devices with no maker', noMaker, 0);
    line('Devices with no location', noLocation, 0);
    line('Devices with no department', noDepartment, 0);

    log('---- 4. What happened to each row of the file? ----');
    var states = {}, rowsTotal = 0;
    var sets = new GlideRecord('sys_import_set');
    sets.addQuery('table_name', STAGING);
    sets.orderByDesc('sys_created_on');
    sets.query();
    if (sets.next()) {
        var agg = new GlideAggregate(STAGING);
        agg.addQuery('sys_import_set', sets.getUniqueValue());
        agg.addAggregate('COUNT', 'sys_import_state');
        agg.groupBy('sys_import_state');
        agg.query();
        while (agg.next()) {
            var n = parseInt(agg.getAggregate('COUNT', 'sys_import_state'), 10);
            states[text(agg.getValue('sys_import_state'))] = n;
            rowsTotal += n;
        }
    }
    function state(name) { return has(states, name) ? states[name] : 0; }
    line('Rows in the file', rowsTotal, 1000);
    line('Rows that created a new device', state('inserted'), EXPECT.created);
    line('Rows matched to a device already there', state('updated') + state('ignored'), EXPECT.matched);
    line('Rows with an error', state('error'), 0);
    line('Rows not handled yet', rowsTotal - state('inserted') - state('updated') - state('ignored') - state('error'), 0);

    log('---- 5. Project 1 servers ----');
    line('Storefront servers still there (not duplicated)', p1Found, 4);
    line('Storefront servers that now have a serial number', p1WithSerial, 4);

    var assets = new GlideAggregate('alm_asset');
    if (assets.isValid()) {
        assets.addQuery('ci.company', companyId);
        assets.addAggregate('COUNT');
        assets.query();
        log('Info  asset records the platform created for these devices: ' + (assets.next() ? assets.getAggregate('COUNT') : '0'));
    }

    if (problems == 0) log('RESULT: 1000 rows became ' + total + ' devices. No duplicates, no placeholder serials. The load is clean.');
    else log('RESULT: ' + problems + ' line(s) marked CHECK above. Send me the output.');
})();
