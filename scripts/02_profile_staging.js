/*
 * Tamberline Retail Group - Project 2 - Script 2: PROFILE THE STAGING DATA (read-only)
 * Reads the rows you loaded into the staging table and reports how messy they are.
 * These are your "before" numbers. It changes nothing, so run it as often as you like.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 * Run it after you have loaded messy_assets.csv with Load Data (guide Step 3).
 */
(function () {
    var STAGING = 'u_tmb_asset_import';
    var COLUMNS = ['asset_tag', 'hostname', 'serial_number', 'manufacturer', 'model', 'asset_type',
        'operating_system', 'os_version', 'ip_address', 'mac_address', 'location', 'department',
        'assigned_to', 'status', 'environment', 'purchase_date', 'cost', 'last_seen'];

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }

    // ---- helpers:start (plain JavaScript, no ServiceNow calls) ----
    function text(v) { if (v == null) return ''; return v + ''; }
    function trim(v) { return text(v).replace(/^\s+/, '').replace(/\s+$/, ''); }

    var PLACEHOLDERS = { 'N/A': 1, 'TBD': 1, 'UNKNOWN': 1, '-': 1 };

    // Serial number as one agreed spelling: no spaces around it, upper case, no "S/N" or "SN:" label.
    function tidySerial(v) {
        var s = trim(v).toUpperCase();
        s = s.replace(/^S\/N\s*/, '').replace(/^SN:\s*/, '');
        return trim(s);
    }
    function isPlaceholderSerial(v) {
        var s = tidySerial(v);
        if (s == '') return true;
        if (PLACEHOLDERS.hasOwnProperty(s)) return true;
        return /^0+$/.test(s);
    }
    // The serial to match on. Empty means "do not match on serial for this row".
    function cleanSerial(v) {
        if (isPlaceholderSerial(v)) return '';
        return tidySerial(v);
    }
    // Hostname as one agreed spelling: no spaces around it, lower case, no domain.
    function cleanHost(v) {
        var s = trim(v).toLowerCase();
        var dot = s.indexOf('.');
        if (dot > 0) s = s.substring(0, dot);
        return s;
    }
    // 'ok', 'blank', 'dhcp' or 'invalid'
    function ipKind(v) {
        var s = trim(v).toLowerCase();
        if (s == '') return 'blank';
        if (s == 'dhcp') return 'dhcp';
        if (s == '0.0.0.0') return 'invalid';
        var parts = s.split('.');
        if (parts.length != 4) return 'invalid';
        for (var i = 0; i < 4; i++) {
            if (!/^\d{1,3}$/.test(parts[i])) return 'invalid';
            if (parseInt(parts[i], 10) > 255) return 'invalid';
        }
        return 'ok';
    }
    // Which way a date is written, and its year (0 when it cannot be read).
    function dateInfo(v) {
        var s = trim(v), m;
        if (s == '') return { format: 'blank', year: 0 };
        m = /^(\d{4})-\d{2}-\d{2}$/.exec(s);
        if (m) return { format: '2024-03-22', year: parseInt(m[1], 10) };
        m = /^\d{2}\/\d{2}\/(\d{4})$/.exec(s);
        if (m) return { format: '22/03/2024', year: parseInt(m[1], 10) };
        m = /^\d{2}-\d{2}-(\d{4})$/.exec(s);
        if (m) return { format: '03-22-2024', year: parseInt(m[1], 10) };
        m = /^\d{1,2} [A-Za-z]{3} (\d{4})$/.exec(s);
        if (m) return { format: '22 Mar 2024', year: parseInt(m[1], 10) };
        return { format: 'other', year: 0 };
    }

    // Takes the rows as plain objects and returns every number the report prints.
    function profile(rows, thisYear) {
        var out = { rows: rows.length };
        var i, r, key;

        // Groups of rows that describe the same device: same clean serial, or same clean hostname.
        var parent = [];
        function find(x) { while (parent[x] != x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
        function join(a, b) { a = find(a); b = find(b); if (a != b) parent[b] = a; }
        var bySerial = {}, byHost = {};

        var rawHosts = {}, rawSerials = {}, cleanHosts = {}, cleanSerials = {};
        var spell = { manufacturer: {}, location: {}, asset_type: {}, department: {}, status: {} };
        var longest = { serial_number: 0, location: 0 };
        var dateFormats = {};
        out.placeholderSerial = 0; out.labelledSerial = 0; out.lowerSerial = 0;
        out.paddedHost = 0; out.domainHost = 0;
        out.tagMissing = 0;
        out.ipInvalid = 0; out.ipDhcp = 0; out.ipBlank = 0;
        out.futurePurchase = 0;

        for (i = 0; i < rows.length; i++) {
            r = rows[i];
            parent[i] = i;

            var rawSerial = text(r.serial_number), rawHost = text(r.hostname);
            var cs = cleanSerial(rawSerial), ch = cleanHost(rawHost);
            rawSerials['_' + rawSerial] = 1;
            rawHosts['_' + rawHost] = 1;
            if (cs != '') cleanSerials['_' + cs] = 1;
            cleanHosts['_' + ch] = 1;

            if (isPlaceholderSerial(rawSerial)) out.placeholderSerial++;
            else {
                if (/^\s*(S\/N|SN:)/i.test(rawSerial)) out.labelledSerial++;
                if (/^VMware-/.test(trim(rawSerial)) == false) {
                    if (/[a-z]/.test(rawSerial)) out.lowerSerial++;
                }
            }
            if (rawHost != trim(rawHost)) out.paddedHost++;
            if (trim(rawHost).indexOf('.') > 0) out.domainHost++;

            if (cs != '') {
                key = '_' + cs;
                if (bySerial.hasOwnProperty(key)) join(bySerial[key], i); else bySerial[key] = i;
            }
            if (ch != '') {
                key = '_' + ch;
                if (byHost.hasOwnProperty(key)) join(byHost[key], i); else byHost[key] = i;
            }

            for (key in spell) spell[key]['_' + text(r[key])] = 1;
            if (rawSerial.length > longest.serial_number) longest.serial_number = rawSerial.length;
            if (text(r.location).length > longest.location) longest.location = text(r.location).length;

            if (trim(r.asset_tag) == '') out.tagMissing++;

            var ip = ipKind(r.ip_address);
            if (ip == 'invalid') out.ipInvalid++;
            else if (ip == 'dhcp') out.ipDhcp++;
            else if (ip == 'blank') out.ipBlank++;

            var d = dateInfo(r.purchase_date);
            dateFormats[d.format] = (dateFormats[d.format] ? dateFormats[d.format] : 0) + 1;
            if (d.year > thisYear) out.futurePurchase++;
        }

        function size(map) { var n = 0, k; for (k in map) n++; return n; }

        // Count the device groups, and asset tags that sit on more than one device.
        var devices = 0, tagGroups = {};
        for (i = 0; i < rows.length; i++) {
            var root = find(i);
            if (root == i) devices++;
            var tag = trim(rows[i].asset_tag).toUpperCase();
            if (tag != '') {
                if (!tagGroups.hasOwnProperty('_' + tag)) tagGroups['_' + tag] = {};
                tagGroups['_' + tag]['_' + root] = 1;
            }
        }
        out.sharedTags = 0;
        for (key in tagGroups) { if (size(tagGroups[key]) > 1) out.sharedTags++; }

        out.devices = devices;
        out.duplicateRows = rows.length - devices;
        out.rawHosts = size(rawHosts); out.cleanHosts = size(cleanHosts);
        out.rawSerials = size(rawSerials); out.cleanSerials = size(cleanSerials);
        out.spellings = {};
        for (key in spell) out.spellings[key] = size(spell[key]);
        out.longest = longest;
        out.dateFormats = dateFormats;
        return out;
    }
    // ---- helpers:end ----

    var probe = new GlideRecord(STAGING);
    if (!probe.isValid()) {
        gs.error('[TMB] Staging table ' + STAGING + ' does not exist. Load the CSV first (guide Step 3). ' +
            'If you gave the table a different label, change STAGING at the top of this script.');
        return;
    }

    // Use only the newest load, so loading the file twice does not double the numbers.
    var sets = new GlideRecord('sys_import_set');
    sets.addQuery('table_name', STAGING);
    sets.orderByDesc('sys_created_on');
    sets.query();
    var setCount = sets.getRowCount();
    if (!sets.next()) { gs.error('[TMB] ' + STAGING + ' exists but nothing has been loaded into it yet.'); return; }
    var setId = sets.getUniqueValue();

    var missing = [], c;
    for (c = 0; c < COLUMNS.length; c++) {
        if (!probe.isValidField('u_' + COLUMNS[c])) missing.push(COLUMNS[c]);
    }

    var rows = [];
    var gr = new GlideRecord(STAGING);
    gr.addQuery('sys_import_set', setId);
    gr.query();
    while (gr.next()) {
        var row = {};
        for (c = 0; c < COLUMNS.length; c++) {
            row[COLUMNS[c]] = gr.isValidField('u_' + COLUMNS[c]) ? gr.getValue('u_' + COLUMNS[c]) : '';
        }
        rows.push(row);
    }

    var p = profile(rows, new GlideDateTime().getYearUTC());

    log('================ TAMBERLINE ASSET FILE: BEFORE CLEANING ================');
    log('Import set used: ' + sets.getDisplayValue('number') + ' (the newest of ' + setCount + ' load(s) into ' + STAGING + ')');
    if (missing.length > 0) log('WARNING columns missing from the staging table: ' + missing.join(', '));
    log(pad('Rows loaded', 46) + p.rows + '   (the file has 1000)');
    log(pad('Longest serial number / location', 46) + p.longest.serial_number + ' / ' + p.longest.location +
        '   (the file has 54 / 43; lower means values were cut short)');
    log('---- Duplicates ----');
    log(pad('Different hostnames, as written', 46) + p.rawHosts);
    log(pad('Different hostnames, after tidying', 46) + p.cleanHosts);
    log(pad('Different serial numbers, as written', 46) + p.rawSerials);
    log(pad('Different serial numbers, after tidying', 46) + p.cleanSerials);
    log(pad('Real devices (match on serial, then name)', 46) + p.devices);
    log(pad('Rows that repeat a device already listed', 46) + p.duplicateRows);
    log('---- Values that would break matching ----');
    log(pad('Serial missing or a placeholder', 46) + p.placeholderSerial);
    log(pad('Serial with an S/N or SN: label', 46) + p.labelledSerial);
    log(pad('Serial in lower case', 46) + p.lowerSerial);
    log(pad('Hostname with the domain added', 46) + p.domainHost);
    log(pad('Hostname with spaces around it', 46) + p.paddedHost);
    log(pad('Asset tag missing', 46) + p.tagMissing);
    log(pad('Asset tag used by two different devices', 46) + p.sharedTags);
    log('---- One thing, many spellings ----');
    log(pad('Manufacturer spellings', 46) + p.spellings.manufacturer + '   (real values: 13)');
    log(pad('Location spellings', 46) + p.spellings.location + '   (real values: 15)');
    log(pad('Asset type spellings', 46) + p.spellings.asset_type + '   (real values: 10)');
    log(pad('Department spellings', 46) + p.spellings.department + '   (real values: 8)');
    log(pad('Status spellings', 46) + p.spellings.status + '   (real values: 3)');
    log('---- Other problems ----');
    log(pad('IP address invalid / DHCP / blank', 46) + p.ipInvalid + ' / ' + p.ipDhcp + ' / ' + p.ipBlank);
    log(pad('Purchase date in a future year', 46) + p.futurePurchase);
    var formats = [], f;
    for (f in p.dateFormats) formats.push(f + ': ' + p.dateFormats[f]);
    log('Purchase date written as  ' + formats.join(',  '));
    log('RESULT: ' + p.rows + ' rows describe ' + p.devices + ' real devices. A clean load must create ' +
        p.devices + ' records, not ' + p.rows + '.');
})();
