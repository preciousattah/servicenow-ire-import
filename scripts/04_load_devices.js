/*
 * Tamberline Retail Group - Project 2 - Script 4: TIDY THE ROWS AND LOAD THEM THROUGH THE IDENTIFICATION ENGINE
 *
 * For every row still waiting in the staging table this script:
 *   1. tidies the values (one spelling for each name, serial number, type, maker, location...)
 *   2. leaves out values that cannot be trusted (placeholder serials, invalid IP addresses...)
 *   3. hands the device to the identification engine, which decides: new device, or one it already has
 *   4. writes the engine's answer back onto the staging row
 *
 * Older rows go first, so when two rows describe one device the most recently seen row has the last word.
 * It is safe to run again: rows that are already done are skipped. If it stops for time, run it again.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var STAGING = 'u_tmb_asset_import';
    var COMPANY = 'Tamberline Retail Group';
    var SOURCE = 'ImportSet';
    var TIME_BUDGET_SECONDS = 150;
    var RETRY_ERRORS = false;   // set to true to send rows that ended in "error" again
    var COLUMNS = ['asset_tag', 'hostname', 'serial_number', 'manufacturer', 'model', 'asset_type',
        'operating_system', 'os_version', 'ip_address', 'mac_address', 'location', 'department',
        'assigned_to', 'status', 'environment', 'purchase_date', 'cost', 'last_seen'];

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }

    // ---- helpers:start (plain JavaScript, no ServiceNow calls) ----
    function text(v) { if (v == null) return ''; return v + ''; }
    function trim(v) { return text(v).replace(/^\s+/, '').replace(/\s+$/, ''); }
    function lower(v) { return trim(v).toLowerCase(); }
    function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }

    // --- the two matching fields ---
    var PLACEHOLDERS = { 'N/A': 1, 'TBD': 1, 'UNKNOWN': 1, '-': 1 };
    function tidySerial(v) {
        var s = trim(v).replace(/^S\/N\s*/i, '').replace(/^SN:\s*/i, '');
        return trim(s);
    }
    function isPlaceholderSerial(v) {
        var s = tidySerial(v).toUpperCase();
        if (s == '') return true;
        if (has(PLACEHOLDERS, s)) return true;
        return /^0+$/.test(s);
    }
    // Empty means "no usable serial number": the engine will then match on the name.
    function cleanSerial(v) {
        if (isPlaceholderSerial(v)) return '';
        var s = tidySerial(v);
        if (/^vmware-/i.test(s)) return 'VMware-' + s.substring(7).toLowerCase();
        return s.toUpperCase();
    }
    function cleanHost(v) {
        var s = lower(v);
        var dot = s.indexOf('.');
        if (dot > 0) s = s.substring(0, dot);
        return s;
    }

    // --- one thing, one spelling ---
    var TYPES = {
        'laptop': 'Laptop', 'notebook': 'Laptop',
        'desktop': 'Desktop', 'workstation': 'Desktop', 'pc': 'Desktop',
        'pos': 'POS terminal', 'pos terminal': 'POS terminal', 'point of sale': 'POS terminal', 'till': 'POS terminal',
        'handheld': 'Handheld scanner', 'handheld scanner': 'Handheld scanner', 'scanner': 'Handheld scanner', 'mobile computer': 'Handheld scanner',
        'printer': 'Printer', 'label printer': 'Printer',
        'switch': 'Network switch', 'network switch': 'Network switch',
        'wap': 'Wireless access point', 'ap': 'Wireless access point', 'access point': 'Wireless access point', 'wireless access point': 'Wireless access point',
        'firewall': 'Firewall', 'fw': 'Firewall',
        'server': 'Server', 'srv': 'Server', 'virtual server': 'Server'
    };
    function cleanType(v) { var k = lower(v); if (has(TYPES, k)) return TYPES[k]; return ''; }

    // Which CMDB class each type goes into on this instance.
    // There is no POS or handheld class here, so both are stored as computers.
    // ESXi hosts go in the general Server class: the ESX class is matched on a value a spreadsheet does not have.
    function classFor(type, os) {
        if (type == 'Server') {
            var o = lower(os);
            if (o == 'linux') return 'cmdb_ci_linux_server';
            if (o == 'windows') return 'cmdb_ci_win_server';
            return 'cmdb_ci_server';
        }
        if (type == 'Network switch') return 'cmdb_ci_ip_switch';
        if (type == 'Firewall') return 'cmdb_ci_ip_firewall';
        if (type == 'Wireless access point') return 'cmdb_ci_wap_network';
        if (type == 'Printer') return 'cmdb_ci_printer';
        if (type == '') return '';
        return 'cmdb_ci_computer';
    }

    var MAKERS = [['aruba', 'Aruba'], ['hpe', 'HPE'], ['hewlett', 'HP'], ['hp', 'HP'], ['dell', 'Dell'], ['lenovo', 'Lenovo'],
        ['apple', 'Apple'], ['toshiba', 'Toshiba'], ['zebra', 'Zebra'], ['cisco', 'Cisco'], ['ncr', 'NCR'],
        ['vmware', 'VMware'], ['brother', 'Brother'], ['fortinet', 'Fortinet']];
    function cleanMaker(v) {
        var s = lower(v);
        for (var i = 0; i < MAKERS.length; i++) { if (s.indexOf(MAKERS[i][0]) > -1) return MAKERS[i][1]; }
        return '';
    }

    var DEPARTMENTS = {
        'retail operations': 'Retail Operations', 'retail ops': 'Retail Operations', 'stores': 'Retail Operations',
        'information technology': 'Information Technology', 'info tech': 'Information Technology', 'it': 'Information Technology', 'i.t.': 'Information Technology',
        'supply chain': 'Supply Chain', 'logistics': 'Supply Chain', 'supply chain & logistics': 'Supply Chain',
        'human resources': 'Human Resources', 'hr': 'Human Resources', 'people team': 'Human Resources',
        'customer service': 'Customer Service', 'customer services': 'Customer Service', 'cs': 'Customer Service',
        'finance': 'Finance', 'fin': 'Finance', 'finance & accounting': 'Finance',
        'marketing': 'Marketing', 'mktg': 'Marketing',
        'e-commerce': 'E-commerce', 'ecommerce': 'E-commerce', 'online': 'E-commerce'
    };
    function cleanDepartment(v) { var k = lower(v); if (has(DEPARTMENTS, k)) return DEPARTMENTS[k]; return ''; }

    // 1 = Installed, 6 = In Stock, 7 = Retired (the standard Install status values)
    var STATUSES = {
        'in use': '1', 'active': '1', 'deployed': '1',
        'in stock': '6', 'stock': '6', 'spare': '6', 'in storage': '6',
        'retired': '7', 'disposed': '7', 'decommissioned': '7'
    };
    function cleanStatus(v) { var k = lower(v); if (has(STATUSES, k)) return STATUSES[k]; return ''; }

    var CITIES = ['Manchester', 'Leeds', 'Birmingham', 'Liverpool', 'Sheffield', 'Bristol', 'Newcastle', 'Nottingham',
        'Glasgow', 'Edinburgh', 'Cardiff', 'London'];
    // Returns one of the 15 real location names, or '' when the value is not recognised.
    function cleanLocation(v) {
        var s = lower(v), i;
        if (s == '') return '';
        if (s.indexOf('hq') > -1) return 'Tamberline HQ - Manchester';
        if (s == 'head office') return 'Tamberline HQ - Manchester';
        if (s.indexOf('data cent') > -1) return 'Tamberline Data Centre - Leeds';
        if (s == 'leeds dc') return 'Tamberline Data Centre - Leeds';
        if (s == 'lds-dc1') return 'Tamberline Data Centre - Leeds';
        if (s.indexOf('distribution') > -1) return 'Tamberline Distribution Centre - Birmingham';
        if (s == 'birmingham dc') return 'Tamberline Distribution Centre - Birmingham';
        if (s == 'bhm-dist') return 'Tamberline Distribution Centre - Birmingham';
        for (i = 0; i < CITIES.length; i++) {
            var city = CITIES[i].toLowerCase();
            if (s == 'str-' + city.substring(0, 3)) return 'Tamberline Store - ' + CITIES[i];
            if (s.indexOf(city) > -1) return 'Tamberline Store - ' + CITIES[i];
        }
        return '';
    }

    // --- values with a fixed format ---
    function cleanIp(v) {
        var s = lower(v);
        if (s == '0.0.0.0') return '';
        var parts = s.split('.');
        if (parts.length != 4) return '';
        for (var i = 0; i < 4; i++) {
            if (!/^\d{1,3}$/.test(parts[i])) return '';
            if (parseInt(parts[i], 10) > 255) return '';
        }
        return s;
    }
    function cleanMac(v) {
        var hex = text(v).replace(/[^0-9a-fA-F]/g, '').toUpperCase();
        if (hex.length != 12) return '';
        var out = [];
        for (var i = 0; i < 12; i += 2) out.push(hex.substring(i, i + 2));
        return out.join(':');
    }
    function cleanCost(v) {
        var s = trim(v).replace(/gbp/i, '').replace(/,/g, '').replace(/\s/g, '');
        if (/^\d+(\.\d+)?$/.test(s)) return s;
        return '';
    }
    var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    function two(n) { n = n + ''; if (n.length < 2) return '0' + n; return n; }
    function makeDate(y, m, d) {
        if (m < 1) return ''; if (m > 12) return ''; if (d < 1) return ''; if (d > 31) return '';
        return y + '-' + two(m) + '-' + two(d);
    }
    // Any of the four ways dates are written in the file -> 2024-03-22. '' when it cannot be read.
    function cleanDate(v) {
        var s = trim(v), m;
        m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        if (m) return makeDate(m[1], parseInt(m[2], 10), parseInt(m[3], 10));
        m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
        if (m) return makeDate(m[3], parseInt(m[2], 10), parseInt(m[1], 10));
        m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
        if (m) return makeDate(m[3], parseInt(m[1], 10), parseInt(m[2], 10));
        m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(s);
        if (m) {
            var mon = m[2].toLowerCase();
            if (has(MONTHS, mon)) return makeDate(m[3], MONTHS[mon], parseInt(m[1], 10));
        }
        return '';
    }

    // Turns one raw row into a tidy device. "left" lists what was left out, and why.
    function tidyRow(row, thisYear) {
        var d = { left: [] };
        d.name = cleanHost(row.hostname);
        d.serial = cleanSerial(row.serial_number);
        if (d.serial == '') d.left.push('no usable serial number');
        d.type = cleanType(row.asset_type);
        d.className = classFor(d.type, row.operating_system);
        d.tag = trim(row.asset_tag).toUpperCase();
        d.maker = cleanMaker(row.manufacturer);
        if (d.maker == '') d.left.push('maker not recognised');
        d.model = trim(row.model);
        d.os = trim(row.operating_system);
        d.osVersion = trim(row.os_version);
        d.ip = cleanIp(row.ip_address);
        if (d.ip == '') {
            var rawIp = lower(row.ip_address);
            if (rawIp != '') { if (rawIp != 'dhcp') d.left.push('invalid IP address'); }
        }
        d.mac = cleanMac(row.mac_address);
        d.location = cleanLocation(row.location);
        if (d.location == '') d.left.push('location not recognised');
        d.department = cleanDepartment(row.department);
        if (d.department == '') d.left.push('department not recognised');
        d.status = cleanStatus(row.status);
        d.cost = cleanCost(row.cost);
        d.purchased = cleanDate(row.purchase_date);
        if (d.purchased != '') {
            if (parseInt(d.purchased.substring(0, 4), 10) > thisYear) { d.purchased = ''; d.left.push('purchase date in the future'); }
        }
        d.lastSeen = cleanDate(row.last_seen);
        return d;
    }

    // Finds asset tags that sit on more than one device, so they can be left out.
    // Two rows are the same device when they share a tidy serial number or a tidy hostname.
    function sharedTags(rows) {
        var parent = [], bySerial = {}, byHost = {}, i, key;
        function find(x) { while (parent[x] != x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
        function join(a, b) { a = find(a); b = find(b); if (a != b) parent[b] = a; }
        for (i = 0; i < rows.length; i++) {
            parent[i] = i;
            var s = cleanSerial(rows[i].serial_number).toUpperCase(), h = cleanHost(rows[i].hostname);
            if (s != '') { key = '_' + s; if (has(bySerial, key)) join(bySerial[key], i); else bySerial[key] = i; }
            if (h != '') { key = '_' + h; if (has(byHost, key)) join(byHost[key], i); else byHost[key] = i; }
        }
        var owners = {}, shared = {};
        for (i = 0; i < rows.length; i++) {
            var tag = trim(rows[i].asset_tag).toUpperCase();
            if (tag != '') {
                var root = find(i);
                if (!has(owners, tag)) owners[tag] = root;
                else if (owners[tag] != root) shared[tag] = 1;
            }
        }
        return shared;
    }
    // ---- helpers:end ----

    // ---------------------------------------------------------------- setup
    var haveEngine = false;
    if (typeof sn_cmdb != 'undefined') { if (typeof sn_cmdb.IdentificationEngine != 'undefined') haveEngine = true; }
    if (!haveEngine) { gs.error('[TMB] The identification engine is not available on this instance.'); return; }

    var company = new GlideRecord('core_company');
    if (!company.get('name', COMPANY)) { gs.error('[TMB] Company not found - Project 1 must be in place first.'); return; }
    var companyId = company.getUniqueValue();

    var probe = new GlideRecord(STAGING);
    if (!probe.isValid()) { gs.error('[TMB] Staging table ' + STAGING + ' does not exist. Do guide Step 3 first.'); return; }
    var sets = new GlideRecord('sys_import_set');
    sets.addQuery('table_name', STAGING);
    sets.orderByDesc('sys_created_on');
    sets.query();
    if (!sets.next()) { gs.error('[TMB] Nothing has been loaded into ' + STAGING + ' yet.'); return; }
    var setId = sets.getUniqueValue();

    var started = new Date().getTime();
    var thisYear = new GlideDateTime().getYearUTC();

    // ---------------------------------------------------------------- read the staging rows
    var rows = [], c;
    var gr = new GlideRecord(STAGING);
    gr.addQuery('sys_import_set', setId);
    gr.orderBy('sys_import_row');
    gr.query();
    while (gr.next()) {
        var row = { sysId: gr.getUniqueValue(), state: text(gr.getValue('sys_import_state')) };
        for (c = 0; c < COLUMNS.length; c++) row[COLUMNS[c]] = gr.getValue('u_' + COLUMNS[c]);
        rows.push(row);
    }
    var shared = sharedTags(rows);

    // A row is still waiting until this script has written an outcome on it.
    var DONE = { inserted: 1, updated: 1, ignored: 1, error: 1 };
    function isWaiting(state) {
        if (!has(DONE, state)) return true;
        if (state == 'error') return RETRY_ERRORS;
        return false;
    }

    var pending = [], i;
    for (i = 0; i < rows.length; i++) {
        if (isWaiting(rows[i].state)) {
            rows[i].device = tidyRow(rows[i], thisYear);
            rows[i].order = i;
            pending.push(rows[i]);
        }
    }
    log('================ TAMBERLINE DEVICE LOAD ================');
    log('Import set ' + sets.getDisplayValue('number') + ': ' + rows.length + ' rows, ' + pending.length + ' still waiting.');
    if (pending.length == 0) { log('RESULT: nothing to do. Every row has already been handled. Run script 05 to check the result.'); return; }

    // Oldest first, so the most recently seen row for a device is applied last.
    pending.sort(function (a, b) {
        var x = a.device.lastSeen, y = b.device.lastSeen;
        if (x < y) return -1;
        if (x > y) return 1;
        return a.order - b.order;
    });

    // ---------------------------------------------------------------- safety check
    // Stop if a device that is NOT Tamberline's already uses one of our names or serial numbers:
    // the engine would match it and overwrite somebody else's record.
    function clashes(field, wanted) {
        var found = [], chunk = [], n;
        function ask() {
            if (chunk.length == 0) return;
            var other = new GlideRecord('cmdb_ci_hardware');
            other.addQuery(field, 'IN', chunk.join(','));
            other.addQuery('company', '!=', companyId);
            other.query();
            while (other.next()) found.push(other.getValue(field) + ' (' + other.getValue('sys_class_name') + ')');
            chunk = [];
        }
        for (n = 0; n < wanted.length; n++) {
            if (wanted[n].indexOf(',') == -1) chunk.push(wanted[n]);
            if (chunk.length == 100) ask();
        }
        ask();
        return found;
    }
    var names = [], serials = [];
    for (i = 0; i < pending.length; i++) {
        if (pending[i].device.name != '') names.push(pending[i].device.name);
        if (pending[i].device.serial != '') serials.push(pending[i].device.serial);
    }
    var clash = clashes('name', names).concat(clashes('serial_number', serials));
    if (clash.length > 0) {
        gs.error('[TMB] STOPPED. Nothing was loaded. ' + clash.length + ' device(s) that do not belong to Tamberline already use a name ' +
            'or serial number from the file: ' + clash.slice(0, 10).join('; '));
        return;
    }

    // ---------------------------------------------------------------- reference records
    function idByName(table, name) {
        var ref = new GlideRecord(table);
        if (ref.get('name', name)) return ref.getUniqueValue();
        return '';
    }
    var locationIds = {}, departmentIds = {}, makerIds = {}, makersCreated = [], fieldCache = {};
    var MAKER_NAMES = {
        'Dell': ['Dell Inc.', 'Dell'], 'Lenovo': ['Lenovo'], 'HP': ['HP', 'Hewlett-Packard', 'HP Inc.'], 'Apple': ['Apple', 'Apple Inc.'],
        'Toshiba': ['Toshiba'], 'Zebra': ['Zebra Technologies', 'Zebra'], 'Cisco': ['Cisco', 'Cisco Systems', 'Cisco Systems, Inc.'],
        'NCR': ['NCR'], 'Aruba': ['Aruba Networks', 'Aruba'], 'VMware': ['VMware', 'VMware, Inc.'], 'Brother': ['Brother'],
        'Fortinet': ['Fortinet'], 'HPE': ['Hewlett Packard Enterprise', 'HPE']
    };
    function locationId(name) {
        if (!has(locationIds, name)) locationIds[name] = idByName('cmn_location', name);
        return locationIds[name];
    }
    function departmentId(name) {
        if (!has(departmentIds, name)) departmentIds[name] = idByName('cmn_department', name);
        return departmentIds[name];
    }
    // Uses the maker's existing company record when there is one; otherwise creates it.
    function makerId(maker) {
        if (has(makerIds, maker)) return makerIds[maker];
        var id = '', tries = MAKER_NAMES[maker], t;
        for (t = 0; t < tries.length; t++) { if (id == '') id = idByName('core_company', tries[t]); }
        if (id == '') {
            var mk = new GlideRecord('core_company');
            mk.initialize();
            mk.setValue('name', maker);
            mk.setValue('manufacturer', true);
            id = mk.insert() + '';
            makersCreated.push(maker);
        }
        makerIds[maker] = id;
        return id;
    }
    // Only send a field when the class really has it.
    function hasField(className, field) {
        var key = className + '.' + field;
        if (!has(fieldCache, key)) { var p = new GlideRecord(className); fieldCache[key] = p.isValidField(field); }
        return fieldCache[key];
    }
    function put(values, className, field, value) {
        if (value == '') return;
        if (hasField(className, field)) values[field] = value;
    }

    // ---------------------------------------------------------------- load
    var count = { inserted: 0, updated: 0, unchanged: 0, error: 0, done: 0 };
    var matchedOn = {}, leftOut = {}, sharedTagRows = 0, stoppedForTime = false;

    function note(map, key) { map[key] = (has(map, key) ? map[key] : 0) + 1; }

    function finish(rowId, state, targetId, targetTable, comment) {
        var stage = new GlideRecord(STAGING);
        if (!stage.get(rowId)) return;
        stage.setValue('sys_import_state', state);
        if (stage.isValidField('sys_import_state_comment')) stage.setValue('sys_import_state_comment', comment);
        if (targetId != '') {
            if (stage.isValidField('sys_target_table')) stage.setValue('sys_target_table', targetTable);
            if (stage.isValidField('sys_target_sys_id')) stage.setValue('sys_target_sys_id', targetId);
        }
        stage.setWorkflow(false);
        stage.update();
    }

    for (i = 0; i < pending.length; i++) {
        if ((new Date().getTime() - started) / 1000 > TIME_BUDGET_SECONDS) { stoppedForTime = true; break; }
        var d = pending[i].device, k;
        count.done++;

        if (d.className == '') { count.error++; finish(pending[i].sysId, 'error', '', '', 'asset type not recognised: ' + text(pending[i].asset_type)); }
        else if (d.name == '') { count.error++; finish(pending[i].sysId, 'error', '', '', 'no hostname'); }
        else {
            var cls = d.className;
            var values = { name: d.name, company: companyId, short_description: d.type };
            put(values, cls, 'serial_number', d.serial);
            if (d.tag != '') {
                if (has(shared, d.tag)) { sharedTagRows++; d.left.push('asset tag is on two devices'); }
                else put(values, cls, 'asset_tag', d.tag);
            }
            if (d.maker != '') put(values, cls, 'manufacturer', makerId(d.maker));
            put(values, cls, 'model_number', d.model);
            put(values, cls, 'os', d.os);
            put(values, cls, 'os_version', d.osVersion);
            put(values, cls, 'ip_address', d.ip);
            put(values, cls, 'mac_address', d.mac);
            if (d.location != '') put(values, cls, 'location', locationId(d.location));
            if (d.department != '') put(values, cls, 'department', departmentId(d.department));
            put(values, cls, 'install_status', d.status);
            put(values, cls, 'purchase_date', d.purchased);
            if (d.cost != '') { put(values, cls, 'cost', d.cost); put(values, cls, 'cost_cc', 'GBP'); }
            if (d.lastSeen != '') put(values, cls, 'last_discovered', d.lastSeen + ' 00:00:00');
            for (k = 0; k < d.left.length; k++) note(leftOut, d.left[k]);

            var item = null, problem = '';
            try {
                var answer = JSON.parse(sn_cmdb.IdentificationEngine.createOrUpdateCI(SOURCE, JSON.stringify({ items: [{ className: cls, values: values }] })));
                if (answer) { if (answer.items) { if (answer.items.length > 0) item = answer.items[0]; } }
            } catch (e) { problem = 'engine error: ' + e; }
            if (item == null) { if (problem == '') problem = 'the engine gave no answer'; }
            else if (item.errors) {
                if (item.errors.length > 0) problem = text(item.errors[0].error) + ' ' + text(item.errors[0].message);
            }

            if (problem != '') { count.error++; finish(pending[i].sysId, 'error', '', '', problem.substring(0, 250)); }
            else {
                var how = '', a;
                if (item.identificationAttempts) {
                    for (a = 0; a < item.identificationAttempts.length; a++) {
                        if (item.identificationAttempts[a].attemptResult == 'MATCHED') how = text(item.identificationAttempts[a].attributes);
                    }
                }
                var op = text(item.operation);
                var comment = d.left.length > 0 ? ' Left out: ' + d.left.join(', ') + '.' : '';
                if (op == 'INSERT') {
                    count.inserted++;
                    finish(pending[i].sysId, 'inserted', text(item.sysId), cls, 'New device.' + comment);
                } else {
                    if (how == '') how = 'unknown';
                    note(matchedOn, how);
                    if (op == 'UPDATE') {
                        count.updated++;
                        finish(pending[i].sysId, 'updated', text(item.sysId), cls, 'Matched an existing device on ' + how + ' and updated it.' + comment);
                    } else {
                        count.unchanged++;
                        finish(pending[i].sysId, 'ignored', text(item.sysId), cls, 'Matched an existing device on ' + how + '; nothing to change (' + op + ').' + comment);
                    }
                }
            }
        }
    }

    // ---------------------------------------------------------------- report
    log('---- This run ----');
    log(pad('Rows handled', 44) + count.done);
    log(pad('New devices created', 44) + count.inserted);
    log(pad('Matched an existing device, updated it', 44) + count.updated);
    log(pad('Matched an existing device, no change', 44) + count.unchanged);
    log(pad('Rows with an error', 44) + count.error);
    for (k in matchedOn) log(pad('     matched on ' + k + ' ', 44) + matchedOn[k]);
    log('---- Values left out on purpose (rows) ----');
    for (k in leftOut) log(pad('     ' + k, 44) + leftOut[k]);
    if (makersCreated.length > 0) log('Maker records created: ' + makersCreated.join(', '));

    log('---- All rows of this import set so far ----');
    var total = new GlideAggregate(STAGING);
    total.addQuery('sys_import_set', setId);
    total.addAggregate('COUNT', 'sys_import_state');
    total.groupBy('sys_import_state');
    total.query();
    var waiting = 0;
    while (total.next()) {
        log(pad('     ' + total.getValue('sys_import_state'), 44) + total.getAggregate('COUNT', 'sys_import_state'));
        if (!has(DONE, text(total.getValue('sys_import_state')))) waiting += parseInt(total.getAggregate('COUNT', 'sys_import_state'), 10);
    }
    if (waiting > 0) log('RESULT: NOT FINISHED. ' + waiting + ' rows are still waiting' + (stoppedForTime ? ' (stopped to stay inside the time limit)' : '') + '. Run this script again.');
    else log('RESULT: FINISHED. Every row has been handled. Now run script 05 to check the result.');
})();
