/*
 * Tamberline Retail Group - Project 2 - Script 1: INSTANCE CHECK (read-only)
 * Reports how this instance is set up for loading devices: which device classes exist,
 * which identification rules decide "is this device already here?", and whether the
 * Project 1 records are still in place. It changes nothing.
 *
 * Where to run: All > System Definition > Scripts - Background  (scope: global)
 */
(function () {
    var COMPANY = 'Tamberline Retail Group';
    var STAGING = 'u_tmb_asset_import';

    function log(msg) { gs.info('[TMB] ' + msg); }
    function pad(value, width) { value = value + ''; while (value.length < width) value += ' '; return value; }
    function exists(table) { var t = new GlideRecord(table); return t.isValid(); }
    function show(gr, field) {
        if (!gr.isValidField(field)) return '(no field ' + field + ')';
        var d = gr.getDisplayValue(field);
        if (d == null) return '';
        return d + '';
    }
    function countWhere(table, encodedQuery) {
        if (!exists(table)) return 'table missing';
        var ga = new GlideAggregate(table);
        if (encodedQuery) ga.addEncodedQuery(encodedQuery);
        ga.addAggregate('COUNT');
        ga.query();
        if (ga.next()) return ga.getAggregate('COUNT');
        return '0';
    }

    log('================ TAMBERLINE PROJECT 2: INSTANCE CHECK ================');
    log('Build: ' + gs.getProperty('glide.buildname', '?') + ' / ' + gs.getProperty('glide.buildtag', '?'));
    log('Running as admin: ' + gs.hasRole('admin'));

    // ---- 1. Project 1 records ----
    log('---- 1. Project 1 records still here? ----');
    var company = new GlideRecord('core_company');
    var companyId = '';
    if (company.get('name', COMPANY)) companyId = company.getUniqueValue();
    log(pad('Company ' + COMPANY, 44) + (companyId ? 'found' : 'NOT FOUND'));
    log(pad('Locations starting with Tamberline', 44) + countWhere('cmn_location', 'nameSTARTSWITHTamberline') + '   (expect 15)');
    log(pad('Users with a tamberline.example email', 44) + countWhere('sys_user', 'emailENDSWITH@tamberline.example') + '   (expect 16)');
    log(pad('Groups starting with TMB', 44) + countWhere('sys_user_group', 'nameSTARTSWITHTMB ') + '   (expect 10)');
    log(pad('Departments (all companies)', 44) + countWhere('cmn_department', ''));
    if (companyId) {
        var byClass = new GlideAggregate('cmdb_ci');
        byClass.addQuery('company', companyId);
        byClass.addAggregate('COUNT', 'sys_class_name');
        byClass.groupBy('sys_class_name');
        byClass.query();
        while (byClass.next()) {
            log('     existing CIs  ' + pad(byClass.getValue('sys_class_name'), 34) + byClass.getAggregate('COUNT', 'sys_class_name'));
        }
    }

    // ---- 2. Device classes ----
    log('---- 2. Which device classes exist on this instance? ----');
    var classes = [
        ['Laptop, Desktop', 'cmdb_ci_computer'],
        ['Laptop, Desktop (alt)', 'cmdb_ci_pc_hardware'],
        ['Server (generic)', 'cmdb_ci_server'],
        ['Linux server', 'cmdb_ci_linux_server'],
        ['Windows server', 'cmdb_ci_win_server'],
        ['ESXi host', 'cmdb_ci_esx_server'],
        ['Network switch', 'cmdb_ci_ip_switch'],
        ['Firewall', 'cmdb_ci_ip_firewall'],
        ['Wireless access point', 'cmdb_ci_wap_network'],
        ['Network gear (generic)', 'cmdb_ci_netgear'],
        ['Printer', 'cmdb_ci_printer'],
        ['Handheld scanner', 'cmdb_ci_handheld_computing'],
        ['POS terminal (unlikely)', 'cmdb_ci_pos_terminal'],
        ['Peripheral (generic)', 'cmdb_ci_peripheral'],
        ['Hardware (parent of all)', 'cmdb_ci_hardware']
    ];
    var present = [], i;
    for (i = 0; i < classes.length; i++) {
        var has = exists(classes[i][1]);
        if (has) present.push(classes[i][1]);
        log('     ' + pad(classes[i][0], 26) + pad(classes[i][1], 30) + (has ? 'yes' : 'NO'));
    }

    // ---- 3. Identification rules ----
    log('---- 3. Identification rules (how the engine decides a device is already here) ----');
    if (!exists('cmdb_identifier')) {
        log('     table cmdb_identifier is missing');
    } else {
        var rule = new GlideRecord('cmdb_identifier');
        rule.addQuery('applies_to', 'IN', present.join(','));
        rule.orderBy('applies_to');
        rule.query();
        if (!rule.hasNext()) log('     no rule found for the classes above');
        while (rule.next()) {
            log('  RULE ' + pad(show(rule, 'name'), 28) + 'applies to ' + pad(rule.getValue('applies_to'), 26) +
                'active ' + show(rule, 'active') + '  independent ' + show(rule, 'independent'));
            if (exists('cmdb_identifier_entry')) {
                var entry = new GlideRecord('cmdb_identifier_entry');
                entry.addQuery('identifier', rule.getUniqueValue());
                entry.orderBy('order');
                entry.query();
                while (entry.next()) {
                    log('       priority ' + pad(show(entry, 'order'), 6) + ' match on [' + show(entry, 'attributes') + ']' +
                        '  looked up in ' + show(entry, 'table') + '  active ' + show(entry, 'active') +
                        '  allow empty ' + show(entry, 'allow_null_attribute') + '  fallback ' + show(entry, 'allow_fallback'));
                }
            }
        }
    }

    // ---- 4. Engine and settings ----
    log('---- 4. Identification engine and settings ----');
    var engine = 'NOT AVAILABLE';
    try {
        if (typeof sn_cmdb != 'undefined') {
            if (typeof sn_cmdb.IdentificationEngine != 'undefined') engine = 'available';
        }
    } catch (e) { engine = 'error: ' + e; }
    log(pad('sn_cmdb.IdentificationEngine', 44) + engine);

    var sources = [], hasImportSet = false;
    var choice = new GlideRecord('sys_choice');
    choice.addQuery('name', 'cmdb_ci');
    choice.addQuery('element', 'discovery_source');
    choice.addQuery('inactive', false);
    choice.addQuery('language', 'en');
    choice.orderBy('value');
    choice.query();
    while (choice.next()) {
        sources.push(choice.getValue('value'));
        if (choice.getValue('value') == 'ImportSet') hasImportSet = true;
    }
    log(pad('Data source name ImportSet allowed', 44) + (hasImportSet ? 'yes' : 'NO'));
    log('     allowed data source names: ' + sources.join(', '));

    var props = ['glide.identification_engine.skip_duplicates', 'glide.identification_engine.skip_duplicates.threshold',
        'glide.class.upgrade.enabled', 'glide.class.downgrade.enabled', 'glide.class.switch.enabled',
        'glide.required.attribute.enabled'];
    for (i = 0; i < props.length; i++) log('     ' + pad(props[i], 56) + gs.getProperty(props[i], '(not set)'));

    // ---- 5. Reference data and staging ----
    log('---- 5. Reference data and staging table ----');
    log(pad('Companies marked as manufacturer', 44) + countWhere('core_company', 'manufacturer=true'));
    log(pad('Hardware models', 44) + countWhere('cmdb_hardware_product_model', ''));
    log(pad('Open de-duplication tasks', 44) + countWhere('reconcile_duplicate_task', 'active=true'));
    if (exists(STAGING)) {
        log(pad('Staging table ' + STAGING, 44) + 'exists, ' + countWhere(STAGING, '') + ' row(s), ' +
            countWhere('sys_import_set', 'table_name=' + STAGING) + ' load(s)');
    } else {
        log(pad('Staging table ' + STAGING, 44) + 'not created yet');
    }
    log('RESULT: check finished. Nothing was changed. Copy every [TMB] line and send it back.');
})();
